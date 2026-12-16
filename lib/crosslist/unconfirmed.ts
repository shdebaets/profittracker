import { marketplace } from "@/lib/marketplaces/registry"
import type { Listing } from "@/lib/types"

/**
 * A live listing on a site without an API (Facebook, Mercari, Poshmark…) that FlipLedger has no link for.
 * Without the link FlipLedger can't show it, check it sold, or prove it ever went up (tracker row 307,
 * Dec 16 2026: a Facebook listing showed as listed but had never posted).
 */
export function isUnconfirmed(l: Pick<Listing, "marketplace" | "status" | "external_url">): boolean {
  return l.status === "active" && marketplace(l.marketplace).mode === "assisted" && !l.external_url?.trim()
}

/** What the extension reported, as the app should save it: only a found link counts as listed. */
export function listedResult(url: string | null | undefined): { save: true; url: string } | { save: false } {
  const u = url?.trim()
  return u && /^https:\/\//.test(u) ? { save: true, url: u } : { save: false }
}
