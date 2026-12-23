"use server"

import { revalidatePath } from "next/cache"
import { after } from "next/server"
import { z } from "zod"
import { isMember, requireMember } from "@/lib/supabase/server"
import { hasChanges, propagateToListings, type ListingChanges } from "@/lib/crosslist/edit"
import { recordSale, takeDown, type SaleOutcome } from "@/lib/crosslist/engine"
import { adapters, supabaseStore } from "@/lib/crosslist/store"
import { notifySale } from "@/lib/discord/sale-post-notify"
import { insertHaul } from "@/lib/items/haul-insert"
import type { SaleColumns } from "@/lib/items/sell"
import type { MarketplaceId } from "@/lib/marketplaces/registry"
import { getItem } from "@/lib/data"
import { UserError } from "@/lib/errors"
import { marketplace } from "@/lib/marketplaces/registry"
import { PHOTO_BUCKET, removeUnreferencedPhotos } from "@/lib/photos"
import type { Item } from "@/lib/types"
import { fail, type ActionResult } from "./result"

/** Reload one item, e.g. to restore a minimised sheet after a full page reload. */
export async function loadItem(id: string): Promise<Item | null> {
  if (!z.string().uuid().safeParse(id).success) return null
  return getItem(id)
}

const cents = z.number().int().min(0).max(100_000_000)
const platform = z.enum(["cash", "card", "mercari_depop", "ebay", "poshmark_amz", "poshmark", "depop", "facebook", "custom"])
const marketplaceId = z.enum(["ebay", "mercari", "facebook", "depop", "vinted", "poshmark", "etsy"])

const saleFields = z.object({
  salePriceCents: cents,
  buyerShippingCents: cents.default(0),
  labelCostCents: cents.default(0),
  /** Ad / promotion cost for the sale (row 355). */
  adCostCents: cents.default(0),
  feePct: z.number().min(0).max(1),
  feeFixedCents: cents.default(0),
  salesTaxCents: cents.default(0),
  platform,
  soldAt: z.string().optional(),
})

const itemSchema = z.object({
  mode: z.enum(["sold", "inventory"]),
  title: z.string().trim().max(200).optional(),
  linkUrl: z.string().trim().max(1000).optional(),
  store: z.string().trim().max(100).optional(),
  costCents: cents,
  quantity: z.number().int().min(1).max(100_000),
  returnable: z.boolean().default(false),
  returnDeadline: z.string().nullable().optional(),
  purchasedAt: z.string().optional(),
  sale: saleFields.optional(),
  photoPaths: z.array(z.string().max(200)).max(12).default([]),
  /** Listing description; left alone when not sent. */
  description: z.string().trim().max(5000).optional(),
  /** Asking price for a new inventory item (from Scan to Comp's estimate). */
  listPriceCents: cents.nullable().optional(),
})
export type ItemInput = z.input<typeof itemSchema>

function saleColumns(s: z.output<typeof saleFields>): SaleColumns {
  return {
    sale_price_cents: s.salePriceCents,
    buyer_shipping_cents: s.buyerShippingCents,
    label_cost_cents: s.labelCostCents,
    ad_cost_cents: s.adCostCents,
    fee_pct: s.feePct,
    fee_fixed_cents: s.feeFixedCents,
    sales_tax_cents: s.salesTaxCents,
    platform: s.platform,
    sold_at: soldAtIso(s.soldAt),
  }
}

/** The sale's timestamp: now when not sent. A picked day (row 270) can't be in the future. */
function soldAtIso(soldAt: string | undefined, now = new Date()): string {
  if (!soldAt) return now.toISOString()
  const t = new Date(soldAt)
  if (Number.isNaN(t.getTime())) throw new UserError("Pick the date it sold.")
  // A day of slack for time zones: a seller ahead of UTC can pick "today" before the server's today.
  if (t.getTime() > now.getTime() + 86_400_000) throw new UserError("The sold date can't be in the future.")
  return t.toISOString()
}

