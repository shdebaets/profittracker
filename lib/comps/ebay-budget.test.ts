import { describe, expect, it, vi } from "vitest"
vi.mock("server-only", () => ({}))
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }))
import { backgroundCallsLeft, ebayDay, parseBrowseQuota } from "./ebay-budget"

const answer = (rate: object) => ({
  rateLimits: [{ apiContext: "buy", apiName: "Browse", resources: [
    { name: "buy.browse.item.bulk", rates: [{ limit: 5000, remaining: 5000, timeWindow: 86400 }] },
    { name: "buy.browse", rates: [rate] },
  ] }],
})

describe("parseBrowseQuota", () => {
  it("reads the daily Browse limit, not the bulk one", () => {
    expect(parseBrowseQuota(answer({ limit: 5000, remaining: 12, reset: "2026-12-31T08:00:00.000Z", timeWindow: 86400 }))).toEqual({
      limit: 5000, remaining: 12, resetAt: "2026-12-31T08:00:00.000Z",
    })
  })
  it("works out what's left from the count, and never goes below 0", () => {
    expect(parseBrowseQuota(answer({ limit: 5000, count: 4100 }))?.remaining).toBe(900)
    expect(parseBrowseQuota(answer({ limit: 5000, count: 5100 }))?.remaining).toBe(0)
  })
  it("is null when the answer has no usable limit", () => {
    for (const x of [null, {}, { rateLimits: [] }, answer({}), answer({ limit: 5000 }), answer({ limit: 10, remaining: 1, timeWindow: 60 })])
      expect(parseBrowseQuota(x)).toBeNull()
  })
})

describe("backgroundCallsLeft", () => {
  const base = { quota: null, units: 0, searches: 0, unitsLimit: 4000, reserve: 1500 }
  const quota = (remaining: number, limit = 5000) => ({ limit, remaining, resetAt: null })
  it("keeps the reserve for searches", () => {
    expect(backgroundCallsLeft(base)).toBe(3500)
    expect(backgroundCallsLeft({ ...base, units: 2500, searches: 400 })).toBe(600)
    expect(backgroundCallsLeft({ ...base, units: 3000, searches: 800 })).toBe(0)
  })
  it("trusts eBay when it has seen more calls than we counted", () => {
    expect(backgroundCallsLeft({ ...base, quota: quota(1600) })).toBe(100)
    expect(backgroundCallsLeft({ ...base, quota: quota(200) })).toBe(0)
  })
  it("uses our count when eBay's lags, and a raised eBay limit", () => {
    expect(backgroundCallsLeft({ ...base, quota: quota(5000), units: 3000 })).toBe(500)
    expect(backgroundCallsLeft({ ...base, quota: quota(47_000, 50_000), units: 3000 })).toBe(1000)
  })
})

it("ebayDay changes at midnight Pacific", () => {
  expect(ebayDay(new Date("2026-12-30T07:59:00Z"))).toBe("2026-12-29")
  expect(ebayDay(new Date("2026-12-30T08:00:00Z"))).toBe("2026-12-30")
  expect(ebayDay(new Date("2026-07-01T07:00:00Z"))).toBe("2026-07-01")
})
