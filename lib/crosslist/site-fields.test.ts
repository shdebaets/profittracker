import { describe, expect, it } from "vitest"
import { categoryLevels, mergeSiteFields, readSiteFields, siteFieldsPatch } from "./site-fields"

describe("readSiteFields", () => {
  it("is empty for nothing or junk", () => {
    expect(readSiteFields(null)).toEqual({})
    expect(readSiteFields([])).toEqual({})
    expect(readSiteFields("x")).toEqual({})
  })
  it("keeps only each site's own keys", () => {
    expect(
      readSiteFields({
        poshmark: { category: " Men > Shoes ", originalPriceCents: 9000, shipping: { payer: "buyer", method: "own" } },
        mercari: { shipping: { payer: "buyer", method: "prepaid" }, originalPriceCents: 1 },
        ebay: { categoryId: "11450", category: "Men" },
        nope: { category: "x" },
        facebook: { category: "" },
      }),
    ).toEqual({
      poshmark: { category: "Men > Shoes", originalPriceCents: 9000 },
      mercari: { shipping: { payer: "buyer", method: "prepaid" } },
      ebay: { categoryId: "11450", category: "Men" },
    })
  })
  it("drops bad values", () => {
    expect(readSiteFields({ poshmark: { originalPriceCents: -5 }, ebay: { categoryId: "abc" }, mercari: { shipping: { payer: "me" } } })).toEqual({})
  })
})

describe("mergeSiteFields", () => {
  it("adds and replaces keys for one site, leaving the others", () => {
    const now = { mercari: { category: "Men" }, poshmark: { originalPriceCents: 5000 } }
    expect(mergeSiteFields(now, "poshmark", { originalPriceCents: 6000, category: "Men > Shoes" })).toEqual({
      mercari: { category: "Men" },
      poshmark: { originalPriceCents: 6000, category: "Men > Shoes" },
    })
  })
  it("removes a key set to null or blank, and the site once it's empty", () => {
    expect(mergeSiteFields({ facebook: { category: "Toys" } }, "facebook", { category: " " })).toEqual({})
    expect(mergeSiteFields({ mercari: { category: "Men", shipping: { payer: "buyer", method: "own" } } }, "mercari", { shipping: null })).toEqual({
      mercari: { category: "Men" },
    })
  })
  it("refuses a key the site doesn't take", () => {
    expect(() => mergeSiteFields({}, "mercari", { originalPriceCents: 100 })).toThrow()
    expect(() => mergeSiteFields({}, "facebook", { categoryId: "1" })).toThrow()
  })
  it("leaves keys that aren't in the patch", () => {
    expect(mergeSiteFields({ ebay: { categoryId: "1", category: "A" } }, "ebay", { category: "B" })).toEqual({ ebay: { categoryId: "1", category: "B" } })
  })
})

describe("siteFieldsPatch", () => {
  it("refuses unknown keys and bad shipping", () => {
    expect(siteFieldsPatch.safeParse({ size: "L" }).success).toBe(false)
    expect(siteFieldsPatch.safeParse({ shipping: { payer: "buyer", method: "fedex" } }).success).toBe(false)
    expect(siteFieldsPatch.safeParse({ shipping: { payer: "buyer", method: "prepaid" } }).success).toBe(true)
  })
})

describe("categoryLevels", () => {
  it("splits on > or ›", () => {
    expect(categoryLevels("Men > Shoes › Sneakers")).toEqual(["Men", "Shoes", "Sneakers"])
    expect(categoryLevels(undefined)).toEqual([])
    expect(categoryLevels(" > ")).toEqual([])
  })
})
