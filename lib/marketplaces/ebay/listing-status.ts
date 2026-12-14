// Listings that end on eBay without a sale in FlipLedger (the seller ended it there, eBay removed
// it, it ran out): the order sync never hears about those, so they kept showing as live.
// Reads only. It never ends, relists or changes anything on eBay, and a row is only marked ended
// when eBay itself says so for that listing; a failed or unclear answer leaves the row alone.
import "server-only"
import type { SupabaseClient } from "@supabase/supabase-js"
import { EBAY_MAX_PAGES } from "@/lib/import/ebay"
import { UserError } from "@/lib/errors"
import type { Listing } from "@/lib/types"
import { EbayError, ebayFetch } from "./client"
import { getUserToken } from "./oauth"
import { fetchActivePage, fetchItemStatus } from "./trading"

/** Listings missing from the live list that are looked up one by one per run; the rest wait for the next run. */
export const MAX_LOOKUPS = 25
/** Trading calls a day this check may use, of the app-wide 5,000 that repricing, importing and ending share. */
export const DAILY_CALL_LIMIT = 1500
const MAX_ROWS = 1000

export type ListingState = "live" | "ended" | "unknown"

export const LISTING_ENDED = "This listing has already ended on eBay, so FlipLedger no longer shows it as live."

/** eBay refused a change because the listing is over. */
export class ListingEndedError extends UserError {
  constructor(cause?: unknown) {
    super(LISTING_ENDED)
    this.cause = cause
  }
}

/** What an ended listing's row becomes. Changes still waiting for the site are moot. */
export const endedPatch = (now = new Date()) => ({
  status: "delisted" as const,
  delisted_at: now.toISOString(),
  last_error: null,
  sync_status: "synced" as const,
  sync_error: null,
  pending_changes: null,
})

/** eBay: "This Offer is not available". */
const OFFER_NOT_AVAILABLE = 25713

type Offer = { status?: string; listing?: { listingStatus?: string } }

/**
 * Ask eBay about one listing. FlipLedger's own listings have an offer; when eBay can't find that
 * offer it proves nothing, so those, and listings made on ebay.com, are looked up by item number.
 * Throws when eBay can't be asked. `beforeTradingCall` runs before the item-number lookup.
 */
export async function ebayListingState(
  token: string,
  l: Pick<Listing, "offer_id" | "external_id">,
  beforeTradingCall: () => Promise<void> = async () => {},
): Promise<ListingState> {
  if (l.offer_id) {
    try {
      const offer = await ebayFetch<Offer>(token, `/sell/inventory/v1/offer/${encodeURIComponent(l.offer_id)}`)
      if (offer.status === "UNPUBLISHED") return "ended"
      const s = offer.listing?.listingStatus ?? ""
      if (["ENDED", "EBAY_ENDED"].includes(s)) return "ended"
      if (["ACTIVE", "OUT_OF_STOCK"].includes(s)) return "live"
      return "unknown"
    } catch (e) {
      if (!(e instanceof EbayError) || (e.status !== 404 && !e.has(OFFER_NOT_AVAILABLE))) throw e
    }
  }
  if (!l.external_id) return "unknown"
  await beforeTradingCall()
  const s = await fetchItemStatus(token, l.external_id)
  // "Active" also covers a listing that just sold while eBay processes the sale; the next run sees it.
  return s === "Active" ? "live" : s === "Ended" || s === "Completed" ? "ended" : "unknown"
}

class CallLimitError extends Error {}

/** Count one Trading lookup before making it (status checks, and relist checks when importing); throws once today's share is used up (or can't be counted). */
export async function spendCall(admin: SupabaseClient) {
  const { data, error } = await admin.rpc("comp_count_add", { p_key: `ebay-status-calls:${new Date().toISOString().slice(0, 10)}`, p_n: 1 })
  if (error) throw error
  if (Number(data) > DAILY_CALL_LIMIT) throw new CallLimitError("Daily eBay listing check limit reached")
}

