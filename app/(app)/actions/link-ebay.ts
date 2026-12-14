"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { UserError } from "@/lib/errors"
import { EBAY_MAX_PAGES, type EbayActivePage } from "@/lib/import/ebay"
import { ebayItemNumber, isEbayShortLink, linkState, rankChoices, type LinkChoice } from "@/lib/import/link-ebay"
import { offerIdForListing } from "@/lib/marketplaces/ebay/adapter"
import { EbayError } from "@/lib/marketplaces/ebay/client"
import { requireUserToken } from "@/lib/marketplaces/ebay/oauth"
import { fetchActiveListings, fetchActivePage } from "@/lib/marketplaces/ebay/trading"
import { isItemId } from "@/lib/sales/untracked"
import { requireMember } from "@/lib/supabase/server"
import { fail } from "./result"

type Result<T> = { ok: true; data: T } | { ok: false; error: string }
type SupabaseClient = Awaited<ReturnType<typeof requireMember>>["supabase"]
type LiveListing = EbayActivePage["listings"][number]

/** Choices sent to the browser; the rest can still be linked by item number. */
const MAX_CHOICES = 200
const LIVE = ["active", "error", "delist_pending"]

const chunk = <T,>(list: T[], n: number) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, (i + 1) * n))

/** Which FlipLedger items these live listings are already on: by saved item number, and by SKU. */
async function ownersOf(supabase: SupabaseClient, live: LiveListing[]) {
  const rows: { id: string; item_id: string; external_id: string; status: string; offer_id: string | null; item: { title: string | null; status: string } | null }[] = []
  for (const ids of chunk(live.map((l) => l.externalId), 200)) {
    const { data, error } = await supabase
      .from("marketplace_listings")
      .select("id, item_id, external_id, status, offer_id, item:items(title, status)")
      .eq("marketplace", "ebay")
      .in("external_id", ids)
    if (error) throw error
    rows.push(...(data as unknown as typeof rows))
  }
  // FlipLedger lists with the item's ID as the SKU, and eBay sales are matched by it first.
  const skuItems = new Map<string, string | null>()
  for (const ids of chunk(live.flatMap((l) => (isItemId(l.sku) ? [l.sku!.toLowerCase()] : [])), 200)) {
    const { data, error } = await supabase.from("items").select("id, title").in("id", ids)
    if (error) throw error
    for (const i of data) skuItems.set(i.id as string, i.title as string | null)
  }
  return (itemId: string, l: LiveListing) => {
    const sku = l.sku?.toLowerCase() ?? null
    const found = linkState(itemId, sku && skuItems.has(sku) ? sku : null, rows.filter((r) => r.external_id === l.externalId))
    return { ...found, otherTitle: found.other?.item?.title ?? (sku ? (skuItems.get(sku) ?? null) : null), otherRow: found.other as (typeof rows)[number] | null }
  }
}

const loadItem = async (supabase: SupabaseClient, itemId: string) => {
  const { data, error } = await supabase.from("items").select("id, title, status, list_price_cents").eq("id", itemId).maybeSingle()
  if (error) throw error
  if (!data) throw new UserError("That item isn't in your inventory any more. Reload the page.")
  if (data.status !== "inventory") throw new UserError("Only unsold items can be linked to a live listing.")
  return data as { id: string; title: string | null; status: string; list_price_cents: number | null }
}

/** eBay's own errors, in words that say what to do. */
function ebayDown(e: unknown, userId: string): never {
  if (e instanceof EbayError) {
    console.error("[link ebay] read failed", { userId, status: e.status, errors: e.errors })
    throw new UserError("eBay didn't send your listings just now. Try again in a few minutes, or reconnect eBay in Settings if it keeps happening.")
  }
  throw e
}

export type LinkChoices = { choices: LinkChoice[]; live: number; more: boolean }

