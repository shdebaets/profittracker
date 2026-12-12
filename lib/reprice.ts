// Bulk reprice: what each item's new price would be, and what may still be applied or undone.
// Pure. The seller approves exact old and new prices in the preview, and only those are saved.
import type { MarketplaceId } from "./marketplaces/registry"
import { askingPrice, repriced } from "./stale"
import type { Item } from "./types"

export type RepriceMode = "suggested" | "percent" | "amount" | "set"

/** The lowest a drop may go: a price, or what the item cost plus a profit (before fees and shipping). */
export type Floor = { kind: "price" | "profit"; cents: number }

/** percent: 1–90 down, 1–200 up; amount and set: cents; suggested: no value (each item's sold median). */
export type RepriceChange = { mode: RepriceMode; value?: number; up?: boolean; floor?: Floor }

/** Most items in one run. eBay gives the whole app 5,000 Trading API calls a day by default, and each
 *  listing imported from eBay takes one per price change. */
export const REPRICE_MAX = 200
/** Items sent to the server at a time, so progress shows and a dropped connection loses little. */
export const REPRICE_BATCH = 5

export type RepriceRow = {
  id: string
  priceCents: number | null
  /** What one unit cost; null when the seller hasn't entered it. */
  costCents: number | null
}

export type RepriceItem = RepriceRow & { title: string; /** Where it's live. */ sites: MarketplaceId[] }

export const toRepriceItem = (i: Item): RepriceItem => ({
  id: i.id,
  title: i.title || `Item #${i.seq}`,
  priceCents: askingPrice(i),
  costCents: i.cost_unknown ? null : i.cost_cents,
  sites: i.listings.filter((l) => l.status === "active").map((l) => l.marketplace),
})

export type PlannedChange = { id: string; from: number | null; to: number; /** Stopped at the floor. */ floored: boolean }

export type RepricePlan = {
  changes: PlannedChange[]
  /** No price to move from yet (percent/amount). */
  noPrice: string[]
  /** No sold median on file (suggested). */
  noSuggestion: string[]
  /** "Cost + profit" floor, but no cost entered. */
  noCost: string[]
  /** Already at or under the floor, so a drop leaves it alone. */
  atFloor: string[]
  /** Already at that price. */
  unchanged: string[]
}

/** Whether the floor matters: raising by % or $ never goes under anything. */
export const usesFloor = (c: RepriceChange) => c.mode === "suggested" || c.mode === "set" || !c.up

/**
 * `suggested` maps an item id to its suggested price in cents (the recent sold median).
 * The floor only stops drops: it never raises a price that's already under it.
 */
export function planReprice(rows: RepriceRow[], c: RepriceChange, suggested: Record<string, number> = {}): RepricePlan {
  const plan: RepricePlan = { changes: [], noPrice: [], noSuggestion: [], noCost: [], atFloor: [], unchanged: [] }
  const floor = usesFloor(c) ? c.floor : undefined
  for (const r of rows) {
    let to: number
    if (c.mode === "suggested") {
      const s = suggested[r.id]
      if (!(s > 0)) {
        plan.noSuggestion.push(r.id)
        continue
      }
      to = repriced(0, { mode: "set", value: s })
    } else {
      if (r.priceCents == null && c.mode !== "set") {
        plan.noPrice.push(r.id)
        continue
      }
      to = repriced(r.priceCents ?? 0, { mode: c.mode, value: c.value ?? 0, up: c.up })
    }
    let floored = false
    if (floor) {
      if (floor.kind === "profit" && r.costCents == null) {
        plan.noCost.push(r.id)
        continue
      }
      const min = floor.kind === "profit" ? r.costCents! + floor.cents : floor.cents
      const drop = r.priceCents == null || to < r.priceCents
      if (drop && to < min) {
        if (r.priceCents != null && r.priceCents <= min) {
          plan.atFloor.push(r.id)
          continue
        }
        to = min
        floored = true
      }
    }
    if (to === r.priceCents) plan.unchanged.push(r.id)
    else plan.changes.push({ id: r.id, from: r.priceCents, to, floored })
  }
  return plan
}

/** Whether the panel's input is usable for this mode. */
export function validChange(c: RepriceChange): boolean {
  if (c.floor && usesFloor(c) && c.floor.kind === "price" && !(c.floor.cents > 0)) return false
  if (c.mode === "suggested") return true
  const v = c.value ?? 0
  return c.mode === "percent" ? v >= 1 && v <= (c.up ? 200 : 90) : v > 0
}

// ---- Applying and undoing (one item at a time, safe to send twice) ----

/** One item's line in a saved run (table reprice_changes). */
export type RepriceRecord = {
  item_id: string
  from_cents: number | null
  to_cents: number
  /** items.list_price_cents before the run; null when the price came from a listing. */
  list_price_before: number | null
  /** Each live listing's price before the run. */
  listings_before: { id: string; priceCents: number | null }[]
}

/** A run that can still be undone, as the Undo row shows it. */
export type LastReprice = { runId: string; at: string; items: { id: string; title: string; from: number | null; to: number }[] }

type ListingState = Pick<Item["listings"][number], "id" | "status" | "price_cents" | "sync_status" | "pending_changes">
type ItemState = Pick<Item, "status" | "list_price_cents"> & { listings: ListingState[] }

/**
 * Whether an approved change may still go through. "resume": this run already set the price (a batch
 * sent twice, or Retry), so only its listings are looked at and a percentage is never taken twice.
 */
export function applyStep(item: ItemState, want: { from: number | null; to: number }, alreadyInRun: boolean): "apply" | "resume" | "sold" | "changed" {
  if (item.status !== "inventory") return "sold"
  if (alreadyInRun && item.list_price_cents === want.to) return "resume"
  return askingPrice(item as Item) === want.from ? "apply" : "changed"
}

/** Live listings that don't have the new price yet. */
export const listingsToReprice = (item: ItemState, to: number) =>
  item.listings.filter((l) => l.status === "active" && (l.price_cents !== to || l.sync_status === "failed")).map((l) => l.id)

/** Sold or re-priced since the run: leave it alone. */
export function undoStep(item: ItemState, r: RepriceRecord): "undo" | "sold" | "changed" {
  if (item.status !== "inventory") return "sold"
  return item.list_price_cents === r.to_cents || item.list_price_cents === r.list_price_before ? "undo" : "changed"
}

/** What each live listing goes back to. Listings re-priced on their own since the run are left alone. */
export function listingsToUndo(item: ItemState, r: RepriceRecord): { id: string; priceCents: number }[] {
  const out: { id: string; priceCents: number }[] = []
  for (const l of item.listings) {
    if (l.status !== "active") continue
    const back = r.listings_before.find((b) => b.id === l.id)?.priceCents ?? r.from_cents
    if (back == null) continue
    const hasRunPrice = l.price_cents === r.to_cents
    // eBay refused the new price (or, on a second try, the old one): the listing is still marked failed.
    const refused = l.sync_status === "failed" && [r.to_cents, back].includes(l.pending_changes?.priceCents ?? -1)
    if (hasRunPrice || refused) out.push({ id: l.id, priceCents: back })
  }
  return out
}
