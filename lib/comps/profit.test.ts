import { describe, expect, it } from "vitest"
import { feeText, platformProfit, PROFIT_PLATFORMS, profitPlatform } from "./profit"
import { buyProfit } from "./stats"

describe("profit per platform", () => {
  it("lists the registry's marketplaces, eBay first, with FB local and shipped", () => {
    expect(PROFIT_PLATFORMS[0].id).toBe("ebay")
    expect(PROFIT_PLATFORMS.map((p) => p.id)).toEqual(expect.arrayContaining(["mercari", "poshmark", "facebook", "facebook_shipped", "depop", "vinted"]))
    expect(profitPlatform("nope").id).toBe("ebay")
  })
  it("eBay: 13.6% + $0.40 and a $6 label, same as buyProfit", () => {
    expect(platformProfit(1000, 4000)).toEqual({ profit: 4000 - 584 - 600 - 1000, fees: 584, label: 600, roi: 1.816 })
    expect(platformProfit(1000, 4000).profit).toBe(buyProfit(1000, 4000).profit)
  })
  it("Mercari 10%, Depop 3.3% + $0.45", () => {
    expect(platformProfit(1000, 4000, "mercari").fees).toBe(400)
    expect(platformProfit(1000, 4000, "depop").fees).toBe(132 + 45)
  })
  it("Poshmark: 20%, flat $2.95 under $15", () => {
    expect(platformProfit(1000, 4000, "poshmark").fees).toBe(800)
    expect(platformProfit(500, 1200, "poshmark").fees).toBe(295)
  })
  it("Facebook local and Vinted: no fee; FB shipped 10% with a $0.80 minimum", () => {
    expect(platformProfit(1000, 4000, "facebook", 0)).toMatchObject({ fees: 0, profit: 3000 })
    expect(platformProfit(1000, 4000, "facebook_shipped", 0)).toMatchObject({ fees: 400, profit: 2600 })
    expect(platformProfit(100, 500, "facebook_shipped", 0).fees).toBe(80)
    expect(platformProfit(1000, 4000, "vinted", 850).profit).toBe(2150)
  })
  it("never takes a negative label", () => {
    expect(platformProfit(1000, 4000, "facebook", -500).profit).toBe(3000)
  })
  it("describes the fee at the sale price", () => {
    expect(feeText(profitPlatform("ebay"), 4000)).toBe("13.6% + $0.40")
    expect(feeText(profitPlatform("ebay"), 900)).toBe("13.6% + $0.30")
    expect(feeText(profitPlatform("poshmark"), 1000)).toBe("$2.95")
    expect(feeText(profitPlatform("facebook"), 4000)).toBe("no fee")
  })
})
