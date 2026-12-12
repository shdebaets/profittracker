import { beforeEach, describe, expect, it, vi } from "vitest"

// An in-memory stand-in for the three tables a reprice run touches, and a mocked eBay.
type Row = Record<string, unknown>
const db: Record<string, Row[]> = {}
const revise = vi.fn()
vi.mock("@/lib/marketplaces/ebay/revise", () => ({ reviseEbayListing: (...a: unknown[]) => revise(...a) }))
vi.mock("next/cache", () => ({ revalidatePath: () => {} }))
vi.mock("@/lib/sold-medians", () => ({ soldMedians: async () => new Map() }))

function from(table: string) {
  const filters: ((r: Row) => boolean)[] = []
  let patch: Row | null = null
  const rows = () => (db[table] ??= []).filter((r) => filters.every((f) => f(r)))
  const q = {
    select: () => q,
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), q),
    update: (p: Row) => ((patch = p), q),
    upsert: async (r: Row) => {
      const has = (db[table] ??= []).some((x) => x.run_id === r.run_id && x.item_id === r.item_id)
      if (!has) db[table].push({ id: `${r.run_id}-${r.item_id}`, undone_at: null, ...r })
      return { error: null }
    },
    then(resolve: (v: { data: Row[]; error: null }) => void) {
      const hit = rows()
      if (patch) for (const r of hit) Object.assign(r, patch)
      const data = table === "items" ? hit.map((r) => ({ ...r, listings: db.marketplace_listings.filter((l) => l.item_id === r.id).map((l) => ({ ...l })) })) : hit.map((r) => ({ ...r }))
      resolve({ data, error: null })
    },
  }
  return q
}
vi.mock("@/lib/supabase/server", () => ({ requireMember: async () => ({ supabase: { from }, userId: "u" }), isMember: async () => true }))

const { repriceBatch, undoRepriceBatch } = await import("./edit")

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const RUN = uuid(900), A = uuid(1), B = uuid(2)
const listing = (id: string, item_id: string, marketplace: string, price_cents: number): Row =>
  ({ id, item_id, marketplace, status: "active", price_cents, sync_status: "synced", sync_error: null, pending_changes: null })
const item = (id: string) => db.items.find((i) => i.id === id)!
const ad = (id: string) => db.marketplace_listings.find((l) => l.id === id)!
const want = [{ id: A, from: 4000, to: 3200 }, { id: B, from: 2000, to: 2500 }]

beforeEach(() => {
  revise.mockReset()
  vi.spyOn(console, "error").mockImplementation(() => {})
  db.items = [{ id: A, status: "inventory", list_price_cents: 4000 }, { id: B, status: "inventory", list_price_cents: null }]
  db.marketplace_listings = [listing("a-ebay", A, "ebay", 4200), listing("a-posh", A, "poshmark", 4000), listing("b-ebay", B, "ebay", 2000)]
  db.reprice_changes = []
})

describe("a bulk reprice and its undo", () => {
  it("changes every listing, then puts each one's own old price back", async () => {
    const res = await repriceBatch({ runId: RUN, items: want })
    expect(res).toMatchObject({ ok: true, results: [{ status: "done", synced: 1, pending: 1 }, { status: "done", synced: 1, pending: 0 }] })
    expect([item(A).list_price_cents, ad("a-ebay").price_cents, ad("a-posh").price_cents, ad("b-ebay").price_cents]).toEqual([3200, 3200, 3200, 2500])
    expect(ad("a-posh")).toMatchObject({ sync_status: "pending", pending_changes: { priceCents: 3200 } })

    const undo = await undoRepriceBatch({ runId: RUN, itemIds: [A, B] })
    expect(undo).toMatchObject({ ok: true, results: [{ status: "done" }, { status: "done" }] })
    expect([item(A).list_price_cents, ad("a-ebay").price_cents, ad("a-posh").price_cents]).toEqual([4000, 4200, 4000])
    // The price came from the listing, so the item goes back to having none of its own.
    expect([item(B).list_price_cents, ad("b-ebay").price_cents]).toEqual([null, 2000])
    expect(ad("a-posh")).toMatchObject({ sync_status: "pending", pending_changes: { priceCents: 4000 } })
    expect(db.reprice_changes.every((r) => r.undone_at)).toBe(true)
  })

  it("sent twice, changes nothing the second time", async () => {
    await repriceBatch({ runId: RUN, items: want })
    const calls = revise.mock.calls.length
    const again = await repriceBatch({ runId: RUN, items: want })
    expect(again).toMatchObject({ ok: true, results: [{ status: "done", synced: 0, pending: 0 }, { status: "done" }] })
    expect(revise).toHaveBeenCalledTimes(calls)
    expect(item(A).list_price_cents).toBe(3200)
    expect(db.reprice_changes).toHaveLength(2)
    expect(db.reprice_changes[0].from_cents).toBe(4000)
  })

  it("reports an eBay refusal, retries only that listing, and can still undo", async () => {
    revise.mockRejectedValueOnce(new Error("down"))
    const res = await repriceBatch({ runId: RUN, items: [want[0]] })
    expect(res).toMatchObject({ ok: true, results: [{ status: "failed", pending: 1 }] })
    expect(ad("a-ebay")).toMatchObject({ price_cents: 4200, sync_status: "failed" })

    const retry = await repriceBatch({ runId: RUN, items: [want[0]] })
    expect(retry).toMatchObject({ ok: true, results: [{ status: "done", synced: 1, pending: 0 }] })
    expect(ad("a-ebay")).toMatchObject({ price_cents: 3200, sync_status: "synced" })

    revise.mockRejectedValueOnce(new Error("down"))
    expect(await undoRepriceBatch({ runId: RUN, itemIds: [A] })).toMatchObject({ results: [{ status: "failed" }] })
    expect(await undoRepriceBatch({ runId: RUN, itemIds: [A] })).toMatchObject({ results: [{ status: "done", synced: 1 }] })
    expect(ad("a-ebay")).toMatchObject({ price_cents: 4200, sync_status: "synced" })
  })

  it("leaves items that were sold or re-priced meanwhile", async () => {
    item(A).list_price_cents = 3900
    item(B).status = "sold"
    expect(await repriceBatch({ runId: RUN, items: want })).toMatchObject({ results: [{ status: "changed" }, { status: "sold" }] })
    expect(revise).not.toHaveBeenCalled()
    expect(db.reprice_changes).toHaveLength(0)
  })

  it("undo leaves items sold or re-priced since the run", async () => {
    await repriceBatch({ runId: RUN, items: want })
    item(A).list_price_cents = 2900
    item(B).status = "sold"
    expect(await undoRepriceBatch({ runId: RUN, itemIds: [A, B] })).toMatchObject({ results: [{ status: "changed" }, { status: "sold" }] })
    expect([item(A).list_price_cents, item(B).list_price_cents]).toEqual([2900, 2500])
  })

  it("refuses a price under $0.99", async () => {
    expect(await repriceBatch({ runId: RUN, items: [{ id: A, from: 4000, to: 50 }] })).toMatchObject({ ok: false })
    expect(item(A).list_price_cents).toBe(4000)
  })
})
