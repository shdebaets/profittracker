// Offer-price hint (tracker row 368, Dec 2026). Poshmark and Mercari sales FlipLedger records by
// itself (the sale check on a tracked listing, "Bring in sales FlipLedger missed") take the price
// shown on the listing's page, which is the listing price even when the seller accepted a lower
// offer. The item sheet says so until the seller changes the price. Pure, tested.
import type { MarketplaceId } from "@/lib/marketplaces/registry"
import type { Item } from "@/lib/types"

const PAGE_PRICED: MarketplaceId[] = ["poshmark", "mercari"]

/**
 * The site whose page price this sale still carries, or null. Only sales FlipLedger recorded (they
 * have a marketplace_sales line; sales marked sold by hand don't). Once the seller edits the price
 * away from what was recorded, the hint goes. Lines recorded before sale_cents was saved can't tell,
 * so they keep the hint.
 */
export function offerPriceHint(item: Pick<Item, "status" | "sale_price_cents" | "sale_lines">): MarketplaceId | null {
  if (item.status !== "sold") return null
  const line = item.sale_lines?.find((l) => PAGE_PRICED.includes(l.marketplace))
  if (!line) return null
  if (line.sale_cents != null && line.sale_cents !== item.sale_price_cents) return null
  return line.marketplace
}
