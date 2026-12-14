// Every 15 minutes: eBay sales for members, so the "take it down" push doesn't wait for the daily job (row 258).
import { beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ synced: [] as string[], filters: [] as string[], fails: "" }))

vi.mock("server-only", () => ({}))
vi.mock("@/lib/marketplaces/ebay/sync", () => ({
  syncEbaySales: async (_admin: unknown, userId: string) => {
    if (userId === state.fails) throw new Error("eBay down")
    state.synced.push(userId)
    return { sales: 1 }
  },
}))
vi.mock("@/lib/whop/access", () => ({ hasCrosslistAccess: async (userId: string) => userId.startsWith("paid") }))
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const q: Record<string, unknown> = {
      then: (ok: (v: unknown) => unknown) => ok({ data: ["paid-1", "unpaid", "paid-2"].map((user_id) => ({ user_id })), error: null }),
    }
    for (const m of ["select", "eq", "is", "or", "order"]) q[m] = (...a: unknown[]) => (state.filters.push(`${m} ${a[0]}`), q)
    return { from: () => q, auth: { admin: { getUserById: async () => ({ data: { user: { email: "x@flipledger.test" } } }) } } }
  },
}))

import { GET } from "./route"

const run = async (auth = "Bearer s3cret") => {
  const res = await GET(new Request("http://localhost/api/cron/sales-watch", { headers: { authorization: auth } }) as never)
  return { status: res.status, body: await res.json() }
}

describe("sales watch", () => {
  beforeEach(() => {
    process.env.CRON_SECRET = "s3cret"
    Object.assign(state, { synced: [], filters: [], fails: "" })
    vi.spyOn(console, "log").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  it("syncs members only, and skips accounts eBay has refused", async () => {
    const { body } = await run()
    expect(state.synced.sort()).toEqual(["paid-1", "paid-2"])
    expect(body).toMatchObject({ due: 3, checked: 2, sales: 2, skipped: 1, failed: 0, left: 0 })
    expect(state.filters).toContain("is reconnect_needed_at")
  })

  it("carries on after one seller fails", async () => {
    state.fails = "paid-1"
    expect((await run()).body).toMatchObject({ checked: 1, failed: 1 })
    expect(state.synced).toEqual(["paid-2"])
  })

  it("refuses a request without the cron secret", async () => {
    expect((await run("Bearer nope")).status).toBe(401)
    expect(state.synced).toEqual([])
  })
})
