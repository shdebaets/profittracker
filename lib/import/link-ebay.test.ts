import { describe, expect, it } from "vitest"
import { ebayItemNumber, isEbayShortLink, linkState, rankChoices, titleOverlap } from "./link-ebay"

describe("ebayItemNumber", () => {
  it.each([
    ["256000000001", "256000000001"],
    [" #256 000 000 001 ", "256000000001"],
    ["https://www.ebay.com/itm/256000000001", "256000000001"],
    ["https://www.ebay.com/itm/Nike-Dunk-Low/256000000001?hash=item3b&var=0", "256000000001"],
    ["m.ebay.com/itm/256000000001?mkcid=16", "256000000001"],
    ["https://www.ebay.co.uk/itm/256000000001/", "256000000001"],
    ["https://cgi.ebay.com/ws/eBayISAPI.dll?ViewItem&item=256000000001", "256000000001"],
    ["Check out this listing! https://www.ebay.com/itm/256000000001 thanks", "256000000001"],
  ])("reads %s", (input, id) => expect(ebayItemNumber(input)).toBe(id))

  it.each(["", "my shoes", "12345", "https://ebay.us/m/AbC123", "https://www.ebay.com/usr/someone", "https://www.mercari.com/us/item/m12345678901/", "https://notebay.com/itm/256000000001"])(
    "finds no number in %s",
    (input) => expect(ebayItemNumber(input)).toBeNull(),
  )

  it("knows eBay's short share links", () => {
    expect(isEbayShortLink("https://ebay.us/m/AbC123")).toBe(true)
    expect(isEbayShortLink("https://www.ebay.com/itm/256000000001")).toBe(false)
  })
})

describe("rankChoices", () => {
  const choice = (externalId: string, title: string, onItem: string | null = null) => ({ externalId, title, onItem, url: "", priceCents: 100, photoUrl: null })

  it("puts the look-alike first, then listings on no item, then the rest", () => {
    const got = rankChoices("Nike Dunk Low Panda sz 10", [
      choice("1", "Coach Tote", "Coach"),
      choice("2", "Lego Falcon"),
      choice("3", "Nike Dunk Low Retro White Black Panda Men's Size 10"),
    ])
    expect(got.map((c) => [c.externalId, c.likely])).toEqual([["3", true], ["2", false], ["1", false]])
  })

  it("calls nothing likely when the item has no title", () => {
    expect(titleOverlap(null, "Nike Dunk")).toBe(0)
    expect(rankChoices(null, [choice("1", "Nike Dunk")])[0].likely).toBe(false)
  })
})

describe("linkState", () => {
  const row = (over: object = {}) => ({ item_id: "b", status: "active", offer_id: null, item: { title: "B", status: "inventory" }, ...over })

  it("is free on no item, or only on this one", () => {
    expect(linkState("a", null, []).state).toBe("free")
    expect(linkState("a", "a", [row({ item_id: "a" })]).state).toBe("free")
  })
  it("can move off another unsold item", () => expect(linkState("a", null, [row()]).state).toBe("move"))
  it.each([
    ["FlipLedger made it for another item (offer)", null, row({ offer_id: "9" })],
    ["its SKU is another item", "b", row()],
    ["the listing sold", null, row({ status: "sold" })],
    ["the other item sold", null, row({ item: { title: "B", status: "sold" } })],
  ])("stays put when %s", (_, sku, r) => expect(linkState("a", sku, [r]).state).toBe("fixed"))
})
