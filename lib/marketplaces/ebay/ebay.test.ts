import { createHash } from "node:crypto"
import { describe, expect, it } from "vitest"
import { decrypt, encrypt } from "@/lib/crypto"
import { fitWithin } from "@/lib/image"
import { challengeResponse } from "./deletion"
import { adFeeCents, canPromote, defaultConditionId, EBAY_CONDITION_ENUM, EBAY_MARKETING_SCOPE, formatAdRate, normalizeAdRate, ebayTitle, lineFeeColumns, missingPolicies, ordersToSales, packedDims, packedWeightOz, policyBodies, weightText, dimsText, policyNeedsWeight, setupGaps, toEbayPackage, type EbayOrder } from "./mapping"

describe("ordersToSales", () => {
  const order: EbayOrder = {
    orderId: "12-34",
    creationDate: "2026-10-16T18:00:00.000Z",
    orderPaymentStatus: "PAID",
    cancelStatus: { cancelState: "NONE_REQUESTED" },
    totalMarketplaceFee: { value: "9.00" },
    lineItems: [
      { lineItemId: "a", sku: "item-1", title: "Nike Hoodie", quantity: 2, lineItemCost: { value: "40.00" }, deliveryCost: { shippingCost: { value: "5.00" } } },
      { lineItemId: "b", sku: "item-2", quantity: 1, lineItemCost: { value: "15.00" }, ebayCollectAndRemitTaxes: [{ amount: { value: "1.20" } }, { amount: { value: "0.05" } }] },
      // Listed straight on eBay (no SKU).
      { lineItemId: "c", title: "  Levi's  501 Jeans ", legacyItemId: "1234567890", quantity: 1, lineItemCost: { value: "30.00" } },
    ],
  }

  it("maps lines to per-unit sales and splits the real fee by line value", () => {
    const [a, b] = ordersToSales([order])
    expect(a).toMatchObject({ sku: "item-1", title: "Nike Hoodie", quantity: 2, salePriceCents: 2000, buyerShippingCents: 500, soldAt: order.creationDate })
    // total value 45 + 15 + 30 = 90; fee 900¢ → a: 450, b: 150
    expect(a.feeCents).toBe(450)
    expect(b).toMatchObject({ sku: "item-2", title: "", salePriceCents: 1500, feeCents: 150, salesTaxCents: 125 })
    expect(a.salesTaxCents).toBe(0)
  })

  it("flags an order eBay hasn't put a fee on yet, and saves an estimate instead of $0 (row 368)", () => {
    const [a] = ordersToSales([{ ...order, totalMarketplaceFee: undefined }])
    expect(a).toMatchObject({ feeCents: 0, feeMissing: true })
    // $40 + $5 shipping at eBay's standard 13.6% + $0.40
    expect(lineFeeColumns(a)).toEqual({ fee_pct: 0.136, fee_fixed_cents: 40 })
    const [known] = ordersToSales([order])
    expect(known.feeMissing).toBeUndefined()
    expect(lineFeeColumns(known)).toEqual({ fee_pct: 0, fee_fixed_cents: 450 })
  })

  it("keeps lines listed outside FlipLedger, with their title and eBay item number", () => {
    const lines = ordersToSales([order])
    expect(lines).toHaveLength(3)
    expect(lines[2]).toMatchObject({ sku: null, title: "Levi's 501 Jeans", listingId: "1234567890", salePriceCents: 3000, feeCents: 300 })
  })

  it("carries the buyer, ship-by date and fulfillment status, but no address", () => {
    const shipBy = "2026-10-19T06:59:59.000Z"
    const [a, b] = ordersToSales([
      {
        ...order,
        buyer: { username: "sneakerfan22" },
        orderFulfillmentStatus: "NOT_STARTED",
        lineItems: [{ ...order.lineItems[0], lineItemFulfillmentInstructions: { shipByDate: shipBy } }, order.lineItems[1]],
      },
    ])
    expect(a).toMatchObject({ buyer: "sneakerfan22", shipBy, fulfillment: "NOT_STARTED" })
    expect(b).toMatchObject({ buyer: "sneakerfan22", shipBy: null })
    expect(ordersToSales([order])[0]).toMatchObject({ buyer: null, shipBy: null, fulfillment: null })
  })

  it("skips unpaid and cancelled orders", () => {
    expect(ordersToSales([{ ...order, orderPaymentStatus: "PENDING" }])).toEqual([])
    expect(ordersToSales([{ ...order, cancelStatus: { cancelState: "CANCELED" } }])).toEqual([])
  })
})

