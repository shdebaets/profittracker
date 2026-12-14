import type { SupabaseClient } from "@supabase/supabase-js"
import { expect, it, vi } from "vitest"
import { prefetchListedComps } from "./alerts/prefetch-comps"
import { settleAllOffers } from "./offers-settle-run"
import { cappedSupabase } from "./test/capped-supabase"

// The nightly jobs read every seller's rows at once, so they reach Supabase's 1,000-row cut first.
// 900 is the control.
const ids = (n: number) => Array.from({ length: n }, (_, i) => String(i).padStart(6, "0"))

it.each([900, 2500])("sold-price refresh looks at all %i listed items", async (n) => {
  vi.stubEnv("SOLD_DATA_API_KEY", "k")
  vi.stubEnv("SOLD_DATA_DAILY_LIMIT", "1")
  const admin = cappedSupabase({ items: ids(n).map((id) => ({ id, title: `Widget model${id}`, status: "inventory", marketplace_listings: { status: "active" } })), comp_cache: [] })
  expect((await prefetchListedComps(admin as unknown as SupabaseClient)).checked).toBe(n)
})

it.each([900, 2500])("a sale already credited to one of %i offers isn't credited again", async (n) => {
  const now = new Date("2026-12-10T00:00:00Z")
  const sentAt = "2026-12-08T00:00:00.000Z"
  const offer = { user_id: "u", item_id: "i", listing_id: "l", marketplace: "ebay", sent_at: sentAt, offer_cents: 1000, error: null }
  const credited = ids(n).map((id) => ({ ...offer, id, outcome: "sold", sale_marketplace: "ebay", sale_line_id: `line${id}` }))
  const admin = cappedSupabase({
    smart_offers: [...credited, { ...offer, id: "open", outcome: null, sale_line_id: null }],
    marketplace_sales: [{ marketplace: "ebay", external_line_id: `line${ids(n).at(-1)}`, user_id: "u", item_id: "i", sale_cents: 1000, quantity: 1, sold_at: "2026-12-09T00:00:00.000Z", created_at: "2026-12-09T00:00:00.000Z" }],
    items: [],
  })
  expect(await settleAllOffers(admin as unknown as SupabaseClient, now)).toEqual({ sold: 0, expired: 0 })
})
