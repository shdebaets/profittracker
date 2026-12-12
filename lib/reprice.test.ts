import { describe, expect, it } from "vitest"
import { applyStep, listingsToReprice, listingsToUndo, planReprice, undoStep, validChange, type RepriceRecord } from "./reprice"
import { repriced } from "./stale"
import type { Listing } from "./types"

const rows = [
  { id: "a", priceCents: 4000, costCents: 1000 },
  { id: "b", priceCents: 150, costCents: 100 },
  { id: "c", priceCents: null, costCents: null },
]

describe("repriced", () => {
  it("drops by percent, rounding to cents", () => expect(repriced(3333, { mode: "percent", value: 15 })).toBe(2833))
  it("drops by an amount", () => expect(repriced(4000, { mode: "amount", value: 500 })).toBe(3500))
  it("raises by percent and by an amount", () => {
    expect(repriced(3333, { mode: "percent", value: 10, up: true })).toBe(3666)
    expect(repriced(4000, { mode: "amount", value: 250, up: true })).toBe(4250)
  })
  it("sets a price", () => expect(repriced(4000, { mode: "set", value: 2599 })).toBe(2599))
  it("never goes under $0.99", () => {
    expect(repriced(150, { mode: "amount", value: 500 })).toBe(99)
    expect(repriced(100, { mode: "percent", value: 90 })).toBe(99)
    expect(repriced(4000, { mode: "set", value: 10 })).toBe(99)
  })
})

describe("planReprice", () => {
  it("percent: skips items without a price", () => {
    const p = planReprice(rows, { mode: "percent", value: 20 })
    expect(p.changes).toEqual([
      { id: "a", from: 4000, to: 3200, floored: false },
      { id: "b", from: 150, to: 120, floored: false },
    ])
    expect(p.noPrice).toEqual(["c"])
  })

  it("amount: floors at $0.99", () => {
    expect(planReprice(rows, { mode: "amount", value: 1000 }).changes.map((c) => c.to)).toEqual([3000, 99])
  })

  it("set: prices items that had none", () => {
    const p = planReprice(rows, { mode: "set", value: 2500 })
    expect(p.changes.map((c) => c.id)).toEqual(["a", "b", "c"])
    expect(p.noPrice).toEqual([])
  })

  it("suggested: each item gets its own median, others are skipped", () => {
    const p = planReprice(rows, { mode: "suggested" }, { a: 2950, c: 1200 })
    expect(p.changes).toEqual([
      { id: "a", from: 4000, to: 2950, floored: false },
      { id: "c", from: null, to: 1200, floored: false },
    ])
    expect(p.noSuggestion).toEqual(["b"])
  })

  it("leaves items already at the new price alone", () => {
    const p = planReprice(rows, { mode: "set", value: 4000 })
    expect(p.unchanged).toEqual(["a"])
    expect(p.changes.map((c) => c.id)).toEqual(["b", "c"])
  })
})

describe("planReprice: floor", () => {
  const price = (cents: number) => ({ kind: "price" as const, cents })
  const profit = (cents: number) => ({ kind: "profit" as const, cents })

  it("stops a drop at the lowest price", () => {
    const p = planReprice([rows[0]], { mode: "percent", value: 50, floor: price(2500) })
    expect(p.changes).toEqual([{ id: "a", from: 4000, to: 2500, floored: true }])
  })
  it("never raises a price that's already at or under the floor", () => {
    const p = planReprice(rows, { mode: "percent", value: 10, floor: price(4000) })
    expect(p.changes).toEqual([])
    expect(p.atFloor).toEqual(["a", "b"])
  })
  it("cost + profit uses each item's own cost and lists items without one", () => {
    const p = planReprice([rows[0], { id: "n", priceCents: 3000, costCents: null }], { mode: "percent", value: 90, floor: profit(500) })
    expect(p.changes).toEqual([{ id: "a", from: 4000, to: 1500, floored: true }])
    expect(p.noCost).toEqual(["n"])
  })
  it("an empty profit means never under cost", () => {
    expect(planReprice([rows[0]], { mode: "amount", value: 3900, floor: profit(0) }).changes[0].to).toBe(1000)
  })
  it("applies to set and suggested prices, and to items with no price yet", () => {
    expect(planReprice([rows[0]], { mode: "set", value: 500, floor: price(2000) }).changes[0].to).toBe(2000)
    expect(planReprice([rows[2]], { mode: "suggested", floor: price(2000) }, { c: 1200 }).changes[0]).toMatchObject({ to: 2000, floored: true })
  })
  it("a raise goes through even under the floor", () => {
    expect(planReprice([rows[1]], { mode: "set", value: 300, floor: price(2000) }).changes[0].to).toBe(300)
    expect(planReprice([rows[1]], { mode: "percent", value: 100, up: true, floor: price(2000) }).changes[0].to).toBe(300)
  })
  it("needs an amount for a lowest price", () => {
    expect(validChange({ mode: "percent", value: 10, floor: price(0) })).toBe(false)
    expect(validChange({ mode: "percent", value: 10, floor: profit(0) })).toBe(true)
    expect(validChange({ mode: "percent", value: 10, up: true, floor: price(0) })).toBe(true)
  })
})