/** An answer about this one listing (bad item number, no access), not a sign that eBay or the sign-in is failing. */
const aboutOneListing = (e: unknown) => e instanceof EbayError && (e.status === 400 || e.status === 404)

export type StatusCheck = { checked: number; ended: number; live: number; unknown: number }

/**
 * Find this seller's eBay listings that are no longer live and mark them ended in FlipLedger.
 * Run it after syncEbaySales, so a listing that ended by selling is already recorded as sold.
 * The seller's live list (200 a call, both FlipLedger's and imported listings) clears most rows;
 * only those missing from it are looked up. Rows checked in the last `staleMs` are skipped.
 * Runs on the admin client, so every query is scoped to userId. Throws if the live list can't be read.
 */
export async function checkEbayListingStatus(admin: SupabaseClient, userId: string, { staleMs }: { staleMs: number }): Promise<StatusCheck> {
  const out: StatusCheck = { checked: 0, ended: 0, live: 0, unknown: 0 }
  const { data, error } = await admin
    .from("marketplace_listings")
    .select("id, status, external_id, offer_id")
    .eq("user_id", userId)
    .eq("marketplace", "ebay")
    .in("status", ["active", "error"])
    .not("external_id", "is", null)
    .or(`checked_at.is.null,checked_at.lt.${new Date(Date.now() - staleMs).toISOString()}`)
    .order("checked_at", { ascending: true, nullsFirst: true })
    .limit(MAX_ROWS)
  if (error) throw error
  const rows = (data ?? []) as Pick<Listing, "id" | "status" | "external_id" | "offer_id">[]
  if (!rows.length) return out

  const auth = await getUserToken(userId, admin)
  if (!auth) return out

  // Stamp first, so two open tabs don't both ask eBay, and a failure isn't retried every few minutes.
  await stamp(admin, userId, rows, new Date().toISOString())
  out.checked = rows.length

  const missing = new Map(rows.map((r) => [r.external_id!, r]))
  let stopped: unknown = null
  try {
    for (let page = 1, total = 1; missing.size && page <= Math.min(total, EBAY_MAX_PAGES); page++) {
      await spendCall(admin)
      const p = await fetchActivePage(auth.token, page)
      for (const l of p.listings) if (missing.delete(l.externalId)) out.live++
      total = p.totalPages
    }
  } catch (e) {
    console.error("[ebay status] live list not read; nothing changed", { userId }, e)
    if (e instanceof CallLimitError) return { ...out, unknown: missing.size }
    throw e
  }

  const suspects = [...missing.values()]
  for (const l of suspects.slice(0, MAX_LOOKUPS)) {
    if (stopped) {
      out.unknown++
      continue
    }
    let state: ListingState = "unknown"
    try {
      state = await ebayListingState(auth.token, l, () => spendCall(admin))
    } catch (e) {
      console.error("[ebay status] couldn't check a listing; left as it is", { userId, listing: l.external_id }, e)
      if (!aboutOneListing(e)) stopped = e
    }
    if (state === "ended") {
      // Only the row as we read it: one relisted or sold meanwhile is left alone.
      const { data: changed, error: upErr } = await admin
        .from("marketplace_listings")
        .update(endedPatch())
        .eq("id", l.id)
        .eq("user_id", userId)
        .eq("external_id", l.external_id!)
        .eq("status", l.status)
        .select("id")
      if (upErr) throw upErr
      out.ended += changed?.length ?? 0
    } else out[state]++
  }

  const waiting = suspects.slice(MAX_LOOKUPS)
  if (waiting.length) {
    out.unknown += waiting.length
    await stamp(admin, userId, waiting, null) // next run starts with these
  }
  console.log("[ebay status]", JSON.stringify({ userId, ...out }))
  return out
}

async function stamp(admin: SupabaseClient, userId: string, rows: { id: string }[], at: string | null) {
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await admin
      .from("marketplace_listings")
      .update({ checked_at: at })
      .eq("user_id", userId)
      .in("id", rows.slice(i, i + 200).map((r) => r.id))
    if (error) throw error
  }
}