function baseColumns(i: z.output<typeof itemSchema>) {
  return {
    title: i.title || null,
    link_url: i.linkUrl || null,
    store: i.store || null,
    cost_cents: i.costCents,
    quantity: i.quantity,
    returnable: i.returnable,
    return_deadline: i.returnable ? i.returnDeadline || null : null,
    photo_paths: i.photoPaths,
    ...(i.description !== undefined ? { description: i.description || null } : {}),
    ...(i.listPriceCents ? { list_price_cents: i.listPriceCents } : {}),
    ...(i.purchasedAt ? { purchased_at: new Date(i.purchasedAt).toISOString() } : {}),
  }
}

function done(): ActionResult {
  revalidatePath("/", "layout")
  return { ok: true }
}

export async function createItem(input: ItemInput): Promise<ActionResult> {
  try {
    const i = itemSchema.parse(input)
    if (i.mode === "sold" && !i.sale) throw new UserError("Enter the sale details.")
    const { supabase } = await requireMember()
    // A sale logged here isn't tied to a marketplace order, so it counts as handed over (like
    // "Somewhere else" in markSold) and stays out of Orders → To ship.
    const sale = i.mode === "sold" && i.sale ? saleColumns(i.sale) : null
    const { data: created, error } = await supabase
      .from("items")
      .insert({
        ...baseColumns(i),
        status: i.mode,
        ...(sale ? { ...sale, shipped_at: sale.sold_at } : {}),
      })
      .select("id")
      .single()
    if (error) throw error
    // Opt-in post to the FlipLedger Discord, after the response; it can't fail the sale.
    if (sale) after(() => notifySale(created.id, "manual"))
    return done()
  } catch (e) {
    return fail(e)
  }
}

export async function updateItem(id: string, input: ItemInput): Promise<ActionResult> {
  try {
    const i = itemSchema.parse(input)
    const { supabase } = await requireMember()
    const { data: before } = await supabase.from("items").select("photo_paths, cost_unknown, title, description, quantity, status, sold_at, shipped_at").eq("id", id).single()
    const sale = i.sale ? saleColumns(i.sale) : null
    // A hand-logged sale counts as handed over the day it sold (shipped_at = sold_at), so moving the
    // sold date (row 270) moves that too. A real ship date is left alone.
    const at = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN)
    const movesHandover = !!sale && at(before?.shipped_at) === at(before?.sold_at) && at(sale.sold_at) !== at(before?.sold_at)
    const { error } = await supabase
      .from("items")
      .update({
        ...baseColumns(i),
        ...(sale ?? {}),
        ...(movesHandover ? { shipped_at: sale!.sold_at } : {}),
        // An imported item's cost stays "unknown" until the seller enters one.
        cost_unknown: !!before?.cost_unknown && i.costCents === 0,
      })
      .eq("id", id)
    if (error) throw error
    const oldPhotos = (before?.photo_paths as string[] | undefined) ?? []
    // Edit once, update everywhere: title, description, quantity and photo changes go to the live listings.
    if (before?.status === "inventory" && i.mode === "inventory") {
      const changes: ListingChanges = {}
      if (i.title && i.title !== before.title) changes.title = i.title
      if (i.description && i.description !== before.description) changes.description = i.description
      if (i.quantity !== before.quantity) changes.quantity = i.quantity
      if (i.photoPaths.length && i.photoPaths.join() !== oldPhotos.join()) changes.photoPaths = i.photoPaths
      if (hasChanges(changes)) await propagateToListings(supabase, id, changes, { canUseApi: await isMember() })
    }
    const dropped = oldPhotos.filter((p) => !i.photoPaths.includes(p))
    await removeUnreferencedPhotos(supabase, dropped)
    return done()
  } catch (e) {
    return fail(e)
  }
}

