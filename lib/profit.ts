import { inRange, type Period } from "./dates"
import type { Item, Platform } from "./types"

export type FeePreset = {
  id: Platform
  label: string
  hint: string
  pct: number // fraction, e.g. 0.136 (the usual rate; `feeFor` applies tiers and minimums)
  fixedCents: number
  /** Kept only so older sales still show their name; not offered for new sales. */
  legacy?: boolean
}

// Rates checked Nov 30 2026 against published fee guides (tracker row 119): eBay 13.6% + $0.40 per
// order ($0.30 at $10 or less), Poshmark 20% (flat $2.95 under $15), Mercari 10%, Depop no selling
// fee but 3.3% + $0.45 payment processing, Facebook shipped 10% with a $0.80 minimum, local free.
// A sale keeps the fee it was saved with, so changing a rate here never rewrites past sales.
export const FEE_PRESETS: FeePreset[] = [
  { id: "cash", label: "0% Cash/Local", hint: "Cash in person, Craigslist, FB local pickup", pct: 0, fixedCents: 0 },
  { id: "card", label: "2.9% + $0.30 Card", hint: "Square, Stripe, PayPal G&S", pct: 0.029, fixedCents: 30 },
  { id: "ebay", label: "13.6% + $0.40 eBay", hint: "Most categories; $0.30 at $10 or less", pct: 0.136, fixedCents: 40 },
  { id: "poshmark", label: "20% Poshmark", hint: "Flat $2.95 under $15", pct: 0.2, fixedCents: 0 },
  { id: "mercari_depop", label: "10% Mercari", hint: "Flat 10% selling fee", pct: 0.1, fixedCents: 0 },
  { id: "depop", label: "3.3% + $0.45 Depop", hint: "No selling fee, card processing only", pct: 0.033, fixedCents: 45 },
  { id: "facebook", label: "10% FB Shipped", hint: "Shipped FB orders; $0.80 minimum", pct: 0.1, fixedCents: 0 },
  { id: "custom", label: "Custom fee", hint: "Your own %, $ amount, or both", pct: 0, fixedCents: 0 },
  { id: "poshmark_amz", label: "15% Poshmark/Amz", hint: "Old rate", pct: 0.15, fixedCents: 0, legacy: true },
]

/** The presets offered for a new sale (old ones only show on sales saved with them). */
export const PICKABLE_PRESETS = FEE_PRESETS.filter((p) => !p.legacy)

export type Fee = { pct: number; fixedCents: number }

/** eBay's standard final value fee. Store subscribers pay less in most categories (row 332). */
export const EBAY_STANDARD_PCT = 0.136

/**
 * The seller's own rates (Settings → eBay fee rate). Only eBay's percent so far; null/absent = the
 * preset's rate. Applies to sales logged or imported by hand; synced eBay sales use eBay's real fee.
 */
export type FeeRates = { ebayPct?: number | null }

/** The preset as this seller sees it: eBay's label shows their own rate. */
export function presetFor(id: Platform | null | undefined, rates?: FeeRates): FeePreset {
  const p = FEE_PRESETS.find((x) => x.id === id) ?? FEE_PRESETS[0]
  if (p.id !== "ebay" || rates?.ebayPct == null || rates.ebayPct === p.pct) return p
  return { ...p, pct: rates.ebayPct, label: `${+(rates.ebayPct * 100).toFixed(2)}% + $0.40 eBay`, hint: "Your rate, set in Settings" }
}

/**
 * A saved sale's fee name: an eBay sale shows the rate it was charged ("12.7% + $0.40 eBay"), or
 * "eBay's exact fee" when sync saved eBay's own fee as a flat amount.
 */
export function salePresetLabel(i: { platform: Platform | null; fee_pct: number; fee_fixed_cents?: number }): string {
  if (i.platform === "ebay" && !Number(i.fee_pct) && Number(i.fee_fixed_cents) > 0) return "eBay's exact fee"
  return presetFor(i.platform, i.platform === "ebay" && Number(i.fee_pct) > 0 ? { ebayPct: Number(i.fee_pct) } : undefined).label
}

/** The presets offered for a new sale, with the seller's own eBay rate. */
export const pickablePresets = (rates?: FeeRates) => PICKABLE_PRESETS.map((p) => presetFor(p.id, rates))

