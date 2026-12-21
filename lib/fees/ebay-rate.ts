// The seller's own eBay fee rate (row 332, Catriona Dec 18 2026: store subscribers pay 12.7%, and
// every sale they logged or imported counted 13.6%). Pure, tested.
import { calcSale, EBAY_STANDARD_PCT } from "@/lib/profit"

/** Highest rate we take (a typo guard; eBay's top category rate is about 15%). */
export const EBAY_RATE_MAX_PCT = 30

/** "12.7" → 0.127. Blank → null (eBay's standard rate). NaN when it isn't a percent we take. */
export function parseEbayRate(input: string): number | null {
  const t = input.trim().replace(",", ".").replace(/%$/, "").trim()
  if (!t) return null
  const n = Number(t)
  // 0 isn't taken: a sale with fee_pct 0 reads as "eBay's real fee" and would never be recalculated again.
  if (!Number.isFinite(n) || n <= 0 || n > EBAY_RATE_MAX_PCT) return NaN
  return Math.round(n * 1000) / 100_000
}

/** 0.127 → "12.7". */
export const rateText = (pct: number | null | undefined) => `${+((pct ?? EBAY_STANDARD_PCT) * 100).toFixed(3)}`

export type EbayFeeRow = {
  id: string
  sale_price_cents: number | null
  quantity: number
  buyer_shipping_cents: number
  fee_pct: number
  fee_fixed_cents: number
  sold_at: string | null
}

/**
 * Which eBay sales a new rate changes and what their fees come to before and after. Only sales whose
 * fee was worked out from a rate (`fee_pct` > 0): synced eBay sales store eBay's real fee as a flat
 * amount (`fee_pct` 0) and are never touched. The per-order $0.40/$0.30 stays as it was.
 * `fromMs`: only sales sold on or after then (eBay rates change over time).
 */
export function planEbayRecalc(rows: EbayFeeRow[], rate: number, fromMs: number | null = null) {
  const changed = rows.filter(
    (r) => Number(r.fee_pct) > 0 && Number(r.fee_pct) !== rate && (fromMs == null || (r.sold_at != null && Date.parse(r.sold_at) >= fromMs)),
  )
  const fees = (r: EbayFeeRow, pct: number) =>
    calcSale({ costCents: 0, salePriceCents: r.sale_price_cents ?? 0, quantity: r.quantity, buyerShippingCents: r.buyer_shipping_cents, feePct: pct, feeFixedCents: r.fee_fixed_cents }).fees
  return {
    ids: changed.map((r) => r.id),
    feesBefore: changed.reduce((a, r) => a + fees(r, Number(r.fee_pct)), 0),
    feesAfter: changed.reduce((a, r) => a + fees(r, rate), 0),
  }
}