/**
 * Enter what the seller paid for an item whose cost was unknown (imported, or a sale of
 * something listed straight on eBay/Mercari). Per unit; $0 is allowed and clears the flag.
 */
export async function setItemCost(id: string, costCents: number): Promise<ActionResult> {
  try {
    const itemId = z.string().uuid().parse(id)
    const cost = cents.parse(costCents)
    const { supabase } = await requireMember()
    const { data, error } = await supabase.from("items").update({ cost_cents: cost, cost_unknown: false }).eq("id", itemId).select("id")
    if (error) throw error
    if (!data?.length) throw new UserError("This item isn't there any more. Refresh and try again.")
    return done()
  } catch (e) {
    return fail(e)
  }
}

/** Sell some or all units of an inventory lot, then take it down on the other marketplaces. */
export async function markSold(
  id: string,
  input: { quantity: number; soldOn?: MarketplaceId | null } & z.input<typeof saleFields>,
): Promise<ActionResult & { outcome?: SaleOutcome }> {
  try {
    const qty = z.number().int().min(1).parse(input.quantity)
    const soldOn = marketplaceId.nullable().optional().parse(input.soldOn)
    const sale = saleColumns(saleFields.parse(input))
    // No marketplace picked: sold in person, so there's nothing to ship.
    if (!soldOn) sale.shipped_at = sale.sold_at
    const { supabase } = await requireMember()
    const outcome = await recordSale(supabaseStore(supabase), adapters, { itemId: id, qty, sale, soldOn })
    after(() => notifySale(outcome.soldItemId, "manual"))
    revalidatePath("/", "layout")
    return { ok: true, outcome }
  } catch (e) {
    return fail(e)
  }
}

/** Mark a sold item shipped (or undo it). */
export async function markShipped(id: string, shipped: boolean): Promise<ActionResult> {
  try {
    const itemId = z.string().uuid().parse(id)
    const { supabase } = await requireMember()
    const { error } = await supabase
      .from("items")
      .update({ shipped_at: shipped ? new Date().toISOString() : null })
      .eq("id", itemId)
      .eq("status", "sold")
    if (error) throw error
    return done()
  } catch (e) {
    return fail(e)
  }
}

export async function deleteItem(id: string): Promise<ActionResult> {
  try {
    const { supabase } = await requireMember()
    // Listings cascade-delete with the item, so end any live API listing first.
    const down = await takeDown(supabaseStore(supabase), adapters, id)
    if (down.failed.length) throw new UserError(`Couldn't end the ${marketplace(down.failed[0].marketplace).label} listing, so the item wasn't deleted. ${down.failed[0].error}`)
    const { data: gone, error } = await supabase.from("items").delete().eq("id", id).select("photo_paths").single()
    if (error) throw error
    await removeUnreferencedPhotos(supabase, (gone.photo_paths as string[]) ?? [])
    return done()
  } catch (e) {
    return fail(e)
  }
}

const haulSchema = z.object({
  title: z.string().trim().max(200).optional(),
  store: z.string().trim().max(100).optional(),
  totalCents: cents,
  purchasedAt: z.string().optional(),
  returnable: z.boolean().default(false),
  returnDeadline: z.string().nullable().optional(),
  splitMode: z.enum(["even", "value"]).default("value"),
  receiptPath: z.string().max(200).regex(/^[0-9a-f-]+\/[0-9a-f-]+\.jpg$/).nullable().optional(),
  lines: z
    .array(
      z.object({
        title: z.string().trim().min(1, "Every haul item needs a name").max(200),
        quantity: z.number().int().min(1),
        estValueCents: cents.default(0),
      }),
    )
    .min(1, "Add at least one item"),
})
export type HaulInput = z.input<typeof haulSchema>

