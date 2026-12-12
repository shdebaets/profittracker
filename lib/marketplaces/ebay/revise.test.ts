import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { friendlyError } from "@/lib/errors"
import type { Listing } from "@/lib/types"

vi.mock("./oauth", () => ({ requireUserToken: async () => ({ token: "t" }) }))
const { LISTING_ENDED } = await import("./listing-status")
const { reviseEbayListing } = await import("./revise")

const made = { item_id: "sku1", user_id: "u", offer_id: "o1", external_id: "e1" } as Listing
const imported = { item_id: "sku1", user_id: "u", offer_id: null, external_id: "e1" } as Listing
const fetchMock = vi.fn()
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const message = (l: Listing) => reviseEbayListing(l, { priceCents: 4600 }).then(() => "ok", friendlyError)
const refusal = { responses: [{ statusCode: 400, errors: [{ errorId: 25002, message: "Any User error. The auction has bids." }] }] }

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock.mockReset())
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => vi.unstubAllGlobals())

describe("changing the price of an eBay listing", () => {
  it("sends only the offer and its price", async () => {
    fetchMock.mockResolvedValueOnce(json({ responses: [{ statusCode: 200 }] }))
    expect(await message(made)).toBe("ok")
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ requests: [{ sku: "sku1", offers: [{ offerId: "o1", price: { value: "46.00", currency: "USD" } }] }] })
  })

  it.each([
    ["unpublished", json({ status: "UNPUBLISHED" })],
    ["ended", json({ status: "PUBLISHED", listing: { listingStatus: "ENDED" } })],
  ])("says the listing has ended when the offer is %s", async (_, offer) => {
    fetchMock.mockResolvedValueOnce(json({}, 400)).mockResolvedValueOnce(offer)
    expect(await message(made)).toBe(LISTING_ENDED)
  })

  it.each([["Ended", LISTING_ENDED], ["Active", "eBay"]])("asks by item number when eBay can't find the offer (%s)", async (state, expected) => {
    fetchMock
      .mockResolvedValueOnce(json({}, 400))
      .mockResolvedValueOnce(json({ errors: [{ errorId: 25713, message: "This Offer is not available" }] }, 404))
      .mockResolvedValueOnce(new Response(`<R><Ack>Success</Ack><Item><ItemID>e1</ItemID><SellingStatus><ListingStatus>${state}</ListingStatus></SellingStatus></Item></R>`))
    const got = await message(made)
    expect(got).toContain(expected)
    if (state === "Active") expect(got).not.toBe(LISTING_ENDED)
  })

  it.each([200, 400])("keeps eBay's own reason when the listing is still live (HTTP %i)", async (status) => {
    fetchMock.mockResolvedValueOnce(json(refusal, status)).mockResolvedValueOnce(json({ status: "PUBLISHED", listing: { listingStatus: "ACTIVE" } }))
    expect(await message(made)).toContain("Any User error.")
  })

  it("doesn't blame the listing when eBay is down or the connection expired", async () => {
    fetchMock.mockResolvedValueOnce(json({}, 500))
    expect(await message(made)).toContain("having trouble")
    fetchMock.mockResolvedValueOnce(json({}, 401))
    expect(await message(made)).toContain("Reconnect eBay")
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("recognises an ended listing imported from eBay", async () => {
    fetchMock.mockResolvedValueOnce(new Response("<R><Ack>Failure</Ack><Errors><ErrorCode>291</ErrorCode><SeverityCode>Error</SeverityCode><LongMessage>You are not allowed to revise ended listings.</LongMessage></Errors></R>"))
    expect(await message(imported)).toBe(LISTING_ENDED)
  })
})
