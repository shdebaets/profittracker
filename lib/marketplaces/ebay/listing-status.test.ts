import type { SupabaseClient } from "@supabase/supabase-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("./oauth", () => ({ getUserToken: async () => ({ token: "tok", account: {} }) }))
const { checkEbayListingStatus, DAILY_CALL_LIMIT, MAX_LOOKUPS } = await import("./listing-status")

type Row = {
  id: string; user_id: string; marketplace: string; status: string; external_id: string | null; offer_id: string | null
  checked_at: string | null; delisted_at: string | null; [k: string]: unknown
}
const N = (n: number) => String(306000000000 + n)
const row = (n: number, o: Partial<Row> = {}): Row => ({
  id: `l${n}`, user_id: "u1", marketplace: "ebay", status: "active", external_id: N(n), offer_id: null,
  checked_at: null, delisted_at: null, ...o,
})

/** Enough of Supabase for this check, applying the filters for real, so a missing one fails a test. */
function db(rows: Row[], callsToday = 0) {
  const state = { calls: callsToday }
  const client = {
    rpc: async (_fn: string, a: { p_n: number }) => ({ data: (state.calls += a.p_n), error: null }),
    from: () => {
      const tests: ((r: Row) => boolean)[] = []
      let patch: Partial<Row> | null = null
      let limit = Infinity
      const q: Record<string, unknown> = {
        select: () => q,
        update: (p: Partial<Row>) => ((patch = p), q),
        eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), q),
        in: (c: string, v: unknown[]) => (tests.push((r) => v.includes(r[c])), q),
        not: (c: string) => (tests.push((r) => r[c] !== null), q),
        or: (s: string) => (tests.push((r) => !r.checked_at || r.checked_at < s.split("checked_at.lt.")[1]), q),
        order: () => q,
        limit: (n: number) => ((limit = n), q),
        then: (ok: (v: unknown) => unknown) => {
          const hit = rows.filter((r) => tests.every((t) => t(r))).slice(0, limit)
          const data = hit.map((r) => ({ ...r }))
          if (patch) for (const r of hit) Object.assign(r, patch)
          return ok({ data, error: null })
        },
      }
      return q
    },
  }
  return { client: client as unknown as SupabaseClient, state }
}

// A pretend eBay: the seller's live list, each item's own status, and offers.
let live: string[][] = [[]]
let items: Record<string, string> = {}
let offers: Record<string, unknown> = {}
let fail: Record<string, () => Response> = {}
let seen: string[] = []
let onCall: (name: string) => void = () => {}
const xml = (s: string) => new Response(s)
const failure = (code: number) => xml(`<R><Ack>Failure</Ack><Errors><ErrorCode>${code}</ErrorCode><SeverityCode>Error</SeverityCode><LongMessage>No.</LongMessage></Errors></R>`)

