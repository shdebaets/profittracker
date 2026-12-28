import "server-only"
import type { SupabaseClient } from "@supabase/supabase-js"
import { recordSale } from "@/lib/crosslist/engine"
import { sendDelistPush } from "@/lib/crosslist/send-delist-push"
import { notifySale } from "@/lib/discord/sale-post-notify"
import { adapters, supabaseStore } from "@/lib/crosslist/store"
import { fetchOrders, fetchOrdersByIds } from "./adapter"
import { adFeeCents, lineFeeColumns, ordersToSales, type EbaySaleLine } from "./mapping"
import { getUserToken } from "./oauth"
import { ebaySoldItem, isItemId } from "@/lib/sales/untracked"
import { UserError } from "@/lib/errors"
import { allRows } from "@/lib/supabase/all-rows"
import { DUPLICATE_WINDOW_DAYS, historySince, planEbayHistory, type HistoryPlan } from "./history"

const OVERLAP_MS = 15 * 60_000

/**
 * Pull new eBay orders for one user and turn each line into a sale. A line for one of
 * the user's items sells it (ending its other listings); any other line (listed straight
 * on eBay) becomes a new sold item with an unknown cost. Idempotent: processed lines are
 * recorded in marketplace_sales (claimed before processing so concurrent syncs can't
 * double-count). Runs on the admin client, so every query is scoped to userId.
 */
export async function syncEbaySales(admin: SupabaseClient, userId: string) {
  const auth = await getUserToken(userId, admin)
  if (!auth) return { sales: 0 }
  const { token, account } = auth
  const startedAt = new Date()
  const since = new Date(new Date(account.last_synced_at ?? account.created_at).getTime() - OVERLAP_MS)

  const lines = ordersToSales(await fetchOrders(token, since))
  const noFee = lines.filter((l) => l.feeMissing)
  if (noFee.length) console.warn("[ebay fee] order had no fee yet; saved an estimate", { userId, orders: [...new Set(noFee.map((l) => l.orderId))] })
  let sales = 0
  for (const line of lines) {
    const { data: bySku } = isItemId(line.sku)
      ? await admin.from("items").select("id, user_id, status, title").eq("id", line.sku).eq("user_id", userId).maybeSingle()
      : { data: null }
    const item = bySku ?? (await importedItemFor(admin, userId, line.listingId))
    if (!item) {
      const created = await recordUntrackedLine(admin, userId, line)
      if (created) {
        sales++
        await notifySale(created, "sync") // opt-in Discord post; never throws
      }
      continue
    }

    const { error: claimErr } = await admin.from("marketplace_sales").insert({
      marketplace: "ebay",
      external_line_id: line.lineItemId,
      ...saleDetails(line),
      user_id: userId,
      item_id: item.id,
      // What the buyer paid, so Smart Offers can credit an offer with the real sale.
      sale_cents: line.salePriceCents,
      quantity: line.quantity,
      sold_at: new Date(line.soldAt).toISOString(),
    })
    if (claimErr) continue // already processed (unique violation)

    if (item.status !== "inventory") continue // user already marked it sold by hand
    try {
      // eBay's order fee doesn't include Promoted Listings, so our estimate for promoted listings is
      // saved as the sale's ad cost (row 355; before Dec 2026 it was added to the fee).
      const { data: listing } = await admin
        .from("marketplace_listings")
        .select("ad_rate")
        .eq("item_id", item.id)
        .eq("marketplace", "ebay")
        .maybeSingle()
      const adFee = adFeeCents(listing?.ad_rate == null ? null : Number(listing.ad_rate), line)
      const outcome = await recordSale(supabaseStore(admin), adapters, {
        itemId: item.id,
        qty: line.quantity,
        soldOn: "ebay",
        sale: {
          sale_price_cents: line.salePriceCents,
          buyer_shipping_cents: line.buyerShippingCents,
          label_cost_cents: 0,
          ...lineFeeColumns(line),
          ad_cost_cents: adFee,
          sales_tax_cents: line.salesTaxCents,
          platform: "ebay",
          sold_at: new Date(line.soldAt).toISOString(),
        },
      })
      // Row 258: listings left to take down (or that failed to end) get a push right away.
      await sendDelistPush(admin, userId, { itemId: item.id, title: item.title, soldOn: "ebay", outcome })
      // A partial sale made a new sold row; point the sale at it so Orders shows the buyer.
      if (outcome.soldItemId && outcome.soldItemId !== item.id) {
        await admin
          .from("marketplace_sales")
          .update({ item_id: outcome.soldItemId })
          .eq("marketplace", "ebay")
          .eq("external_line_id", line.lineItemId)
          .eq("user_id", userId)
      }
      sales++
      await notifySale(outcome.soldItemId ?? item.id, "sync") // opt-in Discord post; never throws
    } catch (e) {
      // Release the claim so the next sync retries this line.
      await admin.from("marketplace_sales").delete().eq("marketplace", "ebay").eq("external_line_id", line.lineItemId).eq("user_id", userId)
      console.error("eBay sale sync failed", line, e)
    }
  }

  try {
    await refreshShipping(admin, userId, token)
  } catch (e) {
    console.error("eBay shipping refresh failed", e)
  }
  try {
    await fillPendingEbayFees(admin, userId, token)
  } catch (e) {
    console.error("[ebay fee] pending fee refresh failed", e)
  }

  await admin.from("marketplace_accounts").update({ last_synced_at: startedAt.toISOString() }).eq("id", account.id)
  return { sales }
}

