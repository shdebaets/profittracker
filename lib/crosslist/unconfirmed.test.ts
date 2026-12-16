import { describe, expect, it } from "vitest"
import { isUnconfirmed, listedResult } from "./unconfirmed"

describe("isUnconfirmed", () => {
  it("flags a live assisted listing with no link", () => {
    expect(isUnconfirmed({ marketplace: "facebook", status: "active", external_url: null })).toBe(true)
    expect(isUnconfirmed({ marketplace: "mercari", status: "active", external_url: "  " })).toBe(true)
  })
  it("leaves linked, ended and eBay listings alone", () => {
    expect(isUnconfirmed({ marketplace: "facebook", status: "active", external_url: "https://www.facebook.com/marketplace/item/123" })).toBe(false)
    expect(isUnconfirmed({ marketplace: "facebook", status: "delisted", external_url: null })).toBe(false)
    expect(isUnconfirmed({ marketplace: "ebay", status: "active", external_url: null })).toBe(false)
  })
})

describe("listedResult", () => {
  it("saves only when the extension found the listing's link", () => {
    expect(listedResult("https://www.facebook.com/marketplace/item/123")).toEqual({ save: true, url: "https://www.facebook.com/marketplace/item/123" })
    expect(listedResult(null)).toEqual({ save: false })
    expect(listedResult(undefined)).toEqual({ save: false })
    expect(listedResult("")).toEqual({ save: false })
    expect(listedResult("javascript:alert(1)")).toEqual({ save: false })
  })
})
