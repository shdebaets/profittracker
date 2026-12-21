import { describe, expect, it } from "vitest"
import { feeFor, presetFor } from "@/lib/profit"
import { parseEbayRate, planEbayRecalc, rateText, type EbayFeeRow } from "./ebay-rate"

const row = (over: Partial<EbayFeeRow>): EbayFeeRow => ({
  id: "a", sale_price_cents: 10000, quantity: 1, buyer_shipping_cents: 0, fee_pct: 0.136, fee_fixed_cents: 40, sold_at: "2026-12-01T12:00:00Z", ...over,
})

describe("parseEbayRate", () => {
  it("reads a percent", () => {
    expect(parseEbayRate("12.7")).toBe(0.127)
    expect(parseEbayRate(" 12,35 % ")).toBe(0.1235)
  })
  it("blank is the standard rate, nonsense is NaN", () => {
    expect(parseEbayRate("")).toBeNull()
    expect(parseEbayRate("abc")).toBeNaN()
    expect(parseEbayRate("-1")).toBeNaN()
    expect(parseEbayRate("0")).toBeNaN()
    expect(parseEbayRate("31")).toBeNaN()
  })
  it("shows a rate back", () => {
    expect(rateText(0.127)).toBe("12.7")
    expect(rateText(null)).toBe("13.6")
  })
})

describe("seller's eBay rate", () => {
  it("feeFor and the eBay tile use it, keeping the per-order fee tiers", () => {
    expect(feeFor("ebay", 5000, { ebayPct: 0.127 })).toEqual({ pct: 0.127, fixedCents: 40 })
    expect(feeFor("ebay", 900, { ebayPct: 0.127 })).toEqual({ pct: 0.127, fixedCents: 30 })
    expect(feeFor("ebay", 5000)).toEqual({ pct: 0.136, fixedCents: 40 })
    expect(feeFor("poshmark", 5000, { ebayPct: 0.127 })).toEqual({ pct: 0.2, fixedCents: 0 })
    expect(presetFor("ebay", { ebayPct: 0.127 }).label).toBe("12.7% + $0.40 eBay")
    expect(presetFor("ebay", { ebayPct: null }).label).toBe("13.6% + $0.40 eBay")
  })
})

describe("planEbayRecalc", () => {
  it("changes rate-based sales and leaves eBay's real fees alone", () => {
    const rows = [
      row({ id: "rate" }),
      row({ id: "real", fee_pct: 0, fee_fixed_cents: 1302 }), // synced: eBay's actual fee
      row({ id: "same", fee_pct: 0.127 }),
    ]
    const p = planEbayRecalc(rows, 0.127)
    expect(p.ids).toEqual(["rate"])
    expect(p.feesBefore).toBe(1360 + 40)
    expect(p.feesAfter).toBe(1270 + 40)
  })
  it("counts shipping and quantity, and can start from a date", () => {
    const rows = [row({ id: "old", sold_at: "2026-01-05T12:00:00Z" }), row({ id: "new", quantity: 2, buyer_shipping_cents: 1000 })]
    const p = planEbayRecalc(rows, 0.127, Date.parse("2026-06-01T00:00:00Z"))
    expect(p.ids).toEqual(["new"])
    expect(p.feesAfter).toBe(Math.round(21000 * 0.127) + 40)
  })
})

describe("salePresetLabel", () => {
  it("names the rate a sale was charged", async () => {
    const { salePresetLabel } = await import("@/lib/profit")
    expect(salePresetLabel({ platform: "ebay", fee_pct: 0.127, fee_fixed_cents: 40 })).toBe("12.7% + $0.40 eBay")
    expect(salePresetLabel({ platform: "ebay", fee_pct: 0.136, fee_fixed_cents: 40 })).toBe("13.6% + $0.40 eBay")
    expect(salePresetLabel({ platform: "ebay", fee_pct: 0, fee_fixed_cents: 1302 })).toBe("eBay's exact fee")
    expect(salePresetLabel({ platform: "mercari_depop", fee_pct: 0.1 })).toBe("10% Mercari")
  })
})
