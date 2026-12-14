import { beforeEach, describe, expect, it, vi } from "vitest"

// An in-memory stand-in for items and marketplace_listings, and a mocked eBay.
type Row = Record<string, unknown>
const db: Record<string, Row[]> = {}
const ebay = { listings: [] as Row[], offerId: null as string | null, fail: null as Error | null }
let refuseInsert = false

vi.mock("next/cache", () => ({ revalidatePath: () => {} }))
vi.mock("@/lib/marketplaces/ebay/oauth", () => ({ requireUserToken: async () => ({ token: "t" }) }))
vi.mock("@/lib/marketplaces/ebay/adapter", () => ({ offerIdForListing: async () => ebay.offerId }))
vi.mock("@/lib/marketplaces/ebay/trading", () => {
  const read = async () => {
    if (ebay.fail) throw ebay.fail
    return ebay.listings
  }
  return {
    fetchActiveListings: async () => ({ listings: await read(), complete: true }),
    fetchActivePage: async () => ({ listings: await read(), totalPages: 1 }),
  }
})

function from(table: string) {
  const filters: ((r: Row) => boolean)[] = []
  let patch: Row | null = null, insert: Row | null = null, remove = false
  const run = () => {
    const all = (db[table] ??= [])
    if (insert) {
      const taken = all.some((r) => r.item_id === insert!.item_id && r.marketplace === insert!.marketplace)
      if (taken || refuseInsert) {
        refuseInsert = false
        return { data: null, error: { code: "23505" } }
      }
      const row = { id: `new-${all.length}`, ...insert }
      all.push(row)
      return { data: [row], error: null }
    }
    const hit = all.filter((r) => filters.every((f) => f(r)))
    if (patch) for (const r of hit) Object.assign(r, patch)
    if (remove) db[table] = all.filter((r) => !hit.includes(r))
    const data = hit.map((r) => (table === "marketplace_listings" ? { ...r, item: db.items.find((i) => i.id === r.item_id) ?? null } : { ...r }))
    return { data, error: null }
  }
  const q = {
    select: () => q,
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), q),
    update: (p: Row) => ((patch = p), q),
    insert: (p: Row) => {
      insert = { ...p }
      delete insert.item
      return q
    },
    delete: () => ((remove = true), q),
    maybeSingle: async () => ({ data: run().data?.[0] ?? null, error: null }),
    then: (resolve: (v: unknown) => void) => resolve(run()),
  }
  return q
}
vi.mock("@/lib/supabase/server", () => ({ requireMember: async () => ({ supabase: { from }, userId: "u" }) }))

const { ebayListingsToLink, linkEbayListing } = await import("./link-ebay")
const { EbayError } = await import("@/lib/marketplaces/ebay/client")

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const A = uuid(1), B = uuid(2), SOLD = uuid(3)
const N1 = "256000000001", N2 = "256000000002"
const live = (externalId: string, title: string, over: Row = {}): Row =>
  ({ externalId, title, url: `https://www.ebay.com/itm/${externalId}`, priceCents: 9500, quantity: 1, photoUrl: null, sku: null, ...over })
const rowOf = (item: string) => db.marketplace_listings.find((l) => l.item_id === item && l.marketplace === "ebay")
const itemOf = (id: string) => db.items.find((i) => i.id === id)!

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
  refuseInsert = false
  Object.assign(ebay, { offerId: null, fail: null, listings: [live(N1, "Nike Dunk Low Panda Size 10"), live(N2, "Coach Tote")] })
  db.items = [
    { id: A, title: "Nike Dunk Low Panda", status: "inventory", list_price_cents: null },
    { id: B, title: "Coach Tote", status: "inventory", list_price_cents: 9000 },
    { id: SOLD, title: "Old", status: "sold", list_price_cents: null },
  ]
  db.marketplace_listings = [{ id: "b-ebay", item_id: B, marketplace: "ebay", status: "active", external_id: N2, offer_id: null, ad_rate: 5 }]
})

