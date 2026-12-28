import type { ItemCondition, MarketplaceId } from "./marketplaces/registry"
import type { FilingStatus } from "./tax"

export type ItemStatus = "inventory" | "sold" | "returned"
export type Platform = "cash" | "card" | "mercari_depop" | "ebay" | "poshmark_amz" | "poshmark" | "depop" | "facebook" | "custom"

export type Item = {
  id: string
  seq: number
  title: string | null
  status: ItemStatus
  quantity: number
  cost_cents: number
  /** Imported from a marketplace: the seller hasn't entered what they paid yet. */
  cost_unknown: boolean
  purchased_at: string
  store: string | null
  link_url: string | null
  haul_id: string | null
  sale_price_cents: number | null
  buyer_shipping_cents: number
  label_cost_cents: number
  /** Ad / promotion cost for this sale (row 355): eBay Promoted Listings, Posh/Mercari promote... Off profit. */
  ad_cost_cents?: number
  fee_pct: number
  fee_fixed_cents: number
  /** Sales tax the marketplace collected from the buyer: on the 1099-K, not income. */
  sales_tax_cents: number
  /** Refunded to the buyer after the sale (Schedule C returns and allowances). */
  refund_cents: number
  platform: Platform | null
  sold_at: string | null
  returnable: boolean
  return_deadline: string | null
  photo_paths: string[]
  /** Signed URLs matching photo_paths. Lists only sign the first; open sheets get them all (useAllPhotos). */
  photo_urls: string[]
  description: string | null
  condition: ItemCondition | null
  brand: string | null
  size: string | null
  list_price_cents: number | null
  /** Price per marketplace before it's listed there, in cents (row 335); a site without one uses list_price_cents. */
  site_prices?: Partial<Record<MarketplaceId, number>> | null
  /** What each marketplace needs on top of the shared details (row 232): category, Posh original price,
   *  Mercari shipping. Read with readSiteFields (lib/crosslist/site-fields.ts). */
  site_fields?: unknown
  /** The packed parcel from the last eBay listing (row 334): ounces and inches, null until given. */
  package_weight_oz?: number | null
  package_length_in?: number | null
  package_width_in?: number | null
  package_height_in?: number | null
  /** "Write it from photos" suggestions (eBay category/specifics, other sites' categories); read with readHints. */
  ai_hints?: unknown
  /** Free-text category path, e.g. "Women > Shoes > Sneakers". */
  category: string | null
  /** The marketplace it sold on (null: in person, or unknown for old sales). */
  sold_on: MarketplaceId | null
  /** Sale lines FlipLedger recorded for it (none when marked sold by hand), with the unit price it
   *  recorded. Read by getItems for the offer-price hint (row 368). */
  sale_lines?: { marketplace: MarketplaceId; sale_cents: number | null }[]
  /** When the seller shipped it (or handed it over). Null on a sold item = still to ship. */
  shipped_at: string | null
  /** Returned to the store (status "returned"): when, the refund the store gave (null = full refund,
   *  not entered), when that refund arrived (null = still pending) and what the return cost. */
  returned_at?: string | null
  store_refund_cents?: number | null
  store_refund_received_at?: string | null
  return_cost_cents?: number
  /** A buyer sent this sold item back. restocked = the unit went back into inventory (restocked_item_id). */
  buyer_returned_at?: string | null
  restocked?: boolean
  restocked_item_id?: string | null
  return_label_cents?: number
  /** Fees the marketplace gave back on a buyer return. */
  fee_credit_cents?: number
  /** Cross-listings for this item (filled in by getItems). */
  listings: Listing[]
  created_at: string
}

export type ListingStatus = "draft" | "active" | "delist_pending" | "delisted" | "sold" | "error"

