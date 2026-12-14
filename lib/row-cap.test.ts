import type { SupabaseClient } from "@supabase/supabase-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { cappedSupabase } from "./test/capped-supabase"

// Supabase cuts every answer at 1,000 rows without an error. These reads need every row.
// 900 rows is the control: it shows each test fails at 2,500 because of the cut, not its setup.
const h = vi.hoisted(() => ({ client: null as unknown, orders: [] as unknown[], checkedUsers: [] as string[] }))
vi.mock("@/lib/supabase/server", () => {
  const me = async () => ({ supabase: h.client, userId: "u1", email: null })
  return { requireUser: me, requireMember: me }
})
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.client }))
vi.mock("@/lib/whop/members", () => ({ cronMemberLookup: () => async () => true, onlyMembers: async (ids: string[]) => [...new Set(ids)] }))
vi.mock("@/lib/marketplaces/assisted-sync", () => ({ checkPoshmarkListings: async (_: unknown, __: unknown, o: { userIds: string[] }) => ((h.checkedUsers = o.userIds), { sales: [], delisted: 0, checked: 0 }) }))
vi.mock("@/lib/offers-settle-run", () => ({ settleAllOffers: async () => ({ sold: 0, expired: 0 }) }))
vi.mock("@/lib/leaderboard-badges-run", () => ({ awardMonthlyBadges: async () => ({ awarded: 0 }) }))
vi.mock("@/lib/comps/tracked-refresh", () => ({ refreshTrackedProducts: async () => null }))
vi.mock("next/cache", () => ({ revalidatePath: () => {} }))
vi.mock("@/lib/comps/judge", () => ({ judgeTitles: async () => ({ keep: () => true }) }))
vi.mock("@/lib/marketplaces/ebay/oauth", async (real) => ({ ...(await real<object>()), getUserToken: async () => ({ token: "t" }) }))
vi.mock("@/lib/marketplaces/ebay/adapter", async (real) => ({ ...(await real<object>()), fetchOrders: async () => h.orders }))

const id = (i: number) => `${((i * 2654435761) % 4294967296).toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`
const day = 86_400_000
const ago = (days: number) => new Date(Date.now() - days * day).toISOString()
type Row = Record<string, unknown>
const item = (i: number, o: Row = {}): Row => ({
  id: id(i), user_id: "u1", seq: i, title: `Thing ${i}`, status: "inventory", quantity: 1, cost_cents: 100, photo_paths: [],
  sold_at: null, created_at: ago(5), updated_at: ago(5), purchased_at: ago(5), listings: [], ...o,
})
const use = (tables: Record<string, Row[]>) => {
  h.client = cappedSupabase(tables)
  return h.client as SupabaseClient
}
beforeEach(() => {
  h.orders = []
})