describe("ebayListingsToLink", () => {
  it("lists live eBay listings, the look-alike first, and names the item one is already on", async () => {
    const res = await ebayListingsToLink(A)
    expect(res).toMatchObject({ ok: true, data: { live: 2, more: false, choices: [{ externalId: N1, likely: true, onItem: null }, { externalId: N2, likely: false, onItem: "Coach Tote" }] } })
  })

  it("leaves out listings FlipLedger made for another item", async () => {
    ebay.listings = [live(N1, "Nike", { sku: B })]
    expect(await ebayListingsToLink(A)).toMatchObject({ ok: true, data: { live: 1, choices: [] } })
  })

  it("says what to do when eBay is down", async () => {
    ebay.fail = new EbayError("busy", 503)
    expect(await ebayListingsToLink(A)).toMatchObject({ ok: false, error: expect.stringContaining("Try again in a few minutes") })
  })
})

describe("linkEbayListing", () => {
  it("links like an imported listing and fills in a blank list price", async () => {
    expect(await linkEbayListing(A, { listing: `https://www.ebay.com/itm/${N1}?x=1` })).toEqual({ ok: true, data: { linked: true, movedFrom: null } })
    expect(rowOf(A)).toMatchObject({ status: "active", external_id: N1, offer_id: null, price_cents: 9500, sync_status: "synced" })
    expect(itemOf(A).list_price_cents).toBe(9500)
  })

  it("asks before moving it off another item, then moves it", async () => {
    expect(await linkEbayListing(A, { listing: N2 })).toEqual({ ok: true, data: { linked: false, movesFrom: "Coach Tote" } })
    expect(rowOf(B)).toBeTruthy()
    expect(rowOf(A)).toBeUndefined()

    expect(await linkEbayListing(A, { listing: N2, move: true })).toEqual({ ok: true, data: { linked: true, movedFrom: "Coach Tote" } })
    expect(rowOf(B)).toBeUndefined()
    expect(rowOf(A)).toMatchObject({ external_id: N2, ad_rate: 5 })
    // The item it came from keeps its own price.
    expect(itemOf(B).list_price_cents).toBe(9000)
  })

  it("puts the other item's listing back when the move can't be saved", async () => {
    refuseInsert = true
    expect(await linkEbayListing(A, { listing: N2, move: true })).toMatchObject({ ok: false, error: expect.stringContaining("just changed") })
    expect(rowOf(B)).toMatchObject({ external_id: N2 })
    expect(rowOf(A)).toBeUndefined()
  })

  it("reuses the item's ended eBay listing row", async () => {
    db.marketplace_listings.push({ id: "a-ebay", item_id: A, marketplace: "ebay", status: "ended", external_id: "1", offer_id: "old", delisted_at: "x" })
    expect(await linkEbayListing(A, { listing: N1 })).toMatchObject({ ok: true })
    expect(rowOf(A)).toMatchObject({ id: "a-ebay", status: "active", external_id: N1, offer_id: null, delisted_at: null })
  })

  it("keeps the offer of a listing FlipLedger made for this item", async () => {
    ebay.listings = [live(N1, "Nike", { sku: A })]
    ebay.offerId = "77"
    expect(await linkEbayListing(A, { listing: N1 })).toMatchObject({ ok: true })
    expect(rowOf(A)).toMatchObject({ offer_id: "77" })
  })

  it.each([
    ["text with no item number", A, "my shoes", "doesn't look like an eBay listing"],
    ["a short link", A, "https://ebay.us/m/AbC", "short eBay link"],
    ["a listing that isn't live on their account", A, "256999999999", "isn't live on the eBay account"],
    ["an item that already has a live eBay listing", B, N1, "already has an eBay listing"],
    ["a sold item", SOLD, N1, "Only unsold items"],
    ["an item that isn't theirs", uuid(9), N1, "isn't in your inventory"],
  ])("refuses %s and saves nothing", async (_, item, listing, error) => {
    const before = JSON.stringify(db)
    expect(await linkEbayListing(item, { listing, move: true })).toMatchObject({ ok: false, error: expect.stringContaining(error) })
    expect(JSON.stringify(db)).toBe(before)
  })

  it("refuses a listing FlipLedger made for another item, even with move", async () => {
    ebay.listings = [live(N1, "Nike", { sku: B })]
    expect(await linkEbayListing(A, { listing: N1, move: true })).toMatchObject({ ok: false, error: expect.stringContaining("already belongs to") })
    expect(rowOf(A)).toBeUndefined()
  })
})