const listing = (id: string, price_cents: number | null, extra: Partial<Listing> = {}) =>
  ({ id, status: "active", price_cents, sync_status: "synced", pending_changes: null, ...extra }) as Listing
const item = (list_price_cents: number | null, listings: Listing[] = [], status: "inventory" | "sold" = "inventory") => ({ status, list_price_cents, listings })

describe("applying a run", () => {
  const want = { from: 4000, to: 3200 }
  it("applies only to the price the seller saw", () => {
    expect(applyStep(item(4000), want, false)).toBe("apply")
    expect(applyStep(item(3900), want, false)).toBe("changed")
    expect(applyStep(item(null, [listing("e", 4000)]), want, false)).toBe("apply")
    expect(applyStep(item(4000, [], "sold"), want, false)).toBe("sold")
  })
  it("sent twice, it doesn't change the price again", () => {
    expect(applyStep(item(3200), want, true)).toBe("resume")
    expect(applyStep(item(3200), want, false)).toBe("changed")
  })
  it("a run that saved its row but not the price still applies", () => expect(applyStep(item(4000), want, true)).toBe("apply"))
  it("on a retry, only listings without the new price are sent", () => {
    const i = item(3200, [listing("ok", 3200), listing("bad", 4000, { sync_status: "failed" }), listing("gone", 4000, { status: "delisted" })])
    expect(listingsToReprice(i, 3200)).toEqual(["bad"])
  })
})

describe("undoing a run", () => {
  const rec: RepriceRecord = {
    item_id: "a", from_cents: 4000, to_cents: 3200, list_price_before: 4000,
    listings_before: [{ id: "e", priceCents: 4200 }, { id: "p", priceCents: 4000 }, { id: "f", priceCents: 4000 }],
  }
  it("leaves items sold or re-priced since", () => {
    expect(undoStep(item(3200), rec)).toBe("undo")
    expect(undoStep(item(4000), rec)).toBe("undo") // a second try after a failed eBay call
    expect(undoStep(item(2900), rec)).toBe("changed")
    expect(undoStep(item(3200, [], "sold"), rec)).toBe("sold")
  })
  it("gives each listing its own old price and leaves ones changed since", () => {
    const i = item(3200, [listing("e", 3200), listing("p", 3100), listing("new", 3200)])
    expect(listingsToUndo(i, rec)).toEqual([{ id: "e", priceCents: 4200 }, { id: "new", priceCents: 4000 }])
  })
  it("clears a price eBay refused, and retries an undo eBay refused", () => {
    const refused = listing("f", 4000, { sync_status: "failed", pending_changes: { priceCents: 3200 } })
    const again = listing("f", 4000, { sync_status: "failed", pending_changes: { priceCents: 4000 } })
    expect(listingsToUndo(item(3200, [refused]), rec)).toEqual([{ id: "f", priceCents: 4000 }])
    expect(listingsToUndo(item(4000, [again]), rec)).toEqual([{ id: "f", priceCents: 4000 }])
    expect(listingsToUndo(item(4000, [listing("f", 4000)]), rec)).toEqual([])
  })
})

describe("validChange", () => {
  it("checks the value for the mode", () => {
    expect(validChange({ mode: "suggested" })).toBe(true)
    expect(validChange({ mode: "percent", value: 0 })).toBe(false)
    expect(validChange({ mode: "percent", value: 91 })).toBe(false)
    expect(validChange({ mode: "percent", value: 15 })).toBe(true)
    expect(validChange({ mode: "percent", value: 150, up: true })).toBe(true)
    expect(validChange({ mode: "percent", value: 201, up: true })).toBe(false)
    expect(validChange({ mode: "amount", value: 0 })).toBe(false)
    expect(validChange({ mode: "set", value: 1999 })).toBe(true)
  })
})
