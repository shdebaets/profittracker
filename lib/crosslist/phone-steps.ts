// Cross-listing from a phone (tracker row 292): which site comes next, and how far along the item is.
import type { MarketplaceId } from "@/lib/marketplaces/registry"

type Row = { marketplace: string; status: string }

const ON_SITE = ["active", "delist_pending", "error"]

export const isOnSite = (listings: Row[], id: MarketplaceId) => listings.some((l) => l.marketplace === id && ON_SITE.includes(l.status))

/** The next site to post to after `current`, wrapping around; null when the item is on all of them. */
export function nextSite(order: MarketplaceId[], listings: Row[], current: MarketplaceId): MarketplaceId | null {
  const at = order.indexOf(current)
  const after = [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0))]
  return after.find((id) => !isOnSite(listings, id)) ?? null
}
