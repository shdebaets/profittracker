// "Fix past sales" (tracker row 368, Paige Dec 24 2026: "Sales fees and shipping fees are not
// correctly adding on to Flip Ledger ... add a feature for people to backlog issues like that").
// Finds sold rows with a $0 label or $0 fee and works out what a bulk change would do. Pure, tested.
import { calcSale, feeFor, type Fee, type FeeRates } from "@/lib/profit"
import type { MarketplaceId } from "@/lib/marketplaces/registry"
import type { Platform } from "@/lib/types"

/** Most sales one preview lists (and one run changes). */
export const FIX_MAX = 500
/** Rows per apply / undo call. */
export const FIX_BATCH = 100

export type FixSite = MarketplaceId | "local" | "other"
export const FIX_SITES: { id: FixSite; label: string }[] = [
  { id: "ebay", label: "eBay" },
  { id: "poshmark", label: "Poshmark" },
  { id: "mercari", label: "Mercari" },
  { id: "depop", label: "Depop" },
  { id: "facebook", label: "Facebook" },
  { id: "vinted", label: "Vinted" },
  { id: "local", label: "Local / cash" },
  { id: "other", label: "Other" },
]

export type FixProblem = "label" | "fee" | "either" | "all"
export const FIX_PROBLEMS: { id: FixProblem; label: string }[] = [
  { id: "either", label: "$0 label or $0 fee" },
  { id: "label", label: "$0 label" },
  { id: "fee", label: "$0 fee" },
  { id: "all", label: "Every sale" },
]

export type FixRow = {
  id: string
  title: string | null
  sold_at: string | null
  platform: Platform | null
  sold_on: MarketplaceId | null
  sale_price_cents: number | null
  quantity: number
  buyer_shipping_cents: number
  fee_pct: number
  fee_fixed_cents: number
  label_cost_cents: number
}

/** What's changed on a sale: the fee (and its preset) and the label. Also what's saved for Undo. */
export type FixValues = { platform: Platform | null; fee_pct: number; fee_fixed_cents: number; label_cost_cents: number }

const PLATFORM_SITE: Partial<Record<Platform, FixSite>> = {
  ebay: "ebay",
  poshmark: "poshmark",
  poshmark_amz: "poshmark",
  mercari_depop: "mercari",
  depop: "depop",
  facebook: "facebook",
  cash: "local",
}

/** Where it sold: the marketplace sync or the seller recorded, else what its fee preset says. */
export const saleSite = (r: Pick<FixRow, "sold_on" | "platform">): FixSite =>
  r.sold_on ?? (r.platform ? PLATFORM_SITE[r.platform] ?? "other" : "other")

/** A sale's revenue: item price × quantity + what the buyer paid for shipping. */
export const saleRevenue = (r: Pick<FixRow, "sale_price_cents" | "quantity" | "buyer_shipping_cents">) =>
  (r.sale_price_cents ?? 0) * Math.max(1, Math.floor(r.quantity || 1)) + (r.buyer_shipping_cents ?? 0)

/** The fee in cents, the same way the rest of the app counts it. */
export const saleFee = (r: Pick<FixRow, "sale_price_cents" | "quantity" | "buyer_shipping_cents"> & { fee_pct: number; fee_fixed_cents: number }) =>
  calcSale({ costCents: 0, salePriceCents: r.sale_price_cents ?? 0, quantity: r.quantity, buyerShippingCents: r.buyer_shipping_cents, feePct: Number(r.fee_pct), feeFixedCents: r.fee_fixed_cents }).fees

/** Synced eBay sales hold eBay's own fee as a flat amount: a bulk fee change never replaces it. */
export const hasEbayExactFee = (r: Pick<FixRow, "platform" | "fee_pct" | "fee_fixed_cents">) =>
  r.platform === "ebay" && !Number(r.fee_pct) && r.fee_fixed_cents > 0

export type FixFilter = { site: FixSite | "any"; problem: FixProblem; fromMs: number | null; toMs: number | null }

export function matchesFilter(r: FixRow, f: FixFilter): boolean {
  if (f.site !== "any" && saleSite(r) !== f.site) return false
  const at = r.sold_at ? Date.parse(r.sold_at) : NaN
  if (f.fromMs != null && !(at >= f.fromMs)) return false
  if (f.toMs != null && !(at <= f.toMs)) return false
  // A $0 sale has no fee to miss.
  const noFee = saleRevenue(r) > 0 && saleFee(r) === 0
  const noLabel = r.label_cost_cents === 0
  switch (f.problem) {
    case "label": return noLabel
    case "fee": return noFee
    case "either": return noLabel || noFee
    default: return true
  }
}