describe("eBay conditions per category", () => {
  const shoes = ["1000", "1500", "1750", "3000"] // e.g. Athletic Shoes
  const apparel = ["1000", "1500", "1750", "2990", "3000", "3010"]
  const electronics = ["1000", "1500", "2000", "2500", "3000", "7000"]

  it("picks the closest condition the category allows", () => {
    expect(defaultConditionId("new_with_tags", shoes)).toBe("1000")
    expect(defaultConditionId("new", shoes)).toBe("1500")
    expect(defaultConditionId("good", shoes)).toBe("3000") // shoes have no USED_GOOD (5000): the error seen
    expect(defaultConditionId("like_new", apparel)).toBe("2990")
    expect(defaultConditionId("fair", apparel)).toBe("3010")
    expect(defaultConditionId("good", electronics)).toBe("3000")
  })

  it("leaves it for the seller when nothing fits or no condition is set", () => {
    expect(defaultConditionId(null, shoes)).toBeNull()
    expect(defaultConditionId("fair", ["1000", "1500"])).toBeNull()
  })

  it("every ID maps to an Inventory API condition", () => {
    for (const id of [...shoes, ...apparel, ...electronics]) expect(EBAY_CONDITION_ENUM[id]).toBeTruthy()
  })
})

describe("eBay helpers", () => {
  it("trims titles to 80 characters", () => {
    expect(ebayTitle("  Nike   Air Max  ")).toBe("Nike Air Max")
    const long = ebayTitle("x".repeat(100))
    expect(long).toHaveLength(80)
    expect(long.endsWith("…")).toBe(true)
  })

  it("lists what setup is missing", () => {
    expect(setupGaps({})).toHaveLength(4)
    expect(setupGaps({ fulfillmentPolicyId: "1", paymentPolicyId: "2", returnPolicyId: "3", merchantLocationKey: "k" })).toEqual([])
  })

  it("answers the account-deletion challenge as sha256(code + token + endpoint)", () => {
    const expected = createHash("sha256").update("abc" + "tok" + "https://x.test/e").digest("hex")
    expect(challengeResponse("abc", "tok", "https://x.test/e")).toBe(expected)
  })
})

describe("crypto", () => {
  it("round-trips and uses a fresh IV each time", () => {
    const a = encrypt("refresh-token", "secret")
    expect(a).not.toBe(encrypt("refresh-token", "secret"))
    expect(decrypt(a, "secret")).toBe("refresh-token")
  })

  it("rejects the wrong key or tampering", () => {
    const a = encrypt("tok", "secret")
    expect(() => decrypt(a, "other")).toThrow()
    const parts = a.split(".")
    parts[3] = Buffer.from("evil").toString("base64url")
    expect(() => decrypt(parts.join("."), "secret")).toThrow()
  })
})

describe("fitWithin", () => {
  it("scales the long edge down to 1600 and never upscales", () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: 1600, height: 1200 })
    expect(fitWithin(3024, 4032)).toEqual({ width: 1200, height: 1600 })
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 })
  })
})

describe("starter business policies", () => {
  const base = { shipping: { free: false, costCents: 899, handlingDays: 2 as const }, returns: { accepted: true } }
  const ship = (b: Record<string, unknown>) =>
    (b.shippingOptions as { shippingServices: Record<string, unknown>[] }[])[0].shippingServices[0]

  it("charges the buyer a flat USPS Ground Advantage rate", () => {
    const { fulfillment } = policyBodies(base)
    expect(fulfillment.handlingTime).toEqual({ value: 2, unit: "DAY" })
    expect(ship(fulfillment)).toMatchObject({
      shippingCarrierCode: "USPS",
      shippingServiceCode: "USPSParcel",
      freeShipping: false,
      shippingCost: { value: "8.99", currency: "USD" },
    })
  })

  it("offers free shipping at $0", () => {
    const { fulfillment } = policyBodies({ ...base, shipping: { ...base.shipping, free: true } })
    expect(ship(fulfillment)).toMatchObject({ freeShipping: true, shippingCost: { value: "0.00" } })
  })

  it("builds 30-day buyer-paid returns or no returns", () => {
    expect(policyBodies(base).return).toMatchObject({
      returnsAccepted: true,
      returnPeriod: { value: 30, unit: "DAY" },
      returnShippingCostPayer: "BUYER",
    })
    const none = policyBodies({ ...base, returns: { accepted: false } }).return
    expect(none).toMatchObject({ returnsAccepted: false })
    expect(none).not.toHaveProperty("returnPeriod")
  })

  it("only creates the policies that aren't picked yet", () => {
    expect(missingPolicies({})).toEqual(["fulfillment", "payment", "return"])
    expect(missingPolicies({ fulfillmentPolicyId: "1", returnPolicyId: "3" })).toEqual(["payment"])
  })
})

