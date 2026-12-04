// Row 186: an "OfferUp" sale imported from a sheet is a local cash sale on OfferUp.
import { describe, expect, it } from "vitest"
import { platformFrom } from "./rows"
import { marketplace } from "@/lib/marketplaces/registry"

describe("OfferUp", () => {
  it("imports as a no-fee sale on OfferUp", () => {
    expect(platformFrom("OfferUp")).toEqual({ platform: "cash", soldOn: "offerup" })
    expect(platformFrom("offer up local")).toEqual({ platform: "cash", soldOn: "offerup" })
    expect(platformFrom("craigslist")).toEqual({ platform: "cash", soldOn: null })
  })
  it("is an assisted marketplace with no fee", () => {
    expect(marketplace("offerup")).toMatchObject({ mode: "assisted", feePreset: "cash" })
    expect(marketplace("offerup").warning).toMatch(/own risk/)
  })
})
