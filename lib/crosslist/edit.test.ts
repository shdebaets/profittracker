import type { SupabaseClient } from "@supabase/supabase-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Listing } from "@/lib/types"

const revise = vi.fn()
vi.mock("@/lib/marketplaces/ebay/revise", () => ({ reviseEbayListing: (...a: unknown[]) => revise(...a) }))

const { LISTING_ENDED, ListingEndedError } = await import("@/lib/marketplaces/ebay/listing-status")
const { forListing, mergeChanges, propagateToListings } = await import("./edit")

const listing = (id: string, marketplace: string, extra: Partial<Listing> = {}) =>
  ({ id, item_id: "item-1", marketplace, status: "active", pending_changes: null, ...extra }) as Listing

/** Just enough of the Supabase query builder: select with eq filters, and update().eq("id"). */
function fakeSupabase(rows: Listing[]) {
  const updates: { id: string; patch: Record<string, unknown> }[] = []
  const client = {
    from() {
      return {
        select() {
          const filters: [string, unknown][] = []
          const q = {
            eq(col: string, v: unknown) {
              filters.push([col, v])
              return q
            },
            then(resolve: (r: { data: Listing[]; error: null }) => void) {
              const data = rows.filter((r) => filters.every(([c, v]) => (r as Record<string, unknown>)[c] === v))
              resolve({ data, error: null })
            },
          }
          return q
        },
        update(patch: Record<string, unknown>) {
          return { eq: async (_c: string, id: string) => void updates.push({ id, patch }) }
        },
      }
    },
  }
  return { client: client as unknown as SupabaseClient, updates }
}

describe("propagateToListings", () => {
  beforeEach(() => revise.mockReset())

  it("updates every live listing of the item", async () => {
    const { client, updates } = fakeSupabase([listing("a", "ebay"), listing("b", "poshmark")])
    const out = await propagateToListings(client, "item-1", { priceCents: 1500 }, { canUseApi: true })
    expect(out.map((o) => [o.listingId, o.status])).toEqual([["a", "synced"], ["b", "pending"]])
    expect(updates.map((u) => u.id)).toEqual(["a", "b"])
  })

  it("with listingId (Retry) touches only that listing and reports its own result", async () => {
    revise.mockRejectedValueOnce(new Error("eBay down"))
    const { client, updates } = fakeSupabase([
      listing("a", "poshmark", { sync_status: "pending" }),
      listing("b", "ebay", { sync_status: "failed", pending_changes: { priceCents: 900 } }),
    ])
    const out = await propagateToListings(client, "item-1", { priceCents: 900 }, { canUseApi: true, listingId: "b" })
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ listingId: "b", status: "failed" })
    expect(updates.map((u) => u.id)).toEqual(["b"])
    expect(revise).toHaveBeenCalledTimes(1)
  })

  it("stops showing a listing as live when eBay says it ended", async () => {
    revise.mockRejectedValueOnce(new ListingEndedError())
    vi.spyOn(console, "error").mockImplementationOnce(() => {})
    const { client, updates } = fakeSupabase([listing("a", "ebay")])
    const out = await propagateToListings(client, "item-1", { priceCents: 900 }, { canUseApi: true })
    expect(out[0]).toMatchObject({ status: "failed", error: LISTING_ENDED })
    expect(updates[0].patch).toMatchObject({ status: "delisted", sync_status: "synced", pending_changes: null })
    expect(updates[0].patch).not.toHaveProperty("price_cents")
  })

  it("does nothing without changes", async () => {
    const { client, updates } = fakeSupabase([listing("a", "ebay")])
    expect(await propagateToListings(client, "item-1", {}, { canUseApi: true })).toEqual([])
    expect(updates).toEqual([])
  })
})

describe("mergeChanges", () => {
  it("keeps earlier pending changes and drops undefined", () => {
    expect(mergeChanges({ title: "Old", priceCents: 100 }, { priceCents: 200, description: undefined })).toEqual({ title: "Old", priceCents: 200 })
  })
})

describe("forListing (row 335: a site's own price)", () => {
  it("a listing priced like the old list price follows a new one", () => {
    expect(forListing({ price_cents: 2500 }, { priceCents: 2800 }, 2500)).toEqual({ priceCents: 2800 })
    expect(forListing({ price_cents: null }, { priceCents: 2800 }, 2500)).toEqual({ priceCents: 2800 })
  })
  it("a listing with its own price keeps it but still gets the other changes", () => {
    expect(forListing({ price_cents: 3200 }, { priceCents: 2800, title: "New" }, 2500)).toEqual({ title: "New" })
    expect(forListing({ price_cents: 3200 }, { priceCents: 2800 }, 2500)).toEqual({})
  })
  it("a price sent to one listing (reprice, Retry) always goes", () => {
    expect(forListing({ price_cents: 3200 }, { priceCents: 2800 })).toEqual({ priceCents: 2800 })
  })
})