/** The seller's live eBay listings that can go on this item, best match first. Reads only. */
export async function ebayListingsToLink(itemId: string): Promise<Result<LinkChoices>> {
  try {
    const id = z.uuid().parse(itemId)
    const { supabase, userId } = await requireMember()
    const item = await loadItem(supabase, id)
    const { token } = await requireUserToken(userId)
    const { listings, complete } = await fetchActiveListings(token).catch((e) => ebayDown(e, userId))
    const owner = await ownersOf(supabase, listings)
    const open = listings.flatMap((l) => {
      const o = owner(id, l)
      if (o.state === "fixed") return []
      return [{ externalId: l.externalId, url: l.url, title: l.title, priceCents: l.priceCents, photoUrl: l.photoUrl, onItem: o.state === "move" ? (o.otherTitle ?? "another item") : null }]
    })
    const choices = rankChoices(item.title, open)
    console.log("[link ebay]", JSON.stringify({ step: "choices", userId, live: listings.length, open: open.length, likely: choices.filter((c) => c.likely).length, complete }))
    return { ok: true, data: { choices: choices.slice(0, MAX_CHOICES), live: listings.length, more: !complete || choices.length > MAX_CHOICES } }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}

/** Find one listing among the seller's own live ones, which also proves it's theirs. */
async function findLive(token: string, externalId: string): Promise<{ listing: LiveListing | null; complete: boolean }> {
  let total = 1
  for (let page = 1; page <= Math.min(total, EBAY_MAX_PAGES); page++) {
    const p = await fetchActivePage(token, page)
    const listing = p.listings.find((l) => l.externalId === externalId)
    if (listing) return { listing, complete: true }
    total = p.totalPages
  }
  return { listing: null, complete: total <= EBAY_MAX_PAGES }
}

const linkSchema = z.object({ listing: z.string().max(2000), move: z.boolean().default(false) })

/**
 * "I already listed it" for eBay: put a live listing made on eBay on this item. `listing` is an item
 * number or anything with an eBay link in it. The row is the same as an imported listing's
 * (external_id, no offer_id), so sale sync, price changes and ending work the same way.
 * When the listing is on another unsold item it answers `movesFrom` first and only moves it with
 * `move`. Nothing changes on eBay.
 */
export async function linkEbayListing(
  itemId: string,
  input: z.input<typeof linkSchema>,
): Promise<Result<{ linked: true; movedFrom: string | null } | { linked: false; movesFrom: string }>> {
  try {
    const id = z.uuid().parse(itemId)
    const { listing: text, move } = linkSchema.parse(input)
    const number = ebayItemNumber(text)
    if (!number) {
      throw new UserError(
        isEbayShortLink(text)
          ? "That short eBay link doesn't show the item number. Pick the listing from the list, or type the item number from its eBay page."
          : "That doesn't look like an eBay listing. Paste its link (ebay.com/itm/…) or the item number from its eBay page.",
      )
    }
    const { supabase, userId } = await requireMember()
    const item = await loadItem(supabase, id)
    const { data: own, error: ownErr } = await supabase
      .from("marketplace_listings")
      .select("id, status, external_id, offer_id")
      .eq("item_id", id)
      .eq("marketplace", "ebay")
      .maybeSingle()
    if (ownErr) throw ownErr
    if (own && LIVE.includes(own.status)) throw new UserError("This item already has an eBay listing in FlipLedger. End that one first.")

    const { token } = await requireUserToken(userId)
    const { listing: l, complete } = await findLive(token, number).catch((e) => ebayDown(e, userId))
    if (!l) {
      throw new UserError(
        complete
          ? `Listing ${number} isn't live on the eBay account connected to FlipLedger. Check that it's still active and on that account.`
          : `Couldn't find listing ${number} in your first 5,000 eBay listings.`,
      )
    }

    const o = (await ownersOf(supabase, [l]))(id, l)
    const name = o.otherTitle ? `"${o.otherTitle}"` : "another item"
    if (o.state === "fixed") throw new UserError(`That eBay listing already belongs to ${name} in FlipLedger.`)
    if (o.state === "move" && !move) return { ok: true, data: { linked: false, movesFrom: o.otherTitle ?? "another item" } }

    // Listed through FlipLedger for this very item: keep its offer, which is how eBay lets us edit those.
    const offerId = l.sku?.toLowerCase() !== id ? null : own?.external_id === number && own.offer_id ? own.offer_id : await offerIdForListing(token, id, number)

    let moved: Record<string, unknown> | null = null
    if (o.state === "move") {
      const { data, error } = await supabase.from("marketplace_listings").delete().eq("id", o.otherRow!.id).eq("external_id", number).select("*")
      if (error) throw error
      moved = data[0] ?? null
    }
    const row = {
      status: "active",
      external_id: number,
      offer_id: offerId,
      external_url: l.url,
      price_cents: l.priceCents,
      listed_at: new Date().toISOString(),
      delisted_at: null,
      last_error: null,
      ad_rate: moved?.ad_rate ?? null,
      sync_status: "synced",
      sync_error: null,
      pending_changes: null,
      checked_at: null,
    }
    const saved = own
      ? // Only the row as it was read: one listed again meanwhile is left alone.
        await supabase.from("marketplace_listings").update(row).eq("id", own.id).eq("status", own.status).select("id")
      : await supabase.from("marketplace_listings").insert({ ...row, item_id: id, marketplace: "ebay" }).select("id")
    if (saved.error || !saved.data.length) {
      if (moved) await supabase.from("marketplace_listings").insert(moved)
      if (saved.error && saved.error.code !== "23505") throw saved.error
      throw new UserError("This item's eBay listing just changed. Reload the page and try again.")
    }
    if (item.list_price_cents == null && l.priceCents != null) {
      const { error } = await supabase.from("items").update({ list_price_cents: l.priceCents }).eq("id", id)
      if (error) throw error
    }
    console.log("[link ebay]", JSON.stringify({ step: "linked", userId, itemId: id, listing: number, moved: !!moved, relinked: !!own }))
    revalidatePath("/", "layout")
    return { ok: true, data: { linked: true, movedFrom: moved ? (o.otherTitle ?? "the other item") : null } }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}