export async function createHaul(input: HaulInput): Promise<ActionResult> {
  try {
    const h = haulSchema.parse(input)
    const { supabase, userId } = await requireMember()
    if (h.receiptPath && !h.receiptPath.startsWith(`${userId}/`)) throw new Error("Receipt photo belongs to another user")
    await insertHaul(supabase, {
      title: h.title || null,
      store: h.store || null,
      totalCents: h.totalCents,
      purchasedAt: h.purchasedAt ? new Date(h.purchasedAt).toISOString() : new Date().toISOString(),
      returnable: h.returnable,
      returnDeadline: h.returnDeadline || null,
      splitMode: h.splitMode,
      receiptPath: h.receiptPath ?? null,
      lines: h.lines,
    })
    return done()
  } catch (e) {
    return fail(e)
  }
}

const receiptPath = z.string().max(200).regex(/^[0-9a-f-]+\/[0-9a-f-]+\.jpg$/)

const haulEditSchema = z.object({
  id: z.string().uuid(),
  title: z.string().trim().max(200),
  store: z.string().trim().max(100),
  /** Only sent when the date changed. */
  purchasedAt: z.string().datetime().optional(),
  /** undefined keeps the receipt, null removes it, a path replaces it. */
  receiptPath: receiptPath.nullable().optional(),
})
export type HaulEditInput = z.input<typeof haulEditSchema>

/**
 * Edit a lot's name, store, date and receipt. The store and date were copied onto the lot's items when it
 * was logged, so items that still have the lot's old value follow the change; items edited since keep theirs.
 */
export async function updateHaul(input: HaulEditInput): Promise<ActionResult> {
  try {
    const h = haulEditSchema.parse(input)
    const { supabase, userId } = await requireMember()
    if (h.receiptPath && !h.receiptPath.startsWith(`${userId}/`)) throw new Error("Receipt photo belongs to another user")
    const { data: old, error: readErr } = await supabase
      .from("hauls")
      .select("store, purchased_at, receipt_path")
      .eq("id", h.id)
      .maybeSingle<{ store: string | null; purchased_at: string; receipt_path: string | null }>()
    if (readErr) throw readErr
    if (!old) throw new UserError("That lot is gone. Refresh and try again.")

    const store = h.store || null
    const { error } = await supabase
      .from("hauls")
      .update({
        title: h.title || null,
        store,
        ...(h.purchasedAt ? { purchased_at: h.purchasedAt } : {}),
        ...(h.receiptPath !== undefined ? { receipt_path: h.receiptPath } : {}),
      })
      .eq("id", h.id)
    if (error) throw error

    if (store !== old.store) {
      const q = supabase.from("items").update({ store }).eq("haul_id", h.id)
      const { error: e } = old.store === null ? await q.is("store", null) : await q.eq("store", old.store)
      if (e) throw e
    }
    if (h.purchasedAt && h.purchasedAt !== old.purchased_at) {
      const { error: e } = await supabase
        .from("items")
        .update({ purchased_at: h.purchasedAt })
        .eq("haul_id", h.id)
        .eq("purchased_at", old.purchased_at)
      if (e) throw e
    }
    // The old receipt file belongs to this lot only.
    if (h.receiptPath !== undefined && old.receipt_path && old.receipt_path !== h.receiptPath) {
      await supabase.storage.from(PHOTO_BUCKET).remove([old.receipt_path])
    }
    return done()
  } catch (e) {
    return fail(e)
  }
}

/** Delete a lot. Its items stay, with their costs; they're just no longer grouped (`haul_id` is set null). */
export async function deleteHaul(id: string): Promise<ActionResult> {
  try {
    const haulId = z.string().uuid().parse(id)
    const { supabase } = await requireMember()
    const { data: gone, error } = await supabase
      .from("hauls")
      .delete()
      .eq("id", haulId)
      .select("receipt_path")
      .maybeSingle<{ receipt_path: string | null }>()
    if (error) throw error
    if (gone?.receipt_path) await supabase.storage.from(PHOTO_BUCKET).remove([gone.receipt_path])
    return done()
  } catch (e) {
    return fail(e)
  }
}
