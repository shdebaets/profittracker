// Sign-in hand-offs for the phone app (mobile/). Whop and eBay sign-in run in the phone's secure
// sign-in window (Safari / Chrome), which doesn't share cookies with the app. So the callback sends
// a sealed, short-lived value back to the app through its own URL scheme, and the app redeems it.
import "server-only"
import { decrypt, encrypt } from "@/lib/crypto"
import { challengeFor } from "@/lib/whop/oauth"

export const APP_SCHEME = "com.emoneydeals.flipledger"
const SIGN_IN_TTL_MS = 2 * 60_000
const EBAY_TTL_MS = 10 * 60_000

type Sealed = { k: string; exp: number }

function open<T extends Sealed>(value: string | null | undefined, kind: string, now: number): T | null {
  if (!value) return null
  try {
    const v = JSON.parse(decrypt(value)) as T
    return v.k === kind && v.exp > now ? v : null
  } catch {
    return null
  }
}

/** The address that closes the sign-in window and hands `params` to the app. */
export const appReturnUrl = (kind: "whop" | "ebay", params: Record<string, string>) =>
  `${APP_SCHEME}://${kind}?${new URLSearchParams(params)}`

/** One-time Supabase token, readable only by the app that started the sign-in (it has the verifier). */
export const sealSignIn = (tokenHash: string, challenge: string, now = Date.now()) =>
  encrypt(JSON.stringify({ k: "signin", exp: now + SIGN_IN_TTL_MS, tokenHash, challenge }))

export function openSignIn(code: string, verifier: string, now = Date.now()): string | null {
  const v = open<Sealed & { tokenHash: string; challenge: string }>(code, "signin", now)
  return v && v.challenge === challengeFor(verifier) ? v.tokenHash : null
}

/** OAuth state for an eBay connect started in the app: names the member who started it. */
export const sealEbayState = (userId: string, now = Date.now()) =>
  encrypt(JSON.stringify({ k: "ebay", exp: now + EBAY_TTL_MS, userId }))

/** The member who started this connect, or null for web states, junk and expired ones. */
export const openEbayState = (state: string | null | undefined, now = Date.now()): string | null =>
  open<Sealed & { userId: string }>(state, "ebay", now)?.userId ?? null

/** Web states are plain random base64url; sealed ones always start with the cipher version. */
export const isAppEbayState = (state: string | null | undefined) => !!state?.startsWith("v1.")
