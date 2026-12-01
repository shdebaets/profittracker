// Sales of items FlipLedger didn't know about (listed straight on eBay or Mercari).
// They become sold items with an unknown cost, so the sale shows up and the seller
// adds what they paid later ("Add cost" / Needs Cost). Pure: no I/O.
import type { EbaySaleLine } from "@/lib/marketplaces/ebay/mapping"
import { listingKey } from "@/lib/import/plan"
import { marketplace } from "@/lib/marketplaces/registry"
import { feeFor } from "@/lib/profit"
import type { Platform } from "@/lib/types"

/** Columns for a new sold item. Insert it with the admin client only after scoping to user_id. */
export type SoldItemRow = {
  user_id: string
  title: string
  status: "sold"
  quantity: number
  cost_cents: 0
  cost_unknown: true
  purchased_at: string
  link_url: string | null
  sale_price_cents: number
  buyer_shipping_cents: number
  label_cost_cents: number
  fee_pct: number
  fee_fixed_cents: number
  sales_tax_cents?: number
  platform: Platform
  sold_at: string
  sold_on: "ebay" | "mercari" | "poshmark"
  /** eBay already says it shipped (FULFILLED), e.g. an older sale brought in later. */
  shipped_at?: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** SKUs FlipLedger sets are item ids; anything else is the seller's own SKU (or none). */
export const isItemId = (sku: string | null): sku is string => !!sku && UUID.test(sku)

/**
 * A sold item for an eBay order line that isn't one of the seller's items. Uses eBay's
 * real fee for the line. A Promoted Listings fee can't be known here, so none is added.
 */
export function ebaySoldItem(line: EbaySaleLine, userId: string): SoldItemRow {
  const soldAt = new Date(line.soldAt).toISOString()
  return {
    user_id: userId,
    title: line.title || (line.listingId ? `eBay item ${line.listingId}` : `eBay order ${line.orderId}`),
    status: "sold",
    quantity: line.quantity,
    cost_cents: 0,
    cost_unknown: true,
    // Unknown; the sale date keeps it from looking bought after it sold.
    purchased_at: soldAt,
    link_url: line.listingId ? `https://www.ebay.com/itm/${line.listingId}` : null,
    sale_price_cents: line.salePriceCents,
    buyer_shipping_cents: line.buyerShippingCents,
    label_cost_cents: 0,
    fee_pct: 0,
    fee_fixed_cents: line.feeCents,
    sales_tax_cents: line.salesTaxCents,
    platform: "ebay",
    sold_at: soldAt,
    sold_on: "ebay",
    // Without this, past sales brought in later (row 81) would all show as "to ship".
    ...(line.fulfillment === "FULFILLED" ? { shipped_at: soldAt } : {}),
  }
}

/**
 * A sold listing found on a marketplace: Mercari's read by the extension from the seller's sold
 * list, Poshmark's read on the server from the public closet's sold filter (row 118).
 */
export type MarketplaceSale = {
  marketplace: "mercari" | "poshmark"
  /** The marketplace's own listing ID (Mercari m123…, Poshmark 24 hex characters). */
  externalId: string
  url: string
  title: string
  /** Unit price on the page. Poshmark shows the listing price; an accepted offer may have been lower. */
  priceCents: number | null
  /** When it sold, if the page said; otherwise the time it was recorded. */
  soldAt: string | null
  photoUrl: string | null
  /** Units sold (Poshmark multi-size listings); 1 when missing. */
  quantity?: number
}

export type SalesPlan = {
  /** Already recorded, or a listing FlipLedger tracks (its own sale check handles that one). */
  skip: MarketplaceSale[]
  create: MarketplaceSale[]
  /** Same price within a few days of a sale the seller logged by hand: left out so it isn't counted twice. */
  likelyLogged: MarketplaceSale[]
}

/** A hand-logged sale this close in time with the same price is treated as the same sale. */
export const HAND_SALE_WINDOW_DAYS = 3

/**
 * Decide which sales found on a marketplace become new sold items. Tracked listings are
 * left to applySaleChecks so a sale is never counted twice; `recorded` are external IDs
 * already in marketplace_sales. `handSales` (sold items the seller entered themselves) each
 * explain at most one found sale of the same unit price within HAND_SALE_WINDOW_DAYS.
 */
export function planUntrackedSales(
  sales: MarketplaceSale[],
  existing: {
    listings: { marketplace: string; external_url: string | null }[]
    recorded: string[]
    handSales?: { sale_price_cents: number | null; sold_at: string | null }[]
  },
): SalesPlan {
  const tracked = new Set(existing.listings.map((l) => listingKey(l.marketplace, l.external_url)).filter(Boolean))
  const recorded = new Set(existing.recorded)
  const hand = (existing.handSales ?? [])
    .filter((h) => h.sale_price_cents != null && h.sold_at)
    .map((h) => ({ price: h.sale_price_cents as number, at: new Date(h.sold_at as string).getTime(), used: false }))
  const window = HAND_SALE_WINDOW_DAYS * 86_400_000
  const seen = new Set<string>()
  const plan: SalesPlan = { skip: [], create: [], likelyLogged: [] }
  for (const s of sales) {
    if (seen.has(s.externalId)) continue
    seen.add(s.externalId)
    if (recorded.has(s.externalId) || tracked.has(`${s.marketplace}:${s.externalId}`)) {
      plan.skip.push(s)
      continue
    }
    const at = s.soldAt ? new Date(s.soldAt).getTime() : NaN
    const match = Number.isFinite(at) ? hand.find((h) => !h.used && h.price === s.priceCents && Math.abs(h.at - at) <= window) : undefined
    if (match) {
      match.used = true
      plan.likelyLogged.push(s)
    } else plan.create.push(s)
  }
  return plan
}

/** A sold item for a Mercari or Poshmark sale at the page price, fee from the marketplace's preset. */
export function marketplaceSoldItem(s: MarketplaceSale, userId: string, now = new Date()): SoldItemRow {
  const qty = Math.max(1, Math.floor(s.quantity ?? 1))
  const preset = marketplace(s.marketplace).feePreset
  const fee = { id: preset, ...feeFor(preset, (s.priceCents ?? 0) * qty) }
  const parsed = s.soldAt ? new Date(s.soldAt) : null
  // A date in the future or before these sites existed means we misread the page.
  const soldAt = parsed && parsed.getTime() <= now.getTime() && parsed.getUTCFullYear() >= 2011 ? parsed : now
  return {
    user_id: userId,
    title: s.title,
    status: "sold",
    quantity: qty,
    cost_cents: 0,
    cost_unknown: true,
    purchased_at: soldAt.toISOString(),
    link_url: s.url,
    sale_price_cents: s.priceCents ?? 0,
    buyer_shipping_cents: 0,
    label_cost_cents: 0,
    fee_pct: fee.pct,
    fee_fixed_cents: fee.fixedCents,
    platform: fee.id,
    sold_at: soldAt.toISOString(),
    sold_on: s.marketplace,
    // Past Poshmark sales brought in later were shipped long ago; don't list them under To Ship.
    ...(s.marketplace === "poshmark" ? { shipped_at: soldAt.toISOString() } : {}),
  }
}
