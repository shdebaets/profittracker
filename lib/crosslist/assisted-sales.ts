// Turn the Chrome extension's listing-page checks (Poshmark, Mercari) into sales and
// confirmed takedowns. Pure: persistence comes in through the store, like ./engine.ts.
import { reportError } from "@/lib/errors"
import { marketplace, type MarketplaceId } from "@/lib/marketplaces/registry"
import { feeFor } from "@/lib/profit"
import type { ItemStatus, Listing } from "@/lib/types"
import { recordSale, type Adapters, type CrosslistStore, type TakedownOutcome } from "./engine"

export type SaleCheck = {
  listingId: string
  state: "sold" | "available" | "unavailable" | "unknown"
  priceCents: number | null
}

export type SaleCheckStore = CrosslistStore & {
  listing(id: string): Promise<Listing | null>
  itemStatus(itemId: string): Promise<ItemStatus | null>
  /** Record that this listing's sale was processed. False if it already was. */
  claimSale(listing: Listing, sale?: { unitCents: number; soldAt: string }): Promise<boolean>
  releaseSale(listing: Listing): Promise<void>
}

export type DelistAlert = { userId: string; itemId: string; soldOn: MarketplaceId; outcome: TakedownOutcome }
export type SaleCheckOutcome = {
  sales: MarketplaceId[]
  delisted: number
  /** Listings whose pages were read (server Poshmark check). */ checked?: number
  /** Row 258: sales of items listed elsewhere too, for a push (when some are left to take down) and its log line. */ alerts?: DelistAlert[]
  /** The sold rows these sales made, for the opt-in Discord post. */ soldItemIds?: string[]
}

export async function applySaleChecks(
  store: SaleCheckStore,
  adapters: Adapters,
  checks: SaleCheck[],
  now = new Date(),
): Promise<SaleCheckOutcome> {
  const out: SaleCheckOutcome = { sales: [], delisted: 0, alerts: [], soldItemIds: [] }
  for (const c of checks) {
    const l = await store.listing(c.listingId)
    if (!l || !marketplace(l.marketplace).saleCheck) continue

    // We asked the seller to take it down, and it's gone: no need for them to tap "Done".
    if (l.status === "delist_pending" && (c.state === "sold" || c.state === "unavailable")) {
      await store.updateListing(l.id, { status: "delisted", delisted_at: now.toISOString(), last_error: null })
      out.delisted++
      continue
    }

    if (l.status !== "active" || c.state !== "sold") continue
    const priceCents = c.priceCents ?? l.price_cents ?? 0
    if (!(await store.claimSale(l, { unitCents: priceCents, soldAt: now.toISOString() }))) continue // already recorded
    if ((await store.itemStatus(l.item_id)) !== "inventory") continue // seller already marked it sold by hand

    const preset = marketplace(l.marketplace).feePreset
    const fee = { id: preset, ...feeFor(preset, priceCents) }
    try {
      // These sites sell one unit per listing, so one sale ends this listing even if units remain.
      const outcome = await recordSale(store, adapters, {
        itemId: l.item_id,
        qty: 1,
        soldOn: l.marketplace,
        now,
        sale: {
          sale_price_cents: priceCents,
          buyer_shipping_cents: 0,
          label_cost_cents: 0,
          fee_pct: fee.pct,
          fee_fixed_cents: fee.fixedCents,
          platform: fee.id,
          sold_at: now.toISOString(),
        },
      })
      await store.updateListing(l.id, { status: "sold" })
      out.sales.push(l.marketplace)
      out.soldItemIds!.push(outcome.soldItemId ?? l.item_id)
      if (outcome.ended.length || outcome.needsDelist.length || outcome.failed.length) {
        out.alerts!.push({ userId: l.user_id, itemId: l.item_id, soldOn: l.marketplace, outcome: { ended: outcome.ended, needsDelist: outcome.needsDelist, failed: outcome.failed } })
      }
    } catch (e) {
      // Release the claim so the next check retries.
      await store.releaseSale(l)
      reportError(e, `record ${l.marketplace} sale`)
    }
  }
  return out
}