describe.each([900, 2500])("reads that need every row, for a seller with %i", (N) => {
  const seq = Array.from({ length: N }, (_, i) => i)
  it("getItems (Dashboard, Inventory, Lots, Recap, Taxes, tax report, Cancel)", async () => {
    use({ items: seq.map((i) => item(i)) })
    const { getItems } = await import("./data")
    const items = await getItems()
    expect(items).toHaveLength(N)
    expect(items.map((i) => i.seq)).toEqual([...seq].reverse())
  })

  it("getExpenses (Dashboard, Expenses, Recap, Taxes)", async () => {
    use({ expenses: seq.map((i) => ({ id: id(i), spent_at: ago(i / 10) })) })
    expect(await (await import("./data")).getExpenses()).toHaveLength(N)
  })

  it("loadUserData (weekly recap, tax and return reminders, alerts)", async () => {
    const admin = use({ items: seq.map((i) => item(i)), expenses: seq.map((i) => ({ id: id(i), user_id: "u1" })), subscriptions: [], settings: [] })
    const data = await (await import("./email/jobs")).loadUserData(admin, "u1")
    expect([data.items.length, data.expenses.length]).toEqual([N, N])
  })

  it("sellerMonth (leaderboard)", async () => {
    const admin = use({ items: seq.map((i) => item(i, { status: "sold", sold_at: "2026-11-15T12:00:00.000Z", sale_price_cents: 1000, buyer_shipping_cents: 0, label_cost_cents: 0, fee_pct: 0, fee_fixed_cents: 0 })), expenses: [] })
    const { sellerMonth } = await import("./leaderboard-data")
    const t = await sellerMonth(admin, "u1", { year: 2026, month: 10 })
    expect(t.itemsSold).toBe(N)
  })

  it("extensionWatchList (the extension's Poshmark and Mercari sale checks)", async () => {
    use({ marketplace_listings: seq.map((i) => ({ id: id(i), marketplace: "mercari", status: "active", external_url: "https://x" })) })
    const r = await (await import("@/app/(app)/actions/crosslist")).extensionWatchList()
    expect(r.ok && r.data.length).toBe(N)
  })

  it("undoBacklogImport", async () => {
    const batch = "11111111-1111-4111-8111-111111111111"
    const tables = { items: seq.map((i) => item(i, { import_batch: batch })), marketplace_listings: [], expenses: [] }
    const client = cappedSupabase(tables)
    h.client = client
    const r = await (await import("@/app/(app)/actions/backlog")).undoBacklogImport(batch)
    expect(r).toEqual({ ok: true, data: { removed: N, kept: 0 } })
    expect(tables.items).toHaveLength(0)
  })

  it("findOverpriced", async () => {
    use({ items: seq.map((i) => item(i, { title: i === N - 1 ? "Rare Lamp" : null, list_price_cents: 9000 })), comp_sales: [] })
    const spy = vi.spyOn(h.client as { from: (t: string) => unknown }, "from")
    await (await import("@/app/(app)/actions/comps")).findOverpriced()
    expect(spy.mock.calls.filter(([t]) => t === "comp_sales")).toHaveLength(1)
  })

  it("getAssistedOffers", async () => {
    const listing = (i: number) => ({
      id: id(i), item_id: id(i), marketplace: "poshmark", status: "active", external_url: "https://x", listed_at: i === N - 1 ? ago(60) : ago(0), price_cents: 5000,
      item: { title: "T", cost_cents: 100, cost_unknown: false, list_price_cents: 5000, status: "inventory" },
    })
    use({
      marketplace_listings: seq.map(listing), smart_offers: [],
      smart_offer_rules: [{ enabled: true, discount_pct: 10, max_discount_pct: 20, floor_margin_pct: 0, min_age_days: 7, every_days: 7 }],
    })
    const r = await (await import("@/app/(app)/actions/offers")).getAssistedOffers()
    expect(r.ok && r.offers.map((o) => o.listingId)).toEqual([id(N - 1)])
  })

  // One eBay order from last week at $50. Hand-logged and synced sales below share its date, not always its price.
  const soldAt = ago(7)
  const order = { orderId: "o1", creationDate: soldAt, orderPaymentStatus: "PAID", lineItems: [{ lineItemId: "l1", title: "T", quantity: 1, lineItemCost: { value: "50.00", currency: "USD" } }] }
  const sold = (i: number) => item(i, { status: "sold", sold_at: soldAt, sale_price_cents: i === N - 1 ? 5000 : 100, sales: [] })

  it("planEbayHistoryFor: a sale the seller already logged by hand isn't added again", async () => {
    h.orders = [order]
    const admin = use({ items: seq.map(sold), marketplace_sales: [] })
    const { plan } = await (await import("./marketplaces/ebay/sync")).planEbayHistoryFor(admin, "u1")
    expect([plan.create.length, plan.likelyLogged.length]).toEqual([0, 1])
  })

  it("planEbayHistoryFor: a synced sale isn't taken for a hand-logged one, which would drop a real sale", async () => {
    h.orders = [order]
    const admin = use({
      items: [item(N - 1, { status: "sold", sold_at: soldAt, sale_price_cents: 5000, sales: [{ item_id: id(N - 1) }] })],
      marketplace_sales: seq.map((i) => ({ marketplace: "ebay", external_line_id: `x${i}`, user_id: "u1", item_id: id(i) })),
    })
    const { plan } = await (await import("./marketplaces/ebay/sync")).planEbayHistoryFor(admin, "u1")
    expect([plan.create.length, plan.likelyLogged.length]).toEqual([1, 0])
  })

  it("daily cron: one big Poshmark seller doesn't stop the others being checked", async () => {
    vi.stubEnv("CRON_SECRET", "s")
    use({ marketplace_accounts: [], marketplace_listings: [...seq.map((i) => ({ id: id(i), user_id: "big" })), { id: id(N), user_id: "small" }].map((l) => ({ ...l, marketplace: "poshmark", status: "active", external_url: "https://x" })) })
    const { GET } = await import("@/app/api/cron/sync-sales/route")
    await GET(new Request("https://x", { headers: { authorization: "Bearer s" } }) as never)
    expect(h.checkedUsers.sort()).toEqual(["big", "small"])
  })
})

describe.each([10, 100])("loadUnitHistory for a product with %i listings", (n) => {
  it("reads all 90 days of each", async () => {
    const ids = Array.from({ length: n }, (_, i) => String(100_000_000_000 + i))
    use({ comp_item_counts: ids.flatMap((item_id) => Array.from({ length: 90 }, (_, d) => ({ item_id, day: ago(d).slice(0, 10), sold_qty: 90 - d }))) })
    const history = await (await import("./comps/units")).loadUnitHistory(ids)
    expect([...history.values()].reduce((a, d) => a + d.length, 0)).toBe(n * 90)
  })
})
