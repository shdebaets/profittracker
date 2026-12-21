// Edit once, update everywhere. After an item's title, description, price or quantity changes,
// push it to every live listing: eBay is revised in place through the API (keeps watchers and
// search rank); assisted sites (no API) are marked `pending` with the changes to make, which the
// extension or the seller applies on that site's edit page.
import "server-only"
import type { SupabaseClient } from "@supabase/supabase-js"
import { friendlyError } from "@/lib/errors"
import { endedPatch, ListingEndedError } from "@/lib/marketplaces/ebay/listing-status"
import { reviseEbayListing, type ListingChanges } from "@/lib/marketplaces/ebay/revise"
import type { Listing } from "@/lib/types"

export type { ListingChanges }

/** Merge new changes into what's still waiting for a site. Pure. */
export function mergeChanges(pending: ListingChanges | null | undefined, next: ListingChanges): ListingChanges {
  return { ...(pending ?? {}), ...Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined)) }
}

export function hasChanges(c: ListingChanges) {
  return Object.values(c).some((v) => v !== undefined)
}

/** What one listing gets: a listing with its own price leaves a list price change out. Pure. */
export function forListing(l: Pick<Listing, "price_cents">, changes: ListingChanges, keepOwnPriceFrom?: number | null): ListingChanges {
  if (changes.priceCents === undefined || keepOwnPriceFrom === undefined) return changes
  const own = l.price_cents != null && keepOwnPriceFrom != null && l.price_cents !== keepOwnPriceFrom
  if (!own) return changes
  const rest = { ...changes }
  delete rest.priceCents
  return rest
}

export type SyncOutcome = { listingId: string; marketplace: string; status: "synced" | "pending" | "failed"; error?: string }

/**
 * Push changes to the item's live listings. `supabase` is the user's client (RLS).
 * `listingId` limits it to that one listing (Retry), so the item's other listings aren't touched.
 */
export async function propagateToListings(
  supabase: SupabaseClient,
  itemId: string,
  changes: ListingChanges,
  opts: {
    canUseApi: boolean
    listingId?: string
    /**
     * The item's list price before this change. A listing priced differently from it has its own
     * price (row 335) and keeps it; it still gets the other changes.
     */
    keepOwnPriceFrom?: number | null
  },
): Promise<SyncOutcome[]> {
  if (!hasChanges(changes)) return []
  let q = supabase.from("marketplace_listings").select("*").eq("item_id", itemId).eq("status", "active")
  if (opts.listingId) q = q.eq("id", opts.listingId)
  const { data, error } = await q
  if (error) throw error
  const out: SyncOutcome[] = []
  for (const l of (data ?? []) as Listing[]) {
    const mine = forListing(l, changes, opts.keepOwnPriceFrom)
    if (!hasChanges(mine)) continue
    const pending = mergeChanges(l.pending_changes, mine)
    const price = mine.priceCents !== undefined ? { price_cents: mine.priceCents } : {}
    if (l.marketplace === "ebay" && opts.canUseApi) {
      try {
        await reviseEbayListing(l, pending)
        await supabase.from("marketplace_listings").update({ ...price, sync_status: "synced", sync_error: null, pending_changes: null }).eq("id", l.id)
        out.push({ listingId: l.id, marketplace: l.marketplace, status: "synced" })
      } catch (e) {
        const msg = friendlyError(e)
        console.error("[edit everywhere] eBay revise failed", e)
        // Ended on eBay: nothing left to update there, so stop showing it as live.
        const patch = e instanceof ListingEndedError ? endedPatch() : { sync_status: "failed", sync_error: msg, pending_changes: pending }
        await supabase.from("marketplace_listings").update(patch).eq("id", l.id)
        out.push({ listingId: l.id, marketplace: l.marketplace, status: "failed", error: msg })
      }
    } else {
      await supabase.from("marketplace_listings").update({ ...price, sync_status: "pending", sync_error: null, pending_changes: pending }).eq("id", l.id)
      out.push({ listingId: l.id, marketplace: l.marketplace, status: "pending" })
    }
  }
  return out
}
