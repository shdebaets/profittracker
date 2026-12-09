import { describe, expect, it } from "vitest"
import { delistPush } from "./delist-notify"

describe("delistPush (row 258)", () => {
  it("returns null when nothing is left to take down", () => {
    expect(delistPush("ebay", { needsDelist: [], failed: [] }, "Lamp")).toBeNull()
  })
  it("names the marketplaces to delist and where it sold", () => {
    const m = delistPush("ebay", { needsDelist: ["mercari", "poshmark"], failed: [] }, "Vintage Lamp", "item-1")!
    expect(m.title).toMatch(/Sold/)
    expect(m.body).toContain('"Vintage Lamp" sold on eBay')
    expect(m.body).toContain("Mercari and Poshmark")
    expect(m.url).toBe("/")
    expect(m.tag).toBe("delist-item-1")
  })
  it("flags listings we could not end automatically", () => {
    const m = delistPush("poshmark", { needsDelist: [], failed: [{ marketplace: "ebay", error: "token expired" }] }, null)!
    expect(m.body).toContain("An item sold on Poshmark")
    expect(m.body).toContain("Delist it on eBay")
    expect(m.body).toContain("couldn't end it on eBay automatically")
  })
})
