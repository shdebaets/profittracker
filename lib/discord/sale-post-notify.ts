import "server-only"
import { createAdminClient } from "@/lib/supabase/admin"
import { PHOTO_BUCKET } from "@/lib/photos"
import { saleWebhookUrl, type SaleSource, type SalePostItem } from "./sale-post"
import { postSale, type SalePostDeps, type SalePostResult } from "./sale-post-run"

/** Discord takes up to 10 MB a message on servers without boosts; our photos are ~0.3 MB JPEGs. */
const MAX_PHOTO_BYTES = 8 * 1024 * 1024

const ITEM_COLUMNS =
  "id, user_id, status, title, quantity, cost_cents, cost_unknown, sale_price_cents, buyer_shipping_cents, label_cost_cents, ad_cost_cents, fee_pct, fee_fixed_cents, refund_cents, buyer_returned_at, sold_at, sold_on, platform, photo_paths"

/** The Supabase side of a sale post. Service role, so every query is scoped to the item's own seller. */
function supabaseDeps(): SalePostDeps {
  const admin = createAdminClient()
  return {
    webhookUrl: saleWebhookUrl(),
    async loadItem(id) {
      const { data, error } = await admin.from("items").select(ITEM_COLUMNS).eq("id", id).maybeSingle()
      if (error) throw error
      return (data as SalePostItem | null) ?? null
    },
    async loadPrefs(userId) {
      const { data, error } = await admin
        .from("settings")
        .select("discord_sales, discord_sales_profit, discord_sales_since")
        .eq("user_id", userId)
        .maybeSingle()
      if (error) throw error
      return { on: !!data?.discord_sales, showProfit: !!data?.discord_sales_profit, since: data?.discord_sales_since ?? null }
    },
    async claim(itemId, userId) {
      const { error } = await admin.from("discord_sale_posts").insert({ item_id: itemId, user_id: userId })
      if (!error) return true
      if (error.code === "23505") return false // already claimed
      throw error
    },
    async countToday(userId, itemId) {
      const { data: mine, error: e1 } = await admin.from("discord_sale_posts").select("created_at").eq("item_id", itemId).single()
      if (e1) throw e1
      const { count, error } = await admin
        .from("discord_sale_posts")
        .select("item_id", { count: "exact", head: true })
        .eq("user_id", userId)
        .in("status", ["pending", "posted"])
        .gte("created_at", new Date(Date.now() - 86_400_000).toISOString())
        .lte("created_at", mine.created_at)
      if (error) throw error
      return count ?? 0
    },
    async setStatus(itemId, status, error) {
      await admin
        .from("discord_sale_posts")
        .update({ status, error: error ?? null, ...(status === "posted" ? { posted_at: new Date().toISOString() } : {}) })
        .eq("item_id", itemId)
    },
    async displayName(userId) {
      const { data } = await admin.from("leaderboard_profiles").select("display_name").eq("user_id", userId).maybeSingle()
      return data?.display_name ?? null
    },
    async photo(path) {
      const { data, error } = await admin.storage.from(PHOTO_BUCKET).download(path)
      if (error || !data || data.size > MAX_PHOTO_BYTES) return null
      return new Blob([await data.arrayBuffer()], { type: "image/jpeg" })
    },
    async send(url, form) {
      const res = await fetch(url, { method: "POST", body: form, signal: AbortSignal.timeout(10_000) })
      return res.status
    },
  }
}

/**
 * Post a just-recorded sale to the FlipLedger Discord if its seller opted in. Never throws and
 * does nothing when DISCORD_FLIPLEDGER_SUCCESS_WEBHOOK_URL is unset. Call it after the sale is
 * saved (from a server action, inside `after()`), never before.
 */
export async function notifySale(soldItemId: string | null | undefined, source: SaleSource): Promise<SalePostResult | null> {
  if (!soldItemId || !saleWebhookUrl()) return null
  try {
    return await postSale(supabaseDeps(), soldItemId, source)
  } catch {
    return "failed"
  }
}
