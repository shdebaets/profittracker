import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: () => {} }))
type Row = Record<string, unknown>
const tables = vi.hoisted(() => ({ items: [] as Record<string, unknown>[], marketplace_listings: [] as Record<string, unknown>[] }))
const hooks = vi.hoisted(() => ({ beforeUpdate: () => {} }))

/** Enough of Supabase for an import, applying the filters for real. */
const client = {
  from: (name: keyof typeof tables) => {
    const tests: ((r: Row) => boolean)[] = []
    let patch: Row | null = null
    const q: Record<string, unknown> = {
      select: () => q,
      update: (p: Row) => ((patch = p), q),
      insert: async (rows: Row[]) => (tables[name].push(...rows), { error: null }),
      eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), q),
      is: (c: string, v: unknown) => (tests.push((r) => r[c] === v), q),
      in: (c: string, v: unknown[]) => (tests.push((r) => v.includes(r[c])), q),
      // allRows reads in id order, page by page.
      gt: (c: string, v: string) => (tests.push((r) => String(r[c]) > v), q),
      order: () => q,
      limit: () => q,
      then: (ok: (v: unknown) => unknown) => {
        if (patch) hooks.beforeUpdate()
        const hit = tables[name].filter((r) => tests.every((t) => t(r)))
        if (patch) for (const r of hit) Object.assign(r, patch)
        return ok({ data: hit.map((r) => ({ ...r })), error: null })
      },
    }
    return q
  },
}
vi.mock("@/lib/supabase/server", () => ({ requireMember: async () => ({ supabase: client, userId: "u1" }), requireUser: async () => ({}) }))
const { importListings } = await import("./import")

const HAT = "11111111-1111-4111-8111-111111111111"
const relist = {
  marketplace: "ebay" as const, externalId: "306000000002", url: "https://www.ebay.com/itm/306000000002", title: "Red hat", description: "",
  priceCents: 2500, brand: "", size: "", condition: null, photoUrl: null, relistOf: HAT,
}

describe("importing a relisted eBay item", () => {
  beforeEach(() => {
    hooks.beforeUpdate = () => {}
    tables.items = [{ id: HAT, title: "Red hat", status: "inventory", cost_cents: 700, quantity: 3 }]
    tables.marketplace_listings = [{
      id: "l1", item_id: HAT, marketplace: "ebay", status: "delisted", external_id: "306000000001", offer_id: "o1",
      external_url: "https://www.ebay.com/itm/306000000001", price_cents: 3000, delisted_at: "2026-12-01", ad_rate: 5, last_error: null,
      sync_status: "failed", sync_error: "x", pending_changes: { priceCents: 1 },
    }]
  })

  it("makes the ended row the new listing and leaves the item alone", async () => {
    expect(await importListings([relist])).toEqual({ ok: true, data: { created: 0, linked: 0, relisted: 1, skipped: 0 } })
    expect(tables.items).toEqual([{ id: HAT, title: "Red hat", status: "inventory", cost_cents: 700, quantity: 3 }])
    expect(tables.marketplace_listings).toHaveLength(1)
    expect(tables.marketplace_listings[0]).toMatchObject({
      id: "l1", status: "active", external_id: "306000000002", offer_id: null, external_url: relist.url, price_cents: 2500,
      delisted_at: null, ad_rate: null, sync_status: "synced", sync_error: null, pending_changes: null,
    })
    // Running it again changes nothing.
    expect(await importListings([relist])).toMatchObject({ data: { created: 0, relisted: 0, skipped: 1 } })
  })

  it("works on a row that never had an item number", async () => {
    Object.assign(tables.marketplace_listings[0], { external_id: null, external_url: null })
    expect(await importListings([relist])).toMatchObject({ data: { relisted: 1 } })
  })

  it.each([["listed again", { status: "active", external_id: "306000000009" }], ["sold", { status: "sold" }], ["ended under another number", { external_id: "306000000009" }]])(
    "leaves a row that was %s while importing, and doesn't make a second item",
    async (_, change) => {
      hooks.beforeUpdate = () => Object.assign(tables.marketplace_listings[0], change)
      expect(await importListings([relist])).toMatchObject({ data: { created: 0, relisted: 0, skipped: 1 } })
      expect(tables.marketplace_listings[0]).toMatchObject({ price_cents: 3000, ...change })
      expect(tables.items).toHaveLength(1)
    },
  )
})
