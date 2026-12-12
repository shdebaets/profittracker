"use server"

import type { SupabaseClient } from "@supabase/supabase-js"
import { revalidatePath } from "next/cache"
import { z } from "zod"
import { propagateToListings } from "@/lib/crosslist/edit"
import { reportError, UserError } from "@/lib/errors"
import { applyStep, listingsToReprice, listingsToUndo, REPRICE_BATCH, REPRICE_MAX, undoStep, type RepriceRecord } from "@/lib/reprice"
import { soldMedians } from "@/lib/sold-medians"
import { isMember, requireMember } from "@/lib/supabase/server"
import type { Item, Listing } from "@/lib/types"
import { fail, type ActionResult } from "./result"

const cents = z.number().int().min(0).max(1_000_000_000)

/** What happened to one item. "failed": saved here, but a listing didn't take it (or nothing was saved, see error). */
export type RepriceItemResult = {
  id: string
  status: "done" | "failed" | "sold" | "changed"
  /** Listings updated by the API. */
  synced: number
  /** Listings the seller still has to save on the site. */
  pending: number
  error?: string
}
export type RepriceBatchResult = { ok: true; results: RepriceItemResult[] } | { ok: false; error: string }

const ITEM_WITH_LISTINGS = "id, status, list_price_cents, listings:marketplace_listings(id, status, price_cents, sync_status, pending_changes)"
type Loaded = Pick<Item, "id" | "status" | "list_price_cents" | "listings">

/** Set one price per listing and add up how it went. */
async function pushPrices(supabase: SupabaseClient, itemId: string, prices: { id: string; priceCents: number }[], canUseApi: boolean) {
  const r = { synced: 0, pending: 0, error: undefined as string | undefined }
  for (const p of prices) {
    for (const o of await propagateToListings(supabase, itemId, { priceCents: p.priceCents }, { canUseApi, listingId: p.id })) {
      if (o.status === "synced") r.synced++
      else if (o.status === "pending") r.pending++
      else r.error = o.error ?? "eBay didn't accept the new price."
    }
  }
  return r
}

const batchSchema = z.object({
  runId: z.uuid(),
  items: z.array(z.object({ id: z.uuid(), from: cents.nullable(), to: cents.min(99) })).min(1).max(REPRICE_BATCH),
})

/**
 * Part of a bulk reprice: the exact prices the seller approved in the preview. An item whose price
 * isn't what the preview showed is left alone. Safe to send again (Retry): the run's saved rows
 * stop a second change, and only listings still without the price are sent.
 * Doesn't revalidate; the panel refreshes once at the end of the run.
 */
