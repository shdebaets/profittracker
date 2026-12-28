import { describe, expect, it } from "vitest"
import { offerPriceHint } from "./offer-hint"

const sold = { status: "sold" as const, sale_price_cents: 4500 }

describe("offerPriceHint", () => {
  it("shows on Poshmark and Mercari sales FlipLedger recorded at the page price", () => {
    expect(offerPriceHint({ ...sold, sale_lines: [{ marketplace: "poshmark", sale_cents: 4500 }] })).toBe("poshmark")
    expect(offerPriceHint({ ...sold, sale_lines: [{ marketplace: "mercari", sale_cents: null }] })).toBe("mercari")
  })

  it("goes once the seller changed the price", () => {
    expect(offerPriceHint({ ...sold, sale_price_cents: 3800, sale_lines: [{ marketplace: "poshmark", sale_cents: 4500 }] })).toBeNull()
  })

  it("isn't shown for hand-marked sales, eBay sales or unsold items", () => {
    expect(offerPriceHint({ ...sold, sale_lines: [] })).toBeNull()
    expect(offerPriceHint({ ...sold })).toBeNull()
    expect(offerPriceHint({ ...sold, sale_lines: [{ marketplace: "ebay", sale_cents: 4500 }] })).toBeNull()
    expect(offerPriceHint({ status: "inventory", sale_price_cents: null, sale_lines: [{ marketplace: "poshmark", sale_cents: 4500 }] })).toBeNull()
  })
})