/**
 * The item an imported eBay listing (made on ebay.com, brought in by Import listings, row 269)
 * belongs to. Its sale lines carry the seller's own SKU or none, so they're matched by eBay's
 * item number instead; without this they'd become a second, sold copy of the item.
 */
async function importedItemFor(admin: SupabaseClient, userId: string, listingId: string | null) {
  if (!listingId) return null
  const { data, error } = await admin
    .from("marketplace_listings")
    .select("item_id, items!inner(id, user_id, status, title)")
    .eq("marketplace", "ebay")
    .eq("external_id", listingId)
    .eq("user_id", userId)
    .eq("items.user_id", userId)
    .limit(1)
  if (error) throw error
  const row = data?.[0] as unknown as { items: { id: string; user_id: string; status: string; title: string | null } } | undefined
  return row?.items ?? null
}

/** A sale of something not listed through FlipLedger: a new sold item, cost to be added. Returns its id, or null. */
export async function recordUntrackedLine(admin: SupabaseClient, userId: string, line: EbaySaleLine): Promise<string | null> {
  const { error: claimErr } = await admin.from("marketplace_sales").insert({
    marketplace: "ebay",
    external_line_id: line.lineItemId,
    ...saleDetails(line),
    user_id: userId,
    item_id: null,
  })
  if (claimErr) return null // already processed (unique violation)
  try {
    const { data: created, error } = await admin.from("items").insert(ebaySoldItem(line, userId)).select("id").single()
    if (error) throw error
    await admin
      .from("marketplace_sales")
      .update({ item_id: created.id })
      .eq("marketplace", "ebay")
      .eq("external_line_id", line.lineItemId)
      .eq("user_id", userId)
    return created.id as string
  } catch (e) {
    await admin.from("marketplace_sales").delete().eq("marketplace", "ebay").eq("external_line_id", line.lineItemId).eq("user_id", userId)
    console.error("eBay sale sync failed (untracked item)", line, e)
    return null
  }
}

const saleDetails = (line: EbaySaleLine) => ({
  // Saved with an estimated fee; fillPendingEbayFees swaps in eBay's exact fee later (row 368).
  fee_pending: !!line.feeMissing,
  external_order_id: line.orderId,
  buyer: line.buyer,
  ship_by: line.shipBy,
  order_status: line.fulfillment,
})

const SHIPPING_WINDOW_MS = 60 * 24 * 60 * 60_000

/**
 * Orders only come back from fetchOrders once (by creation date), so recent eBay sales that
 * haven't shipped are re-read by ID. When eBay says FULFILLED, the item counts as shipped.
 */