/**
 * The fee a preset charges on a sale of `revenueCents` (item price × quantity + buyer shipping),
 * with each site's tiers: eBay's per-order fee is $0.30 at $10 or less, Poshmark is a flat $2.95
 * under $15, Facebook shipped is never under $0.80. Saved on the sale as fee_pct + fee_fixed_cents.
 */
export function feeFor(id: Platform | null | undefined, revenueCents: number, rates?: FeeRates): Fee {
  const p = presetFor(id, rates)
  const rev = Math.max(0, revenueCents)
  switch (p.id) {
    case "ebay":
      return { pct: p.pct, fixedCents: rev <= 1000 ? 30 : 40 }
    case "poshmark":
      return rev < 1500 ? { pct: 0, fixedCents: 295 } : { pct: p.pct, fixedCents: 0 }
    case "facebook":
      return rev > 0 && rev * p.pct < 80 ? { pct: 0, fixedCents: 80 } : { pct: p.pct, fixedCents: 0 }
    default:
      return { pct: p.pct, fixedCents: p.fixedCents }
  }
}

/** "13.6% + $0.40", "$2.95", "10%", "no fee". */
export function feeLabel({ pct, fixedCents }: Fee): string {
  const parts: string[] = []
  if (pct) parts.push(`${+(pct * 100).toFixed(2)}%`)
  if (fixedCents) parts.push(`$${(fixedCents / 100).toFixed(2)}`)
  return parts.length ? parts.join(" + ") : "no fee"
}

export type SaleInput = {
  costCents: number // per unit
  salePriceCents: number // per unit
  quantity: number
  buyerShippingCents?: number
  labelCostCents?: number
  /** Ad / promotion cost for the sale (row 355), e.g. eBay's Promoted Listings fee. */
  adCostCents?: number
  feePct?: number
  feeFixedCents?: number
  /** Refunded to the buyer after the sale. Revenue stays gross; profit drops. */
  refundCents?: number
  /** A buyer return put the unit back into inventory: its cost isn't this sale's COGS any more. */
  restocked?: boolean
  /** Fees the marketplace gave back on a buyer return. */
  feeCreditCents?: number
  /** Postage for the buyer's return. */
  returnLabelCents?: number
}

export type SaleBreakdown = {
  revenue: number
  fees: number
  cog: number
  shipping: number
  /** Ad / promotion cost (row 355). */
  ads: number
  net: number
  margin: number
}

export function calcSale(s: SaleInput): SaleBreakdown {
  const qty = Math.max(1, Math.floor(s.quantity || 1))
  const revenue = s.salePriceCents * qty + (s.buyerShippingCents ?? 0)
  const charged = revenue > 0 ? Math.round(revenue * (s.feePct ?? 0)) + (s.feeFixedCents ?? 0) : 0
  const fees = Math.max(0, charged - (s.feeCreditCents ?? 0))
  const cog = s.restocked ? 0 : s.costCents * qty
  const shipping = (s.labelCostCents ?? 0) + (s.returnLabelCents ?? 0)
  const ads = Math.max(0, s.adCostCents ?? 0)
  const net = revenue - fees - shipping - ads - cog - (s.refundCents ?? 0)
  return { revenue, fees, cog, shipping, ads, net, margin: revenue > 0 ? net / revenue : 0 }
}

export function itemSale(i: Item): SaleBreakdown {
  return calcSale({
    costCents: i.cost_cents,
    salePriceCents: i.sale_price_cents ?? 0,
    quantity: i.quantity,
    buyerShippingCents: i.buyer_shipping_cents,
    labelCostCents: i.label_cost_cents,
    adCostCents: i.ad_cost_cents ?? 0,
    feePct: Number(i.fee_pct),
    feeFixedCents: i.fee_fixed_cents,
    refundCents: i.refund_cents ?? 0,
    restocked: !!i.restocked,
    feeCreditCents: i.fee_credit_cents ?? 0,
    returnLabelCents: i.return_label_cents ?? 0,
  })
}

/** What the store didn't give back, unit cost × units, plus what the return cost. */
export function storeRefundCents(i: Pick<Item, "cost_cents" | "quantity" | "store_refund_cents">): number {
  return i.store_refund_cents ?? i.cost_cents * i.quantity
}

/**
 * Money lost taking stock back to the store: cost − refund + return cost. A full, free refund is 0
 * (rows returned before refunds were recorded count that way). Never negative: a store can't refund
 * more than was paid as far as the books go.
 */
