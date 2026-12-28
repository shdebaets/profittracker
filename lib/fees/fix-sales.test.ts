import { describe, expect, it } from "vitest"
import { fixStep, matchesFilter, planFix, profitEffect, saleSite, type FixFilter, type FixRow } from "./fix-sales"

const row = (over: Partial<FixRow> = {}): FixRow => ({
  id: "a",
  title: "Shoe",
  sold_at: "2026-12-10T17:00:00Z",
  platform: "poshmark",
  sold_on: "poshmark",
  sale_price_cents: 4000,
  quantity: 1,
  buyer_shipping_cents: 0,
  fee_pct: 0.2,
  fee_fixed_cents: 0,
  label_cost_cents: 0,
  ...over,
})
const all: FixFilter = { site: "any", problem: "all", fromMs: null, toMs: null }

describe("saleSite", () => {
  it("uses where it sold, else the fee preset", () => {
    expect(saleSite({ sold_on: "mercari", platform: "cash" })).toBe("mercari")
    expect(saleSite({ sold_on: null, platform: "mercari_depop" })).toBe("mercari")
    expect(saleSite({ sold_on: null, platform: "poshmark_amz" })).toBe("poshmark")
    expect(saleSite({ sold_on: null, platform: "cash" })).toBe("local")
    expect(saleSite({ sold_on: null, platform: "card" })).toBe("other")
    expect(saleSite({ sold_on: null, platform: null })).toBe("other")
  })
})

describe("matchesFilter", () => {
  it("finds $0 labels and $0 fees", () => {
    const noLabel = row()
    const noFee = row({ id: "b", fee_pct: 0, label_cost_cents: 500 })
    const fine = row({ id: "c", label_cost_cents: 500 })
    const freeSale = row({ id: "d", sale_price_cents: 0, fee_pct: 0, label_cost_cents: 500 })
    const f = (problem: FixFilter["problem"]) => [noLabel, noFee, fine, freeSale].filter((r) => matchesFilter(r, { ...all, problem })).map((r) => r.id)
    expect(f("label")).toEqual(["a"])
    expect(f("fee")).toEqual(["b"]) // a $0 sale has no fee to miss
    expect(f("either")).toEqual(["a", "b"])
    expect(f("all")).toEqual(["a", "b", "c", "d"])
  })

  it("filters by site and by days, both ends included", () => {
    const r = row()
    expect(matchesFilter(r, { ...all, site: "mercari" })).toBe(false)
    expect(matchesFilter(r, { ...all, site: "poshmark" })).toBe(true)
    const at = Date.parse(r.sold_at!)
    expect(matchesFilter(r, { ...all, fromMs: at, toMs: at })).toBe(true)
    expect(matchesFilter(r, { ...all, fromMs: at + 1 })).toBe(false)
    expect(matchesFilter(row({ sold_at: null }), { ...all, fromMs: 0 })).toBe(false)
  })
})

describe("planFix", () => {
  it("sets one label cost on every matched sale, newest first, and leaves ones already there out", () => {
    const rows = [row({ id: "old", sold_at: "2026-11-01T00:00:00Z" }), row({ id: "new" }), row({ id: "same", label_cost_cents: 650 })]
    const p = planFix(rows, all, { labelCents: 650 })
    expect(p.changes.map((c) => c.id)).toEqual(["new", "old"])
    expect(p.changes[0].after.label_cost_cents).toBe(650)
    expect(p.changes[0].after.fee_pct).toBe(0.2)
    expect(profitEffect(p.changes)).toBe(-1300)
  })

  it("works a preset out per sale with its tiers and keeps eBay's exact fee", () => {
    const small = row({ id: "small", sale_price_cents: 1000, fee_pct: 0, platform: "cash" })
    const exact = row({ id: "exact", platform: "ebay", sold_on: "ebay", fee_pct: 0, fee_fixed_cents: 560 })
    const p = planFix([small, exact], all, { fee: { preset: "poshmark" } })
    const s = p.changes.find((c) => c.id === "small")!
    expect(s.after).toMatchObject({ platform: "poshmark", fee_pct: 0, fee_fixed_cents: 295 }) // flat $2.95 under $15
    expect(s.feeBefore).toBe(0)
    expect(s.feeAfter).toBe(295)
    const e = p.changes.find((c) => c.id === "exact")!
    expect(e.kept).toBe("ebay_exact")
    expect(e.after).toEqual(e.before)
  })

  it("uses the seller's eBay rate and a custom fee", () => {
    const r = row({ platform: "ebay", sold_on: "ebay", fee_pct: 0.136, fee_fixed_cents: 40 })
    expect(planFix([r], all, { fee: { preset: "ebay" } }, { ebayPct: 0.127 }).changes[0].after.fee_pct).toBe(0.127)
    const c = planFix([r], all, { fee: { preset: "custom", pct: 0.05, fixedCents: 25 } }).changes[0]
    expect(c.after).toMatchObject({ platform: "custom", fee_pct: 0.05, fee_fixed_cents: 25 })
    expect(c.feeAfter).toBe(225)
  })

  it("puts in eBay's exact fee where eBay has one", () => {
    const synced = row({ id: "s", platform: "ebay", sold_on: "ebay", fee_pct: 0, fee_fixed_cents: 0 })
    const byHand = row({ id: "h", platform: "ebay", sold_on: "ebay", fee_pct: 0.136, fee_fixed_cents: 40 })
    const p = planFix([synced, byHand], all, { ebayFees: { s: 612 } })
    expect(p.changes.find((c) => c.id === "s")!.after).toMatchObject({ platform: "ebay", fee_pct: 0, fee_fixed_cents: 612 })
    expect(p.changes.find((c) => c.id === "h")!.kept).toBe("no_ebay_fee")
    expect(profitEffect(p.changes.filter((c) => !c.kept))).toBe(-612)
  })
})

describe("fixStep", () => {
  const v = { platform: "poshmark" as const, fee_pct: 0.2, fee_fixed_cents: 0, label_cost_cents: 0 }
  it("applies only to a sale still as the preview showed it", () => {
    expect(fixStep({ ...v, status: "sold" }, v)).toBe("apply")
    expect(fixStep({ ...v, label_cost_cents: 300, status: "sold" }, v)).toBe("changed")
    expect(fixStep({ ...v, status: "inventory" }, v)).toBe("gone")
    expect(fixStep(undefined, v)).toBe("gone")
  })
})
