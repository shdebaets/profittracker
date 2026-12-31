import { cookies } from "next/headers"
import { NextResponse, type NextRequest } from "next/server"
import { appReturnUrl, sealSignIn } from "@/lib/app-auth"
import { reportError } from "@/lib/errors"
import { hasCrosslistAccess } from "@/lib/whop/access"
import { whopConfig } from "@/lib/whop/config"
import { CALLBACK_PATH, WHOP_COOKIE, decodePkce, exchangeCode, getUserInfo } from "@/lib/whop/oauth"
import { RepeatedCallbackError, oncePerCode } from "@/lib/whop/once"
import { createClient } from "@/lib/supabase/server"
import { WhopSignInError, linkWhopToCurrentUser, signInWithWhopUser, whopUserToken } from "@/lib/whop/signin"

// Relative Location so the redirect works from any host.
const go = (location: string) => new NextResponse(null, { status: 303, headers: { Location: location } })

const errorCode = (e: unknown) => (e instanceof WhopSignInError || e instanceof RepeatedCallbackError ? e.code : "whop")

/** Whop sends the user back here with ?code&state after they approve. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const jar = await cookies()
  const pkce = decodePkce(jar.get(WHOP_COOKIE)?.value)
  jar.delete({ name: WHOP_COOKIE, path: "/auth/whop" })

  // Started in the phone app: this is the secure sign-in window, so never read or set a session
  // here. Hand the app a sealed one-time code instead; it signs in with finishAppSignIn.
  const app = pkce?.app

  // Already signed in (an older email-login account): link Whop to this account.
  const { data } = app ? { data: null } : await (await createClient()).auth.getClaims()
  const current = data?.claims ? { userId: data.claims.sub, email: (data.claims.email as string | undefined) ?? "" } : null
  // Signed-in people can't see /login (the proxy sends them home), so their errors go to /crosslister.
  const failTo = (code: string) =>
    go(app ? appReturnUrl("whop", { error: code }) : current ? `/crosslister?whop_error=${code}` : `/login?error=${code}`)

  const code = params.get("code")
  if (params.get("error") === "access_denied" && app) return failTo("cancelled")
  if (params.get("error") === "access_denied") return current ? go("/crosslister") : go("/login")
  if (!code || !pkce || params.get("state") !== pkce.state) {
    console.error("[whop sign-in] bad callback", { hasCode: !!code, hasCookie: !!pkce, error: params.get("error"), description: params.get("error_description") })
    return failTo("whop")
  }

  try {
    const { clientId } = whopConfig()
    const redirectUri = new URL(CALLBACK_PATH, request.nextUrl.origin).toString()
    // Android can load this link twice (lib/whop/once.ts); the repeat reuses the first one's answer.
    // For the app that's the finished address, because making a second one-time token cancels the first.
    let repeat = true
    const { info, appUrl } = await oncePerCode(
      code,
      pkce.verifier,
      async () => {
        repeat = false
        const info = await getUserInfo(await exchangeCode(clientId, redirectUri, code, pkce.verifier))
        if (!app) return { info, appUrl: null }
        const { userId, email, tokenHash } = await whopUserToken(info)
        await hasCrosslistAccess(userId, email, true)
        return { info, appUrl: appReturnUrl("whop", { code: sealSignIn(tokenHash, app) }) }
      },
      errorCode,
    )
    if (appUrl) return go(appUrl)
    const linked = current ? await linkWhopToCurrentUser(info, current) : null
    const { userId, email } = linked ?? (await signInWithWhopUser(info))
    // Refresh the Cross-Lister answer now so a fresh purchase shows up right away.
    await hasCrosslistAccess(userId, email, true)
    // On a repeat, "already signed in" is usually the first load's own sign-in, so go home.
    return go(linked && !repeat ? "/crosslister" : "/")
  } catch (e) {
    reportError(e, "whop sign-in")
    return failTo(errorCode(e))
  }
}
