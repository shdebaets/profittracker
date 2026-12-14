// The daily job only syncs sales for members (row 171). One paid and one unpaid account, both with
// eBay connected and a Poshmark listing: only the paid one is synced.
import { beforeEach, describe, expect, it, vi } from "vitest"

const calls = vi.hoisted(() => ({
  ebay: [] as string[],
  offers: [] as string[],
  poshmarkUserIds: undefined as string[] | undefined,
  status: [] as string[],
  statusFails: false,
}))

vi.mock("server-only", () => ({}))
vi.mock("@/lib/marketplaces/ebay/sync", () => ({
  syncEbaySales: async (_admin: unknown, userId: string) => (calls.ebay.push(userId), { sales: 2 }),
}))
vi.mock("@/lib/marketplaces/ebay/listing-status", () => ({
  checkEbayListingStatus: async (_admin: unknown, userId: string) => {
    calls.status.push(userId)
    if (calls.statusFails) throw new Error("eBay down")
    return { checked: 3, ended: 1, live: 2, unknown: 0 }
  },
}))
vi.mock("@/lib/marketplaces/ebay/offers", () => ({
  runSmartOffers: async (_admin: unknown, userId: string) => (calls.offers.push(userId), { sent: 1 }),
}))
vi.mock("@/lib/marketplaces/assisted-sync", () => ({
  checkPoshmarkListings: async (_db: unknown, _admin: unknown, opts: { userIds?: string[] }) => {
    calls.poshmarkUserIds = opts.userIds
    return { sales: [], delisted: 0, checked: 0 }
  },
}))
vi.mock("@/lib/offers-settle-run", () => ({ settleAllOffers: async () => ({ sold: 0, expired: 0 }) }))
vi.mock("@/lib/leaderboard-badges-run", () => ({ awardMonthlyBadges: async () => ({ awarded: 0 }) }))
vi.mock("@/lib/comps/tracked-refresh", () => ({ refreshTrackedProducts: async () => null }))
// The real access check, reduced to its answer: "paid" is a member, everyone else is not.
vi.mock("@/lib/whop/access", () => ({ hasCrosslistAccess: async (userId: string) => userId === "paid" }))

const rows = [{ id: "1", user_id: "paid" }, { id: "2", user_id: "unpaid" }]
/** A query that resolves to both users whatever is filtered: enough for the two reads the job makes. */
const query = () => {
  let left = rows
  const q: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => ok({ data: left, error: null }) }
  for (const m of ["select", "eq", "in", "not", "order", "limit"]) q[m] = () => q
  q.gt = (_: string, id: string) => ((left = rows.filter((r) => r.id > id)), q)
  return q
}
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => query(),
    auth: { admin: { getUserById: async (id: string) => ({ data: { user: { email: `${id}@flipledger.test` } } }) } },
  }),
}))

import { GET } from "./route"

const run = async (auth = "Bearer s3cret") => {
  const res = await GET(new Request("http://localhost/api/cron/sync-sales", { headers: { authorization: auth } }) as never)
  return { status: res.status, body: await res.json() }
}

describe("daily sales sync", () => {
  beforeEach(() => {
    process.env.CRON_SECRET = "s3cret"
    calls.ebay = []
    calls.offers = []
    calls.poshmarkUserIds = undefined
    calls.status = []
    calls.statusFails = false
  })

  it("syncs the paid account and skips the unpaid one", async () => {
    const { status, body } = await run()
    expect(status).toBe(200)
    expect(calls.ebay).toEqual(["paid"])
    expect(calls.offers).toEqual(["paid"])
    expect(calls.poshmarkUserIds).toEqual(["paid"])
    expect(calls.status).toEqual(["paid"])
    expect(body).toMatchObject({ accounts: 2, skipped: 1, sales: 2, offers: 1, ended: 1, failures: 0 })
  })

  it("keeps the synced sales when the ended-listing check fails", async () => {
    calls.statusFails = true
    vi.spyOn(console, "error").mockImplementationOnce(() => {})
    expect((await run()).body).toMatchObject({ sales: 2, ended: 0, failures: 1 })
  })

  it("refuses a request without the cron secret", async () => {
    expect((await run("Bearer wrong")).status).toBe(401)
    expect(calls.ebay).toEqual([])
  })
})
