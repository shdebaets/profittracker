// Opt-in sale posts to the FlipLedger Discord success channel (UncFlips, Dec 23 2026).
// Pure: the rules and the message. Posting and storage are in ./sale-post-run.ts.
import { formatCents } from "@/lib/money"
import { calcSale } from "@/lib/profit"
import { marketplace, type MarketplaceId } from "@/lib/marketplaces/registry"
import type { Platform } from "@/lib/types"

export const SALE_POST_DAILY_CAP = 5
/** A sale older than this when it's recorded (a late sync, a back-dated sale) isn't news. */
export const SALE_POST_MAX_AGE_DAYS = 3
export const SALE_POST_NAME_FALLBACK = "A FlipLedger seller"

/** The channel's webhook. Unset or blank = the feature is off: no setting, no posts. */
export function saleWebhookUrl(env: Record<string, string | undefined> = process.env): string | null {
  const url = env.DISCORD_FLIPLEDGER_SUCCESS_WEBHOOK_URL?.trim()
  return url ? url : null
}

/**
 * manual: the seller logged it in the app just now (sold date may be back-dated).
 * sync: FlipLedger found it on a marketplace (eBay order, Poshmark/Mercari page).
 */
export type SaleSource = "manual" | "sync"

export type SalePrefs = { on: boolean; showProfit: boolean; since: string | null }

/** The sold row's columns the post needs. */
export type SalePostItem = {
  id: string
  user_id: string
  status: string
  title: string | null
  quantity: number
  cost_cents: number
  cost_unknown: boolean
  sale_price_cents: number | null
  buyer_shipping_cents: number
  label_cost_cents: number
  ad_cost_cents?: number | null
  fee_pct: number | string
  fee_fixed_cents: number
  refund_cents?: number | null
  buyer_returned_at?: string | null
  sold_at: string | null
  sold_on: MarketplaceId | null
  platform: Platform | null
  photo_paths: string[] | null
}

export type SkipReason = "off" | "not_sold" | "refund" | "no_price" | "too_old" | "before_opt_in"

/** Why this sale isn't posted, or null when it is. */
export function salePostSkip(item: SalePostItem, prefs: SalePrefs, source: SaleSource, now = new Date()): SkipReason | null {
  if (!prefs.on || !prefs.since) return "off"
  if (item.status !== "sold") return "not_sold"
  if ((item.refund_cents ?? 0) > 0 || item.buyer_returned_at) return "refund"
  if ((item.sale_price_cents ?? 0) * Math.max(1, item.quantity) <= 0) return "no_price"
  const soldAt = item.sold_at ? Date.parse(item.sold_at) : now.getTime()
  if (now.getTime() - soldAt > SALE_POST_MAX_AGE_DAYS * 86_400_000) return "too_old"
  // A sync can bring in orders from before the seller turned posting on; those stay private.
  // A sale the seller logs by hand is new to FlipLedger now, whatever day they picked.
  if (source === "sync" && soldAt < Date.parse(prefs.since)) return "before_opt_in"
  return null
}

/** Claims in the last 24 hours that were (or are being) posted, this one included. */
export function overDailyCap(postedOrPendingToday: number): boolean {
  return postedOrPendingToday > SALE_POST_DAILY_CAP
}

const PLATFORM_SITE: Partial<Record<Platform, string>> = {
  ebay: "eBay",
  mercari_depop: "Mercari",
  poshmark: "Poshmark",
  poshmark_amz: "Poshmark",
  depop: "Depop",
  facebook: "Facebook Marketplace",
  cash: "In person",
}

export function soldOnLabel(item: Pick<SalePostItem, "sold_on" | "platform">): string {
  if (item.sold_on) return marketplace(item.sold_on).label
  return (item.platform && PLATFORM_SITE[item.platform]) || "In person"
}

export function saleProfitCents(item: SalePostItem): number {
  return calcSale({
    costCents: item.cost_cents,
    salePriceCents: item.sale_price_cents ?? 0,
    quantity: item.quantity,
    buyerShippingCents: item.buyer_shipping_cents,
    labelCostCents: item.label_cost_cents,
    adCostCents: item.ad_cost_cents ?? 0,
    feePct: Number(item.fee_pct),
    feeFixedCents: item.fee_fixed_cents,
    refundCents: item.refund_cents ?? 0,
  }).net
}

export const PHOTO_FILENAME = "sale.jpg"

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/**
 * The webhook's payload_json. Profit only when the seller allowed it and the cost is known
 * (an imported sale with no cost would show its whole price as profit).
 */
export function salePostBody(item: SalePostItem, o: { name: string | null; showProfit: boolean; hasPhoto: boolean }) {
  const name = clip(o.name?.trim() || SALE_POST_NAME_FALLBACK, 40)
  const qty = Math.max(1, item.quantity)
  const price = (item.sale_price_cents ?? 0) * qty
  const fields = [
    { name: "Sold on", value: soldOnLabel(item), inline: true },
    { name: qty > 1 ? `Sale price (${qty} units)` : "Sale price", value: formatCents(price), inline: true },
  ]
  if (o.showProfit && !item.cost_unknown) fields.push({ name: "Profit", value: formatCents(saleProfitCents(item)), inline: true })
  return {
    content: `${name} just made a sale 🎉`,
    // Titles and names are typed by sellers: never let them ping anyone.
    allowed_mentions: { parse: [] as string[] },
    embeds: [
      {
        title: clip(item.title?.trim() || "An item", 256),
        color: 0xf5982a,
        fields,
        ...(o.hasPhoto ? { image: { url: `attachment://${PHOTO_FILENAME}` } } : {}),
        footer: { text: "Tracked in FlipLedger" },
        ...(item.sold_at ? { timestamp: new Date(item.sold_at).toISOString() } : {}),
      },
    ],
  }
}