beforeEach(() => {
  live = [[]]; items = {}; offers = {}; fail = {}; seen = []; onCall = () => {}
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "log").mockImplementation(() => {})
  vi.stubGlobal("fetch", async (url: string, init: { headers: Record<string, string>; body?: string; method?: string }) => {
    const name = init.headers["X-EBAY-API-CALL-NAME"] ?? `${init.method} offer`
    seen.push(name)
    onCall(name)
    if (fail[name]) return fail[name]()
    if (name === "GetMyeBaySelling") {
      const page = Number(init.body!.match(/<PageNumber>(\d+)</)![1])
      return xml(`<GetMyeBaySellingResponse><Ack>Success</Ack><ActiveList><ItemArray>${(live[page - 1] ?? []).map((id) => `<Item><ItemID>${id}</ItemID><Title>T</Title></Item>`).join("")}</ItemArray><PaginationResult><TotalNumberOfPages>${live.length}</TotalNumberOfPages></PaginationResult></ActiveList></GetMyeBaySellingResponse>`)
    }
    if (name === "GetItem") {
      const id = init.body!.match(/<ItemID>(\d+)</)![1]
      return items[id] ? xml(`<GetItemResponse><Ack>Success</Ack><Item><ItemID>${id}</ItemID><SellingStatus><ListingStatus>${items[id]}</ListingStatus></SellingStatus></Item></GetItemResponse>`) : failure(17)
    }
    const offer = offers[url.split("/offer/")[1]]
    return offer ? new Response(JSON.stringify(offer)) : new Response(JSON.stringify({ errors: [{ errorId: 25713, message: "This Offer is not available" }] }), { status: 404 })
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const check = (rows: Row[], callsToday = 0) => checkEbayListingStatus(db(rows, callsToday).client, "u1", { staleMs: 3_600_000 })

describe("eBay listings that ended without a sale", () => {
  it("leaves live listings alone with one call for all of them", async () => {
    live = [[N(1), N(2)]]
    const rows = [row(1), row(2, { offer_id: "o2" })]
    expect(await check(rows)).toEqual({ checked: 2, ended: 0, live: 2, unknown: 0 })
    expect(rows.map((r) => r.status)).toEqual(["active", "active"])
    expect(seen).toEqual(["GetMyeBaySelling"])
  })

  it.each(["Ended", "Completed"])("marks an imported listing ended when eBay says %s", async (s) => {
    items = { [N(1)]: s }
    const rows = [row(1, { sync_status: "failed", pending_changes: { priceCents: 1 } })]
    expect((await check(rows)).ended).toBe(1)
    expect(rows[0]).toMatchObject({ status: "delisted", delisted_at: expect.any(String), sync_status: "synced", pending_changes: null })
  })

  it.each([
    ["unpublished", { status: "UNPUBLISHED" }],
    ["ended by the seller", { status: "PUBLISHED", listing: { listingStatus: "ENDED" } }],
    ["ended by eBay", { status: "PUBLISHED", listing: { listingStatus: "EBAY_ENDED" } }],
  ])("marks FlipLedger's own listing ended when its offer is %s", async (_, offer) => {
    offers = { o1: offer }
    const rows = [row(1, { offer_id: "o1" })]
    expect((await check(rows)).ended).toBe(1)
    expect(rows[0].status).toBe("delisted")
    expect(seen).toEqual(["GetMyeBaySelling", "GET offer"])
  })

  it("missing from the live list isn't proof: out of stock, still active or unclear stays as it is", async () => {
    offers = { o1: { status: "PUBLISHED", listing: { listingStatus: "OUT_OF_STOCK" } }, o3: { status: "PUBLISHED", listing: { listingStatus: "INACTIVE" } } }
    items = { [N(2)]: "Active", [N(4)]: "CustomCode" }
    const rows = [row(1, { offer_id: "o1" }), row(2), row(3, { offer_id: "o3" }), row(4)]
    expect(await check(rows)).toEqual({ checked: 4, ended: 0, live: 2, unknown: 2 })
    expect(rows.every((r) => r.status === "active")).toBe(true)
  })

  it("an offer eBay can't find is looked up by item number, and only that answer counts", async () => {
    items = { [N(1)]: "Ended", [N(2)]: "Active" }
    const rows = [row(1, { offer_id: "gone" }), row(2, { offer_id: "gone" }), row(3, { offer_id: "gone" })]
    expect(await check(rows)).toMatchObject({ ended: 1, live: 1, unknown: 1 })
    expect(rows.map((r) => r.status)).toEqual(["delisted", "active", "active"])
  })

  it.each([
    ["is refused", () => failure(931)],
    ["is an eBay error page", () => new Response("<html>oops</html>", { status: 503 })],
    ["drops", () => { throw new TypeError("fetch failed") }],
  ])("changes nothing when the live list %s", async (_, res) => {
    fail = { GetMyeBaySelling: res }
    items = { [N(1)]: "Ended" }
    const rows = [row(1)]
    await expect(check(rows)).rejects.toThrow()
    expect(rows[0].status).toBe("active")
    expect(seen).toEqual(["GetMyeBaySelling"])
  })

  it("changes nothing when a later page fails", async () => {
    live = [[N(1)], [N(2)]]
    items = { [N(2)]: "Ended" }
    let page = 0
    onCall = (n) => { if (n === "GetMyeBaySelling" && ++page === 2) fail = { GetMyeBaySelling: () => failure(931) } }
    const rows = [row(1), row(2)]
    await expect(check(rows)).rejects.toThrow()
    expect(rows.map((r) => r.status)).toEqual(["active", "active"])
  })

  it.each([
    ["GetItem", () => new Response("down", { status: 500 }), {}],
    ["GET offer", () => new Response("{}", { status: 429 }), { offer_id: "o1" }],
    ["GET offer", () => new Response("{}", { status: 401 }), { offer_id: "o1" }],
  ])("leaves the row and stops asking when %s fails on eBay's side", async (name, res, o) => {
    fail = { [name]: res }
    const rows = [row(1, o), row(2, o)]
    expect(await check(rows)).toEqual({ checked: 2, ended: 0, live: 0, unknown: 2 })
    expect(rows.every((r) => r.status === "active")).toBe(true)
    expect(seen).toEqual(["GetMyeBaySelling", name])
  })

  it("touches only this seller's live eBay rows that are due", async () => {
    const all = [1, 2, 3, 4, 5, 6]
    items = Object.fromEntries(all.map((n) => [N(n), "Ended"]))
    const rows = [
      row(1, { status: "sold" }), row(2, { user_id: "u2" }), row(3, { marketplace: "poshmark" }),
      row(4, { checked_at: new Date().toISOString() }), row(5, { status: "delisted" }), row(6, { status: "error", last_error: "x" }),
    ]
    expect((await check(rows)).checked).toBe(1)
    expect(rows.map((r) => r.status)).toEqual(["sold", "active", "active", "active", "delisted", "delisted"])
    expect(rows[5].last_error).toBeNull()
  })

  it.each([["relisted", { external_id: N(9) }], ["sold", { status: "sold" }]])("leaves a row that was %s while eBay was being asked", async (_, change) => {
    items = { [N(1)]: "Ended" }
    const rows = [row(1)]
    onCall = (n) => { if (n === "GetItem") Object.assign(rows[0], change) }
    expect((await check(rows)).ended).toBe(0)
    expect(rows[0]).toMatchObject({ status: "active", ...change })
  })

  it("looks up a limited number per run and starts with the rest next time", async () => {
    const ns = Array.from({ length: MAX_LOOKUPS + 2 }, (_, i) => i + 1)
    items = Object.fromEntries(ns.map((n) => [N(n), "Ended"]))
    const rows = ns.map((n) => row(n))
    expect(await check(rows)).toMatchObject({ ended: MAX_LOOKUPS, unknown: 2 })
    expect(rows.slice(-2).map((r) => [r.status, r.checked_at])).toEqual([["active", null], ["active", null]])
    expect(await check(rows)).toMatchObject({ checked: 2, ended: 2 })
  })

  it("stops reading the live list once every listing is found", async () => {
    live = [[N(1)], [N(5)], [N(6)]]
    await check([row(1)])
    expect(seen).toEqual(["GetMyeBaySelling"])
  })

  it("makes no eBay call when nothing is due or today's share is used up", async () => {
    await check([row(1, { checked_at: new Date().toISOString() })])
    items = { [N(1)]: "Ended" }
    const rows = [row(1)]
    expect(await check(rows, DAILY_CALL_LIMIT)).toMatchObject({ ended: 0, unknown: 1 })
    expect(rows[0].status).toBe("active")
    expect(seen).toEqual([])
  })

  it("never asks eBay to change anything", async () => {
    items = { [N(1)]: "Ended" }
    offers = { o2: { status: "UNPUBLISHED" } }
    await check([row(1), row(2, { offer_id: "o2" })])
    expect(new Set(seen)).toEqual(new Set(["GetMyeBaySelling", "GetItem", "GET offer"]))
  })
})
