import { describe, expect, it } from "vitest"
import { aiCategoryFor, missingDetails, missingFor, siteMissing } from "./readiness"

const full = { photos: 2, title: "Nike Dunk", description: "Worn once", price: "45.00", condition: "good" }

describe("missingDetails", () => {
  it("is empty when everything is filled in", () => {
    expect(missingDetails(full)).toEqual([])
  })
  it("lists what's left, in form order", () => {
    expect(missingDetails({ photos: 0, title: " ", description: "", price: "", condition: "" })).toEqual([
      "Photo", "Title", "Description", "Condition", "Price",
    ])
  })
  it("treats a zero price as missing", () => {
    expect(missingDetails({ ...full, price: "0" })).toEqual(["Price"])
  })
})

describe("missingFor", () => {
  it("needs a category on every site", () => {
    for (const site of ["ebay", "facebook", "depop", "vinted"] as const) expect(missingFor(site, full)).toEqual(["Category"])
  })
  it("adds Poshmark's original price and Mercari's shipping", () => {
    expect(missingFor("poshmark", full)).toEqual(["Category", "Original price"])
    expect(missingFor("mercari", full)).toEqual(["Category", "Shipping"])
  })
  it("puts the shared details first", () => {
    expect(missingFor("mercari", { ...full, title: "" })).toEqual(["Title", "Category", "Shipping"])
  })
  it("is ready once each site's own fields are saved", () => {
    expect(missingFor("ebay", { ...full, fields: { categoryId: "11450", category: "Clothing > Men" } })).toEqual([])
    expect(missingFor("poshmark", { ...full, fields: { category: "Men > Shoes", originalPriceCents: 12000 } })).toEqual([])
    expect(missingFor("mercari", { ...full, fields: { category: "Men > Shoes", shipping: { payer: "buyer", method: "prepaid" } } })).toEqual([])
    expect(missingFor("facebook", { ...full, fields: { category: "Clothing & Shoes" } })).toEqual([])
  })
  it("counts the AI's category for a site, but not for eBay (its form needs eBay's own category)", () => {
    expect(siteMissing("mercari", { aiCategory: ["Men", "Shoes"], fields: { shipping: { payer: "seller", method: "own" } } })).toEqual([])
    expect(siteMissing("ebay", { aiCategory: ["Men"] })).toEqual(["Category"])
  })
  it("ignores a blank saved category", () => {
    expect(siteMissing("facebook", { fields: { category: "  " } })).toEqual(["Category"])
  })
})

describe("aiCategoryFor", () => {
  const hints = { mercariCategory: ["Men", "Tops"], poshmarkCategory: ["Men", "Shirts"] }
  it("picks the site's own AI path", () => {
    expect(aiCategoryFor("mercari", hints)).toEqual(["Men", "Tops"])
    expect(aiCategoryFor("poshmark", hints)).toEqual(["Men", "Shirts"])
    expect(aiCategoryFor("facebook", hints)).toEqual([])
    expect(aiCategoryFor("mercari", null)).toEqual([])
  })
})
