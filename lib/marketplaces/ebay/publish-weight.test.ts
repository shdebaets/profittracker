import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const settings = { fulfillmentPolicyId: "f1", paymentPolicyId: "p1", returnPolicyId: "r1", merchantLocationKey: "k" }
vi.mock("./oauth", () => ({ requireUserToken: async () => ({ token: "t", account: { settings } }) }))
const { publishToEbay, shippingNeedsWeight } = await import("./adapter")

const fetchMock = vi.fn()
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const input = {
  item: { id: "sku1", title: "Levi's 501", description: null, condition: "good" as const, brand: null, size: null },
  quantity: 1, priceCents: 4500, categoryId: "11483", aspects: {}, imageUrls: ["https://x.test/p.jpg"],
}

beforeEach(() => vi.stubGlobal("fetch", fetchMock))
afterEach(() => {
  fetchMock.mockReset()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("publishing with a packed weight", () => {
  const sentItem = async (weightOz?: number) => {
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(json({ offerId: "o1" }))
      .mockResolvedValueOnce(json({ listingId: "110" }))
    await publishToEbay("u", { ...input, weightOz })
    return JSON.parse(fetchMock.mock.calls[0][1].body)
  }
  it("sends the weight on the inventory item", async () => {
    expect((await sentItem(36)).packageWeightAndSize).toEqual({ weight: { value: 36, unit: "OUNCE" } })
  })
  it("sends nothing when it was left blank", async () => {
    expect(await sentItem()).not.toHaveProperty("packageWeightAndSize")
  })
})

describe("shippingNeedsWeight", () => {
  it("reads the seller's chosen shipping policy", async () => {
    fetchMock.mockResolvedValueOnce(json({ shippingOptions: [{ optionType: "DOMESTIC", costType: "CALCULATED" }] }))
    expect(await shippingNeedsWeight("u")).toBe(true)
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/sell\/account\/v1\/fulfillment_policy\/f1$/)
  })
  it("leaves the weight optional when eBay can't be read, so the form still loads", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    fetchMock.mockResolvedValueOnce(json({ errors: [{ errorId: 1, message: "down" }] }, 500))
    expect(await shippingNeedsWeight("u")).toBe(false)
  })
})
