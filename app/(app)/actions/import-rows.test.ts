import { beforeEach, describe, expect, it, vi } from "vitest"

// Sellers with more rows than Supabase returns per request (1,000): importing must see them all.
vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: () => {} }))
type Row = Record<string, unknown>
const state = vi.hoisted(() => ({
  tables: { items: [], marketplace_listings: [], marketplace_sales: [] } as Record<string, Record<string, unknown>[]>,
  maxRows: 1000,
  failAfter: Infinity,
  reads: 0,
}))

/** Enough of Supabase for an import: filters, order and limit for real, never more than maxRows a read. */
const client = {
  from: (name: string) => {
    const tests: ((r: Row) => boolean)[] = []
    let limit = Infinity
    let order: string | null = null
    const q: Record<string, unknown> = {
      select: () => q,
      insert: async (rows: Row[]) => (state.tables[name].push(...rows), { error: null }),
      eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), q),
      in: (c: string, v: unknown[]) => (tests.push((r) => v.includes(r[c])), q),
      not: (c: string) => (tests.push((r) => r[c] !== null), q),
      gt: (c: string, v: string) => (tests.push((r) => String(r[c]) > v), q),
      gte: (c: string, v: string) => (tests.push((r) => String(r[c]) >= v), q),
      lte: (c: string, v: string) => (tests.push((r) => String(r[c]) <= v), q),
      order: (c: string) => ((order = c), q),
      limit: (n: number) => ((limit = n), q),
      then: (ok: (v: unknown) => unknown) => {
        if (++state.reads > state.failAfter) return ok({ data: null, error: new Error("read failed") })
        const hit = state.tables[name].filter((r) => tests.every((t) => t(r)))
        if (order) hit.sort((a, b) => (String(a[order!]) < String(b[order!]) ? -1 : 1))
        const sales = (id: unknown) => state.tables.marketplace_sales.filter((s) => s.item_id === id).map((s) => ({ item_id: s.item_id }))
        return ok({ data: hit.slice(0, Math.min(limit, state.maxRows)).map((r) => (name === "items" ? { ...r, sales: sales(r.id) } : { ...r })), error: null })
      },
    }
    return q
  },
}
vi.mock("@/lib/supabase/server", () => ({ requireMember: async () => ({ supabase: client, userId: "u1" }), requireUser: async () => ({}) }))
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => client }))
const { importListings, previewImport, previewSales } = await import("./import")

const N = 2500
const seq = Array.from({ length: N }, (_, i) => i)
// Ids in shuffled order, like real uuids, so a read that isn't in id order shows up.
const id = (i: number) => `${((i * 2654435761) % 4294967296).toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`
const m = (i: number) => `m${10_000_000 + i}`
const mercari = (n: string) => `https://www.mercari.com/us/item/${n}/`
const candidate = (n: string, title: string) => ({
  marketplace: "mercari" as const, externalId: n, url: mercari(n), title, description: "",
  priceCents: 1000, brand: "", size: "", condition: null, photoUrl: null,
})
const item = (i: number, o: Row = {}) => ({ id: id(i), title: `Thing ${i}`, status: "inventory", ...o })
const listing = (i: number) => ({ id: id(i + N), item_id: id(i), marketplace: "mercari", external_url: mercari(m(i)), external_id: null, status: "active" })

beforeEach(() => {
  state.tables = { items: [], marketplace_listings: [], marketplace_sales: [] }
  state.maxRows = 1000
  state.failAfter = Infinity
  state.reads = 0
})

describe("a seller with more than 1,000 items and listings", () => {
  const all = seq.filter((i) => i % 50 === 0 || i === N - 1)

  it.each([1000, 300])("recognises every listing already tracked (%i rows a read)", async (maxRows) => {
    state.maxRows = maxRows
    state.tables.items = seq.map((i) => item(i))
    state.tables.marketplace_listings = seq.map(listing)
    const res = await importListings(all.map((i) => candidate(m(i), `Thing ${i}`)))
    expect(res).toMatchObject({ ok: true, data: { created: 0, linked: 0, skipped: all.length } })
    expect(state.tables.items).toHaveLength(N)
  })

  it("links to every item with the same title instead of making a second one", async () => {
    state.tables.items = seq.map((i) => item(i))
    const res = await previewImport(all.map((i) => candidate(`m9${i}`, `Thing ${i}`)))
    expect(res).toMatchObject({ ok: true, data: { create: 0, link: all.length, skip: 0 } })
  })

  it("imports nothing when a later page can't be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    state.tables.items = seq.map((i) => item(i))
    state.tables.marketplace_listings = seq.map(listing)
    state.failAfter = 3
    expect(await importListings([candidate("m99", "New")])).toMatchObject({ ok: false })
    expect(state.tables.items).toHaveLength(N)
  })
})

describe("recording missed sales for a seller with more than 1,000 rows", () => {
  it("skips a sale of every listing already tracked", async () => {
    state.tables.marketplace_listings = seq.map(listing)
    const picked = seq.filter((i) => i % 50 === 0 || i === N - 1)
    const sales = picked.map((i) => ({ marketplace: "mercari" as const, externalId: m(i), url: mercari(m(i)), title: "T", priceCents: 1000, soldAt: null, photoUrl: null }))
    expect(await previewSales(sales)).toMatchObject({ ok: true, data: { create: 0, skip: picked.length } })
  })

  const hex = (i: number) => i.toString(16).padStart(24, "0")
  const soldAt = "2026-11-20T10:00:00.000Z"
  const posh = (priceCents: number) => [{
    marketplace: "poshmark" as const, externalId: hex(7), url: `https://poshmark.com/listing/T-${hex(7)}`, title: "T", priceCents, soldAt, photoUrl: null,
  }]

  it("finds the matching sale logged by hand, however many there are", async () => {
    state.tables.items = seq.map((i) => item(i, { status: "sold", sale_price_cents: 10_000 + i, sold_at: soldAt }))
    expect(await previewSales(posh(10_000 + N - 1))).toMatchObject({ ok: true, data: { create: 0, likelyLogged: 1 } })
  })

  it("doesn't take a synced sale for one logged by hand", async () => {
    state.tables.items = seq.map((i) => item(i, { status: "sold", sale_price_cents: 10_000 + i, sold_at: soldAt }))
    // Saved in another order than the items, so a cut-off read misses item 0's sale.
    state.tables.marketplace_sales = [...seq].reverse().map((i) => ({ marketplace: "ebay", external_line_id: `x${i}`, item_id: id(i) }))
    for (const i of [0, N - 1]) expect(await previewSales(posh(10_000 + i))).toMatchObject({ ok: true, data: { create: 1, likelyLogged: 0 } })
  })
})
