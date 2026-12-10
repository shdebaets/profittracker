import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
vi.mock("./oauth", () => ({ requireUserToken: async () => ({ token: "tok", account: {} }) }))

const { ebayAdapter } = await import("./adapter")
const { reviseEbayListing } = await import("./revise")
const { fetchActiveListings } = await import("./trading")

type Call = { url: string; call: string | null; body: string }
let calls: Call[] = []
let answer: (c: Call) => string = () => "<R><Ack>Success</Ack></R>"

beforeEach(() => {
  calls = []
  vi.stubGlobal("fetch", async (url: string, init: { headers: Record<string, string>; body: string }) => {
    const c = { url, call: init.headers["X-EBAY-API-CALL-NAME"] ?? null, body: String(init.body ?? "") }
    calls.push(c)
    return new Response(answer(c), { status: 200 })
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  answer = () => "<R><Ack>Success</Ack></R>"
})

const listing = (o: Partial<{ offer_id: string | null; external_id: string | null }> = {}) =>
  ({
    id: "l1", user_id: "u1", item_id: "0b0e5a8e-7d4c-4f43-9a3e-1f5a2c3b4d5e", marketplace: "ebay", status: "active",
    external_id: "306123456789", offer_id: null, external_url: "https://www.ebay.com/itm/306123456789",
    price_cents: 1000, last_error: null, listed_at: null, delisted_at: null, ad_rate: null,
    sync_status: "synced", sync_error: null, pending_changes: null, ...o,
  }) as Parameters<typeof ebayAdapter.end>[0]

describe("imported eBay listings (row 269)", () => {
  it("ends a listing made on ebay.com with the Trading API, by item number", async () => {
    await ebayAdapter.end(listing())
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toMatch(/\/ws\/api\.dll$/)
    expect(calls[0].call).toBe("EndItem")
    expect(calls[0].body).toContain("<ItemID>306123456789</ItemID>")
  })

  it("treats an already-ended listing as done", async () => {
    answer = () => "<R><Ack>Failure</Ack><Errors><ErrorCode>1047</ErrorCode><LongMessage>The auction has already been closed.</LongMessage><SeverityCode>Error</SeverityCode></Errors></R>"
    await expect(ebayAdapter.end(listing())).resolves.toBeUndefined()
  })

  it("reports any other refusal, so the listing isn't marked delisted", async () => {
    answer = () => "<R><Ack>Failure</Ack><Errors><ErrorCode>17</ErrorCode><LongMessage>This item cannot be accessed.</LongMessage><SeverityCode>Error</SeverityCode></Errors></R>"
    await expect(ebayAdapter.end(listing())).rejects.toThrow("This item cannot be accessed.")
  })

  it("still ends FlipLedger's own listings through their offer", async () => {
    answer = () => "{}"
    await ebayAdapter.end(listing({ offer_id: "offer-9" }))
    expect(calls[0].url).toContain("/sell/inventory/v1/offer/offer-9/withdraw")
  })

  it("sets quantity with ReviseFixedPriceItem", async () => {
    await ebayAdapter.setQuantity(listing(), 2)
    expect(calls[0].call).toBe("ReviseFixedPriceItem")
    expect(calls[0].body).toContain("<Quantity>2</Quantity>")
  })

  it("revises title and price, escaping XML, and leaves eBay's photos alone", async () => {
    await reviseEbayListing(listing(), { title: "Tom & Jerry <VHS>", priceCents: 1999, photoPaths: ["u1/p.jpg"] })
    expect(calls).toHaveLength(1)
    expect(calls[0].body).toContain("<Title>Tom &amp; Jerry &lt;VHS&gt;</Title>")
    expect(calls[0].body).toContain('<StartPrice currencyID="USD">19.99</StartPrice>')
    expect(calls[0].body).not.toContain("PictureURL")
  })

  it("makes no call when only photos changed", async () => {
    await reviseEbayListing(listing(), { photoPaths: ["u1/p.jpg"] })
    expect(calls).toHaveLength(0)
  })

  it("reads every page of live listings", async () => {
    answer = (c) => {
      const p = Number(c.body.match(/<PageNumber>(\d+)</)?.[1])
      return `<GetMyeBaySellingResponse><Ack>Success</Ack><ActiveList><ItemArray><Item><ItemID>30600000000${p}</ItemID><Title>Item ${p}</Title></Item></ItemArray><PaginationResult><TotalNumberOfPages>2</TotalNumberOfPages></PaginationResult></ActiveList></GetMyeBaySellingResponse>`
    }
    const r = await fetchActiveListings("tok")
    expect(calls.map((c) => c.call)).toEqual(["GetMyeBaySelling", "GetMyeBaySelling"])
    expect(r.listings.map((l) => l.externalId)).toEqual(["306000000001", "306000000002"])
    expect(r.complete).toBe(true)
  })
})