/**
 * The change to make. label: one amount for every sale (a label is per sale, not per unit).
 * fee: a preset, worked out per sale with its tiers (`feeFor`), or "custom" with the seller's own
 * % and $. ebayFees: eBay's exact fee per sale id, read from eBay (only for sales that have one).
 */
export type FixChange = {
  labelCents?: number | null
  fee?: { preset: Platform; pct?: number; fixedCents?: number } | null
  ebayFees?: Record<string, number> | null
}

export type PlannedFix = {
  id: string
  title: string | null
  soldAt: string | null
  site: FixSite
  before: FixValues
  after: FixValues
  feeBefore: number
  feeAfter: number
  /** Why the fee wasn't changed, when a fee change was asked for. */
  kept?: "ebay_exact" | "no_ebay_fee"
}

export const valuesOf = (r: FixRow): FixValues => ({
  platform: r.platform,
  fee_pct: Number(r.fee_pct),
  fee_fixed_cents: r.fee_fixed_cents,
  label_cost_cents: r.label_cost_cents,
})

export const sameValues = (a: FixValues, b: FixValues) =>
  a.platform === b.platform && Number(a.fee_pct) === Number(b.fee_pct) && a.fee_fixed_cents === b.fee_fixed_cents && a.label_cost_cents === b.label_cost_cents

function newFee(r: FixRow, fee: NonNullable<FixChange["fee"]>, rates?: FeeRates): Fee {
  if (fee.preset === "custom") return { pct: fee.pct ?? 0, fixedCents: fee.fixedCents ?? 0 }
  return feeFor(fee.preset, saleRevenue(r), rates)
}

/**
 * Old → new for each sale the filter finds, sold newest first. Sales the change leaves exactly as
 * they are are left out, except ones whose fee was kept on purpose (shown with `kept`, never applied). Rows are capped at FIX_MAX; `total` says how many matched.
 */
export function planFix(rows: FixRow[], filter: FixFilter, change: FixChange, rates?: FeeRates): { total: number; changes: PlannedFix[] } {
  const matched = rows
    .filter((r) => matchesFilter(r, filter))
    .sort((a, b) => (b.sold_at ?? "").localeCompare(a.sold_at ?? ""))
  const changes: PlannedFix[] = []
  for (const r of matched) {
    const before = valuesOf(r)
    const after = { ...before }
    let kept: PlannedFix["kept"]
    if (change.labelCents != null) after.label_cost_cents = Math.max(0, Math.round(change.labelCents))
    if (change.ebayFees) {
      const exact = change.ebayFees[r.id]
      if (exact != null) Object.assign(after, { platform: "ebay", fee_pct: 0, fee_fixed_cents: Math.max(0, Math.round(exact)) })
      else kept = "no_ebay_fee"
    } else if (change.fee) {
      if (hasEbayExactFee(r)) kept = "ebay_exact"
      else {
        const f = newFee(r, change.fee, rates)
        Object.assign(after, { platform: change.fee.preset, fee_pct: f.pct, fee_fixed_cents: f.fixedCents })
      }
    }
    if (sameValues(before, after) && !kept) continue
    changes.push({
      id: r.id,
      title: r.title,
      soldAt: r.sold_at,
      site: saleSite(r),
      before,
      after,
      feeBefore: saleFee({ ...r, ...before }),
      feeAfter: saleFee({ ...r, ...after }),
      ...(kept ? { kept } : {}),
    })
  }
  return { total: changes.length, changes: changes.slice(0, FIX_MAX) }
}

/** How a set of picked changes moves profit: fees and labels both come off it. */
export function profitEffect(changes: Pick<PlannedFix, "before" | "after" | "feeBefore" | "feeAfter">[]): number {
  return changes.reduce((a, c) => a - (c.feeAfter - c.feeBefore) - (c.after.label_cost_cents - c.before.label_cost_cents), 0)
}

/** Apply only when the sale is still what the preview showed (and still sold). */
export function fixStep(current: (FixValues & { status: string }) | undefined, want: FixValues): "apply" | "gone" | "changed" {
  if (!current || current.status !== "sold") return "gone"
  return sameValues(current, want) ? "apply" : "changed"
}