export async function repriceBatch(input: z.input<typeof batchSchema>): Promise<RepriceBatchResult> {
  try {
    const { runId, items: wanted } = batchSchema.parse(input)
    const { supabase } = await requireMember()
    const canUseApi = await isMember()
    const ids = wanted.map((w) => w.id)
    const [items, done] = await Promise.all([
      supabase.from("items").select(ITEM_WITH_LISTINGS).in("id", ids),
      supabase.from("reprice_changes").select("item_id").eq("run_id", runId).in("item_id", ids),
    ])
    if (items.error) throw items.error
    if (done.error) throw done.error
    const inRun = new Set(done.data.map((d) => d.item_id as string))
    const results: RepriceItemResult[] = []
    for (const w of wanted) {
      const none = { id: w.id, synced: 0, pending: 0 }
      const item = (items.data as unknown as Loaded[]).find((i) => i.id === w.id)
      const step = item ? applyStep(item, w, inRun.has(w.id)) : "changed"
      if (!item || step === "sold" || step === "changed") {
        results.push({ ...none, status: step === "sold" ? "sold" : "changed" })
        continue
      }
      try {
        if (step === "apply") {
          // The old prices are saved first, so whatever happens next can be undone.
          const { error } = await supabase.from("reprice_changes").upsert(
            {
              run_id: runId, item_id: w.id, from_cents: w.from, to_cents: w.to, list_price_before: item.list_price_cents,
              listings_before: item.listings.filter((l) => l.status === "active").map((l) => ({ id: l.id, priceCents: l.price_cents })),
            },
            { onConflict: "user_id,run_id,item_id", ignoreDuplicates: true },
          )
          if (error) throw error
          const { error: upErr } = await supabase.from("items").update({ list_price_cents: w.to }).eq("id", w.id)
          if (upErr) throw upErr
        }
        const r = await pushPrices(supabase, w.id, listingsToReprice(item, w.to).map((id) => ({ id, priceCents: w.to })), canUseApi)
        results.push({ id: w.id, status: r.error ? "failed" : "done", ...r })
      } catch (e) {
        // One bad item doesn't stop the rest of the batch.
        results.push({ ...none, status: "failed", error: reportError(e, "reprice") })
      }
    }
    return { ok: true, results }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}

const undoSchema = z.object({ runId: z.uuid(), itemIds: z.array(z.uuid()).min(1).max(REPRICE_BATCH) })

/** Put back the prices from before a run. Items sold or re-priced since are left alone. Safe to send again. */
export async function undoRepriceBatch(input: z.input<typeof undoSchema>): Promise<RepriceBatchResult> {
  try {
    const { runId, itemIds } = undoSchema.parse(input)
    const { supabase } = await requireMember()
    const canUseApi = await isMember()
    const [items, rows] = await Promise.all([
      supabase.from("items").select(ITEM_WITH_LISTINGS).in("id", itemIds),
      supabase.from("reprice_changes").select("id, item_id, from_cents, to_cents, list_price_before, listings_before").eq("run_id", runId).in("item_id", itemIds),
    ])
    if (items.error) throw items.error
    if (rows.error) throw rows.error
    // An item this run never got to save has nothing to put back.
    const saved = new Set(rows.data.map((r) => r.item_id as string))
    const results: RepriceItemResult[] = itemIds.filter((id) => !saved.has(id)).map((id) => ({ id, status: "done", synced: 0, pending: 0 }))
    for (const row of rows.data as (RepriceRecord & { id: string })[]) {
      const none = { id: row.item_id, synced: 0, pending: 0 }
      try {
        const item = (items.data as unknown as Loaded[]).find((i) => i.id === row.item_id)
        const step = item ? undoStep(item, row) : "changed"
        let result: RepriceItemResult = { ...none, status: step === "sold" ? "sold" : "changed" }
        if (item && step === "undo") {
          // Listings first: if this stops halfway, the item still counts as part of the run and Undo can finish it.
          const r = await pushPrices(supabase, item.id, listingsToUndo(item, row), canUseApi)
          const { error } = await supabase.from("items").update({ list_price_cents: row.list_price_before }).eq("id", item.id)
          if (error) throw error
          result = { id: item.id, status: r.error ? "failed" : "done", ...r }
        }
        const { error } = await supabase.from("reprice_changes").update({ undone_at: new Date().toISOString() }).eq("id", row.id)
        if (error) throw error
        results.push(result)
      } catch (e) {
        results.push({ ...none, status: "failed", error: reportError(e, "undo reprice") })
      }
    }
    return { ok: true, results }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}

export type SuggestResult = { ok: true; prices: Record<string, number> } | { ok: false; error: string }

/** The reprice panel's "Suggested" prices: each item's recent sold median, where one is on file. */
export async function suggestPrices(itemIds: string[]): Promise<SuggestResult> {
  try {
    const ids = z.array(z.uuid()).min(1).max(REPRICE_MAX).parse(itemIds)
    const { supabase, userId } = await requireMember()
    const { data, error } = await supabase.from("items").select("id, title").in("id", ids).eq("status", "inventory")
    if (error) throw error
    return { ok: true, prices: Object.fromEntries(await soldMedians(supabase, data ?? [], userId)) }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}

/** Try a failed eBay update again (or re-push pending changes). */
export async function retryListingSync(listingId: string): Promise<ActionResult> {
  try {
    const id = z.uuid().parse(listingId)
    const { supabase } = await requireMember()
    const { data, error } = await supabase.from("marketplace_listings").select("*").eq("id", id).single()
    if (error) throw error
    const l = data as Listing
    // Only this listing: re-running the whole item would re-send changes to listings that are fine.
    const out = (await propagateToListings(supabase, l.item_id, l.pending_changes ?? {}, { canUseApi: await isMember(), listingId: l.id }))
      .find((o) => o.listingId === l.id)
    revalidatePath("/", "layout")
    if (out?.status === "failed") throw new UserError(out.error ?? "eBay still didn't accept the change.")
    return { ok: true }
  } catch (e) {
    return fail(e)
  }
}

/** The seller (or the extension) made the pending changes on the site. */
export async function markListingSynced(listingId: string): Promise<ActionResult> {
  try {
    const id = z.uuid().parse(listingId)
    const { supabase } = await requireMember()
    const { error } = await supabase
      .from("marketplace_listings")
      .update({ sync_status: "synced", sync_error: null, pending_changes: null })
      .eq("id", id)
    if (error) throw error
    revalidatePath("/", "layout")
    return { ok: true }
  } catch (e) {
    return fail(e)
  }
}