export function returnLoss(i: Pick<Item, "status" | "cost_cents" | "quantity" | "store_refund_cents" | "return_cost_cents">): number {
  if (i.status !== "returned") return 0
  return Math.max(0, i.cost_cents * i.quantity - storeRefundCents(i)) + (i.return_cost_cents ?? 0)
}

export type Summary = {
  net: number
  revenue: number
  cogSold: number
  fees: number
  /** Ad / promotion costs of the sales in the range (row 355; already in net). */
  ads: number
  salesCount: number
  /** Sales whose cost the seller hasn't entered: their profit counts the cost as $0, so net is too high. */
  unknownCostSales: number
  avgProfit: number
  margin: number
  inventoryValue: number
  inventoryUnits: number
  inventoryItems: number
  totalItems: number
  /** Restocking fees and other return costs for stock taken back in the range (already in net). */
  returnLosses: number
  best: { item: Item; sale: SaleBreakdown } | null
}

/** Sales are filtered by sold_at within range; inventory is always a current snapshot. */
export function summarize(items: Item[], range: Period, now = new Date()): Summary {
  let net = 0, revenue = 0, cogSold = 0, fees = 0, ads = 0, salesCount = 0, unknownCostSales = 0
  let inventoryValue = 0, inventoryUnits = 0, inventoryItems = 0, totalItems = 0, returnLosses = 0
  let best: Summary["best"] = null

  for (const i of items) {
    if (i.status === "inventory") {
      inventoryValue += i.cost_cents * i.quantity
      inventoryUnits += i.quantity
      inventoryItems++
      if (inRange(i.purchased_at, range, now)) totalItems++
    } else if (i.status === "sold" && inRange(i.sold_at, range, now)) {
      const s = itemSale(i)
      net += s.net
      revenue += s.revenue
      cogSold += s.cog
      fees += s.fees
      ads += s.ads
      salesCount++
      totalItems++
      if (i.cost_unknown) unknownCostSales++
      // A sale with no cost entered would look like the best one just for missing its cost.
      else if (!best || s.net > best.sale.net) best = { item: i, sale: s }
    } else if (i.status === "returned" && inRange(i.returned_at, range, now)) {
      const loss = returnLoss(i)
      returnLosses += loss
      net -= loss
    }
  }

  return {
    net,
    revenue,
    cogSold,
    fees,
    ads,
    salesCount,
    unknownCostSales,
    avgProfit: salesCount ? Math.round((net + returnLosses) / salesCount) : 0,
    margin: revenue ? net / revenue : 0,
    inventoryValue,
    inventoryUnits,
    inventoryItems,
    totalItems,
    returnLosses,
    best,
  }
}

export type HaulLine = { title: string; quantity: number; estValueCents: number }

/**
 * Split a lump-sum receipt across lines proportionally to est. value × qty
 * (equal weight per unit if no values given). Costs are whole cents per unit,
 * so leftover cents go one-per-unit to the heaviest lines that can absorb them;
 * line totals match the receipt exactly unless every remaining line has more
 * units than there are leftover cents (drift is then < the smallest qty).
 */
export function distributeHaul(
  totalCents: number,
  lines: HaulLine[],
): { unitCostCents: number; lineTotalCents: number }[] {
  if (!lines.length) return []
  const qtys = lines.map((l) => Math.max(1, l.quantity))
  const weights = lines.map((l, i) => qtys[i] * Math.max(0, l.estValueCents))
  const w = weights.some((x) => x > 0) ? weights : qtys
  const sum = w.reduce((a, b) => a + b, 0)

  const units = w.map((wi, i) => Math.floor((totalCents * wi) / sum / qtys[i]))
  let leftover = totalCents - units.reduce((a, u, i) => a + u * qtys[i], 0)
  const order = w.map((wi, idx) => ({ wi, idx })).sort((a, b) => b.wi - a.wi)
  let progressed = true
  while (leftover > 0 && progressed) {
    progressed = false
    for (const { idx } of order) {
      if (qtys[idx] <= leftover) {
        units[idx]++
        leftover -= qtys[idx]
        progressed = true
      }
    }
  }
  return units.map((u, i) => ({ unitCostCents: u, lineTotalCents: u * qtys[i] }))
}

export function mileageDeduction(miles: number, rateCents: number): number {
  return Math.round(miles * rateCents)
}