async function refreshShipping(admin: SupabaseClient, userId: string, token: string) {
  const { data, error } = await admin
    .from("marketplace_sales")
    .select("external_order_id, item_id, items!inner(shipped_at)")
    .eq("marketplace", "ebay")
    .eq("user_id", userId)
    .not("external_order_id", "is", null)
    .gte("created_at", new Date(Date.now() - SHIPPING_WINDOW_MS).toISOString())
    .is("items.shipped_at", null)
    .limit(200)
  if (error) throw error
  const open = (data ?? []) as { external_order_id: string; item_id: string }[]
  if (!open.length) return

  const orders = await fetchOrdersByIds(token, [...new Set(open.map((r) => r.external_order_id))])
  for (const o of orders) {
    if (!o.orderFulfillmentStatus) continue
    await admin
      .from("marketplace_sales")
      .update({ order_status: o.orderFulfillmentStatus })
      .eq("marketplace", "ebay")
      .eq("user_id", userId)
      .eq("external_order_id", o.orderId)
    if (o.orderFulfillmentStatus !== "FULFILLED") continue
    const itemIds = open.filter((r) => r.external_order_id === o.orderId).map((r) => r.item_id)
    await admin.from("items").update({ shipped_at: new Date().toISOString() }).in("id", itemIds).eq("user_id", userId).is("shipped_at", null)
  }
}

/**
 * Sales saved while eBay's order had no fee yet carry an estimate (row 368). Re-read those orders
 * by ID; once eBay gives the fee, replace the estimate with the exact fee, but only on a row that
 * still holds the estimate (a seller who changed the fee keeps theirs). Then clear the flag.
 */
export async function fillPendingEbayFees(admin: SupabaseClient, userId: string, token: string) {
  const { data, error } = await admin
    .from("marketplace_sales")
    .select("external_order_id, external_line_id, item_id")
    .eq("marketplace", "ebay")
    .eq("user_id", userId)
    .eq("fee_pending", true)
    .not("external_order_id", "is", null)
    .gte("created_at", new Date(Date.now() - SHIPPING_WINDOW_MS).toISOString())
    .limit(200)
  if (error) throw error
  const pending = (data ?? []) as { external_order_id: string; external_line_id: string; item_id: string | null }[]
  if (!pending.length) return

  const lines = ordersToSales(await fetchOrdersByIds(token, [...new Set(pending.map((r) => r.external_order_id))]))
  let filled = 0
  for (const line of lines) {
    if (line.feeMissing) continue // eBay still has no fee for this order; try again next sync
    const row = pending.find((r) => r.external_line_id === line.lineItemId)
    if (!row) continue
    if (row.item_id) {
      const est = lineFeeColumns({ ...line, feeMissing: true })
      const { data: updated, error: upErr } = await admin
        .from("items")
        .update({ fee_pct: 0, fee_fixed_cents: line.feeCents })
        .eq("id", row.item_id)
        .eq("user_id", userId)
        .eq("fee_pct", est.fee_pct)
        .eq("fee_fixed_cents", est.fee_fixed_cents)
        .select("id")
      if (upErr) throw upErr
      if (updated?.length) filled++
    }
    await admin
      .from("marketplace_sales")
      .update({ fee_pending: false })
      .eq("marketplace", "ebay")
      .eq("user_id", userId)
      .eq("external_line_id", line.lineItemId)
  }
  console.log("[ebay fee] pending fees checked", { userId, pending: pending.length, filled })
}

/**
 * What importing the last ~90 days of eBay sales would do (tracker row 81). Reads eBay and the
 * seller's own rows; writes nothing. Runs on the admin client, so every query is scoped to userId.
 */
export async function planEbayHistoryFor(admin: SupabaseClient, userId: string): Promise<{ since: Date; plan: HistoryPlan; found: number }> {
  const auth = await getUserToken(userId, admin)
  if (!auth) throw new UserError("Connect eBay first in Settings → Marketplaces.")
  const since = historySince()
  const lines = ordersToSales(await fetchOrders(auth.token, since))

  const recorded: string[] = []
  const ids = lines.map((l) => l.lineItemId)
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await admin
      .from("marketplace_sales")
      .select("external_line_id")
      .eq("marketplace", "ebay")
      .eq("user_id", userId)
      .in("external_line_id", ids.slice(i, i + 200))
    if (error) throw error
    recorded.push(...(data ?? []).map((r) => r.external_line_id as string))
  }

  // Sold items the seller logged by hand: not linked from any marketplace_sales row.
  const sold = await allRows(() =>
    admin
      .from("items")
      .select("id, sale_price_cents, sold_at, sales:marketplace_sales(item_id)")
      .eq("user_id", userId)
      .eq("status", "sold")
      .gte("sold_at", new Date(since.getTime() - DUPLICATE_WINDOW_DAYS * 86_400_000).toISOString()),
  )
  const handSales = sold.filter((r) => !r.sales.length)

  return { since, plan: planEbayHistory(lines, { recorded, handSales }), found: new Set(ids).size }
}
