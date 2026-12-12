import "server-only"
import { createAdminClient } from "@/lib/supabase/admin"
import type { EbaySettings } from "@/lib/types"
import { exchangeCode, saveTokens } from "./oauth"
import { getIdentity, loadPolicies, saveSettings } from "./setup"

/** Finish a seller's eBay OAuth: swap the code for tokens and save the account. Web and phone app. */
export async function connectEbayAccount(userId: string, code: string) {
  const tokens = await exchangeCode(code)
  const identity: { userId?: string; username?: string } = await getIdentity(tokens.access_token).catch(() => ({}))
  const admin = createAdminClient()
  // Reconnecting the same eBay account (e.g. to allow promoting) keeps its ZIP, location,
  // promote default and campaign. A different eBay account starts fresh.
  const { data: prev } = await admin
    .from("marketplace_accounts")
    .select("external_user_id, settings")
    .eq("user_id", userId)
    .eq("marketplace", "ebay")
    .maybeSingle()
  const sameAccount = !!prev && !!identity.userId && prev.external_user_id === identity.userId
  const base: EbaySettings = sameAccount ? { ...(prev.settings as EbaySettings), setupError: undefined } : {}
  await saveTokens(userId, tokens, identity)
  const settings = await loadPolicies(tokens.access_token, base).catch((e) => ({
    ...base,
    setupError: e instanceof Error ? e.message : "Couldn't load your eBay business policies",
  }))
  await saveSettings(admin, userId, settings)
}