describe("Promoted Listings", () => {
  it("keeps ad rates eBay accepts: 2.0 to 100.0, one decimal", () => {
    expect(normalizeAdRate(2)).toBe(2)
    expect(normalizeAdRate(2.25)).toBe(2.3)
    expect(normalizeAdRate(1.9)).toBeNull()
    expect(normalizeAdRate(100.04)).toBe(100)
    expect(normalizeAdRate(100.1)).toBeNull()
    expect(normalizeAdRate(Number.NaN)).toBeNull()
    expect(formatAdRate(2)).toBe("2.0")
    expect(formatAdRate(12.5)).toBe("12.5")
  })
  it("estimates the ad fee on what the buyer paid", () => {
    // 2% of (2 x $25 + $8 shipping) = $1.16
    expect(adFeeCents(2, { salePriceCents: 2500, quantity: 2, buyerShippingCents: 800 })).toBe(116)
    expect(adFeeCents(null, { salePriceCents: 2500, quantity: 1, buyerShippingCents: 0 })).toBe(0)
  })
  it("needs the marketing scope, which old connections don't have", () => {
    expect(canPromote(null)).toBe(false)
    expect(canPromote(["https://api.ebay.com/oauth/api_scope"])).toBe(false)
    expect(canPromote([EBAY_MARKETING_SCOPE])).toBe(true)
  })
})

describe("packed weight", () => {
  it("adds pounds and ounces, in ounces", () => {
    expect(packedWeightOz("2", "4")).toBe(36)
    expect(packedWeightOz("", "20.5")).toBe(20.5)
    expect(packedWeightOz("1,5", "")).toBe(24)
  })
  it("is blank when nothing (or zero) is typed, and NaN when it isn't a weight", () => {
    expect(packedWeightOz("", " ")).toBeNull()
    expect(packedWeightOz("0", "0")).toBeNull()
    for (const [lb, oz] of [["1.2.3", ""], ["two", ""], ["-1", "20"], ["1001", ""]]) expect(packedWeightOz(lb, oz)).toBeNaN()
  })
  it("is sent the way eBay's docs show it", () => {
    expect(toEbayPackage(20.5)).toEqual({ weight: { value: 20.5, unit: "OUNCE" } })
  })
  it("is needed when any shipping option is calculated, at home or abroad", () => {
    expect(policyNeedsWeight({ shippingOptions: [{ costType: "FLAT_RATE" }, { costType: "CALCULATED" }] })).toBe(true)
    expect(policyNeedsWeight({ shippingOptions: [{ costType: "FLAT_RATE" }] })).toBe(false)
    expect(policyNeedsWeight({})).toBe(false)
    // The starter policy FlipLedger makes is flat rate.
    expect(policyNeedsWeight(policyBodies({ shipping: { free: false, costCents: 899, handlingDays: 2 }, returns: { accepted: true } }).fulfillment)).toBe(false)
  })
})

describe("box size (row 334)", () => {
  it("reads three sides, longest first", () => {
    expect(packedDims("9", "12", "4")).toEqual({ lengthIn: 12, widthIn: 9, heightIn: 4 })
    expect(packedDims(" 10,5", "8", "2")).toEqual({ lengthIn: 10.5, widthIn: 8, heightIn: 2 })
    expect(packedDims("", " ", "")).toBeNull()
  })
  it("needs all three, each a real size", () => {
    for (const d of [["12", "9", ""], ["12", "x", "4"], ["0", "9", "4"], ["131", "9", "4"]]) expect(packedDims(d[0], d[1], d[2])).toBe("invalid")
  })
  it("goes to eBay with the weight, and reads back as text", () => {
    expect(toEbayPackage(20, { lengthIn: 12, widthIn: 9, heightIn: 4 })).toEqual({
      weight: { value: 20, unit: "OUNCE" },
      dimensions: { length: 12, width: 9, height: 4, unit: "INCH" },
    })
    expect(toEbayPackage(null, { lengthIn: 12, widthIn: 9, heightIn: 4 })).toEqual({ dimensions: { length: 12, width: 9, height: 4, unit: "INCH" } })
    expect(weightText(36)).toBe("2 lb 4 oz")
    expect(weightText(32)).toBe("2 lb")
    expect(weightText(12.5)).toBe("12.5 oz")
    expect(dimsText({ lengthIn: 12, widthIn: 9, heightIn: 4 })).toBe("12 × 9 × 4 in")
  })
})