export type Listing = {
  id: string
  user_id: string
  item_id: string
  marketplace: MarketplaceId
  status: ListingStatus
  external_id: string | null
  offer_id: string | null
  external_url: string | null
  price_cents: number | null
  last_error: string | null
  listed_at: string | null
  delisted_at: string | null
  /** eBay Promoted Listings ad rate in percent; null when not promoted. */
  ad_rate: number | null
  /** Edit once, update everywhere: whether the site has FlipLedger's latest title/price/quantity. */
  sync_status: "synced" | "pending" | "failed"
  sync_error: string | null
  /** Changes still to make on the site (pending/failed). */
  pending_changes: { priceCents?: number; quantity?: number; title?: string; description?: string; photoPaths?: string[] } | null
}

export type MarketplaceConnection = {
  id: string
  marketplace: MarketplaceId
  external_username: string | null
  settings: EbaySettings
  last_synced_at: string | null
  scopes: string[] | null
  created_at: string
  /** Set when eBay refused a token refresh (row 81); cleared on reconnect. */
  reconnect_needed_at: string | null
}

export type EbayPolicy = { id: string; name: string }
export type EbaySettings = {
  fulfillmentPolicyId?: string
  paymentPolicyId?: string
  returnPolicyId?: string
  merchantLocationKey?: string
  postalCode?: string
  policies?: { fulfillment: EbayPolicy[]; payment: EbayPolicy[]; return: EbayPolicy[] }
  setupError?: string
  /** Promote new eBay listings by default (Promoted Listings, cost per sale) at this ad rate. */
  promote?: { enabled: boolean; rate: number }
  /** The seller's "FlipLedger promoted listings" campaign. */
  campaignId?: string
}

export type Expense = {
  id: string
  kind: "expense" | "mileage"
  title: string
  category: string
  amount_cents: number
  spent_at: string
  miles: number | null
  rate_cents: number | null
  start_location: string | null
  end_location: string | null
}

export type Subscription = {
  id: string
  name: string
  amount_cents: number
  active: boolean
  started_at: string
}

export type Settings = {
  mileage_rate_cents: number
  default_return_days: number
  /** Estimated federal bracket as a fraction, e.g. 0.22. */
  tax_bracket: number
  /** False until the seller picks a bracket (we default to 22%). */
  tax_bracket_set: boolean
  /** Filing status used to work the bracket out from income; null when the bracket was picked by hand. */
  tax_filing_status: FilingStatus | null
  /** Expected yearly income (cents) the bracket was worked out from; null when picked by hand. */
  tax_income_cents: number | null
  /** Days before an unsold item counts as stale (30/45/60/90/120). */
  stale_days: number
  /** Sunday profit recap email. */
  email_recap: boolean
  /** Quarterly estimated tax reminder emails. */
  email_tax_reminders: boolean
  /** Weekly "N stale, M overpriced" digest (push + email). */
  email_alerts: boolean
  /** Sunday recap as a push notification (on devices that turned notifications on). */
  push_recap: boolean
  /** Quarterly tax reminders as a push notification. */
  push_tax_reminders: boolean
  /** Return-deadline reminder email (3 days and 1 day before). */
  email_returns: boolean
  /** Return-deadline reminder push. */
  push_returns: boolean
  /** The seller's eBay fee rate (fraction, e.g. 0.127 with a store); null = eBay's standard 13.6% (row 332). */
  ebay_fee_pct: number | null
}

export const EXPENSE_CATEGORIES = [
  "Packaging",
  "Shipping Supplies",
  "Software",
  "Platform Fees",
  "Storage",
  "Equipment",
  "Travel",
  "Meals",
  "Other",
] as const

export const DRIVE_PURPOSES = [
  "Garage Sale & Yard Sale Sourcing",
  "Thrift Store Sourcing",
  "Retail Arbitrage",
  "Post Office / Drop-off",
  "Supply Run",
  "Other Business Trip",
] as const

/** A sale that was cancelled but may still be counted on a marketplace's 1099-K. */
export type CancelledSale = {
  id: string
  platform: "ebay" | "mercari" | "poshmark" | "facebook" | "depop" | "local" | "other"
  cancelled_at: string
  gross_cents: number
  title: string | null
  external_id: string | null
}
