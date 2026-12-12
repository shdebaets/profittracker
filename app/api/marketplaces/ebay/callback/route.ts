import { cookies } from "next/headers"
import { NextResponse, type NextRequest } from "next/server"
import { appReturnUrl, isAppEbayState } from "@/lib/app-auth"
import { connectEbayAccount } from "@/lib/marketplaces/ebay/connect"
import { STATE_COOKIE } from "@/lib/marketplaces/ebay/oauth"
import { requireUser } from "@/lib/supabase/server"

/** eBay redirects here (the RuName's accept URL) with ?code&state after the seller consents. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const state = params.get("state")
  if (isAppEbayState(state)) {
    // Started in the phone app: this is the secure sign-in window, with no FlipLedger session.
    // Pass the code to the app, where finishAppEbayConnect checks the member and saves it.
    const code = params.get("code")
    const to = appReturnUrl("ebay", code ? { code, state: state! } : { error: "declined" })
    return new NextResponse(null, { status: 303, headers: { Location: to } })
  }

  const { userId } = await requireUser()
  const back = (status: string) => NextResponse.redirect(new URL(`/settings?ebay=${status}`, request.url))

  const jar = await cookies()
  const expected = jar.get(STATE_COOKIE)?.value
  jar.delete({ name: STATE_COOKIE, path: "/api/marketplaces/ebay" })
  const code = params.get("code")
  if (!code) return back("declined")
  if (!expected || state !== expected) return back("state_mismatch")

  try {
    await connectEbayAccount(userId, code)
  } catch (e) {
    console.error("eBay connect failed", e)
    return back("error")
  }
  return back("connected")
}
