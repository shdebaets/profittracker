"use server"

import { openEbayState, sealEbayState } from "@/lib/app-auth"
import { connectEbayAccount } from "@/lib/marketplaces/ebay/connect"
import { propagateToListings, type ListingChanges } from "@/lib/crosslist/edit"
import { revalidatePath } from "next/cache"
import { headers } from "next/headers"
import { after } from "next/server"
import { notifySale } from "@/lib/discord/sale-post-notify"
import { z } from "zod"
import { applySaleChecks, type SaleCheckOutcome } from "@/lib/crosslist/assisted-sales"
import { takeDown } from "@/lib/crosslist/engine"
import { adapters, saleCheckStore, supabaseStore } from "@/lib/crosslist/store"
import {
  categoryAspects, categoryConditions, publishToEbay, shippingNeedsWeight, suggestCategories,
  type Aspect, type CategorySuggestion, type ConditionOption,
} from "@/lib/marketplaces/ebay/adapter"
import { EbayError, ebayConfig } from "@/lib/marketplaces/ebay/client"
import {
  AD_RATE_DEFAULT, AD_RATE_MAX, AD_RATE_MIN, canPromote, EBAY_PACKAGE_ERROR, normalizeAdRate, PACKED_SIDE_MAX_IN, PACKED_WEIGHT_MAX_LB, setupGaps,
} from "@/lib/marketplaces/ebay/mapping"
import { authorizeUrl, getUserToken, requireUserToken } from "@/lib/marketplaces/ebay/oauth"
import { promoteListing } from "@/lib/marketplaces/ebay/promote"
import { createPolicies, ensureLocation, loadPolicies, saveSettings } from "@/lib/marketplaces/ebay/setup"
import { checkEbayListingStatus } from "@/lib/marketplaces/ebay/listing-status"
import { HISTORY_BATCH } from "@/lib/marketplaces/ebay/history"
import { planEbayHistoryFor, recordUntrackedLine, syncEbaySales } from "@/lib/marketplaces/ebay/sync"
import { checkPoshmarkListings } from "@/lib/marketplaces/assisted-sync"
import { marketplace, type MarketplaceId } from "@/lib/marketplaces/registry"
import { allowedKeys, mergeSiteFields, siteFieldsPatch, type SiteFieldsPatch } from "@/lib/crosslist/site-fields"
import { photoLink } from "@/lib/photo-links"
import { createAdminClient } from "@/lib/supabase/admin"
import { allRows } from "@/lib/supabase/all-rows"
import { isMember, requireMember, requireUser } from "@/lib/supabase/server"
import type { Listing } from "@/lib/types"
import { reportError, UserError } from "@/lib/errors"
import { fail, type ActionResult } from "./result"

type Result<T> = { ok: true; data: T } | { ok: false; error: string }
const cents = z.number().int().min(0).max(100_000_000)
const assistedId = z.enum(["mercari", "facebook", "depop", "vinted", "poshmark"])

function done(): ActionResult {
  revalidatePath("/", "layout")
  return { ok: true }
}

const detailsSchema = z.object({
  title: z.string().trim().max(200).optional(),
  description: z.string().trim().max(5000).optional(),
  condition: z.enum(["new_with_tags", "new", "like_new", "good", "fair"]).nullable(),
  brand: z.string().trim().max(100).optional(),
  size: z.string().trim().max(50).optional(),
  listPriceCents: cents.nullable(),
})
export type ListingDetails = z.input<typeof detailsSchema>

export async function saveListingDetails(itemId: string, input: ListingDetails): Promise<ActionResult> {
  try {
    const d = detailsSchema.parse(input)
    const { supabase } = await requireMember()
    const { data: before } = await supabase.from("items").select("title, description, list_price_cents").eq("id", itemId).single()
    const { error } = await supabase
      .from("items")
      .update({
        ...(d.title !== undefined ? { title: d.title || null } : {}),
        description: d.description || null,
        condition: d.condition,
        brand: d.brand || null,
        size: d.size || null,
        list_price_cents: d.listPriceCents,
      })
      .eq("id", itemId)
    if (error) throw error
    // Edit once, update everywhere: send what changed to the item's live listings.
    if (before) {
      const changes: ListingChanges = {}
      if (d.title !== undefined && (d.title || null) !== before.title && d.title) changes.title = d.title
      if ((d.description || null) !== before.description && d.description) changes.description = d.description
      if (d.listPriceCents != null && d.listPriceCents !== before.list_price_cents) changes.priceCents = d.listPriceCents
      // A listing with its own price (row 335) keeps it when the list price changes.
      await propagateToListings(supabase, itemId, changes, { canUseApi: true, keepOwnPriceFrom: before.list_price_cents })
    }
    return done()
  } catch (e) {
    return fail(e)
  }
}

const siteId = z.enum(["ebay", "mercari", "facebook", "depop", "vinted", "poshmark"])

/**
 * A price for one marketplace before it's listed there (row 335). Null, or the list price itself,
 * clears it so the site follows the list price again.
 */
export async function setSitePrice(itemId: string, site: string, priceCents: number | null): Promise<ActionResult> {
  try {
    const id = z.uuid().parse(itemId)
    const m = siteId.parse(site)
    const cents = z.number().int().min(1).max(100_000_000).nullable().parse(priceCents)
    const { supabase } = await requireMember()
    const { data: item, error } = await supabase.from("items").select("site_prices, list_price_cents").eq("id", id).single()
    if (error) throw error
    const prices = { ...((item.site_prices as Record<string, number> | null) ?? {}) }
    if (cents == null || cents === item.list_price_cents) delete prices[m]
    else prices[m] = cents
    const { error: upErr } = await supabase.from("items").update({ site_prices: prices }).eq("id", id)
    if (upErr) throw upErr
    return done()
  } catch (e) {
    return fail(e)
  }
}

/**
 * Save what one marketplace needs on top of the shared details (row 232): its category, Poshmark's
 * original price, Mercari's shipping. A key set to null is removed.
 */
export async function setSiteFields(itemId: string, site: string, patch: SiteFieldsPatch): Promise<ActionResult> {
  try {
    const id = z.uuid().parse(itemId)
    const m = siteId.parse(site)
    const p = siteFieldsPatch.parse(patch)
    const bad = (Object.keys(p) as (keyof SiteFieldsPatch)[]).find((k) => !allowedKeys(m).includes(k))
    if (bad) throw new UserError(`${marketplace(m).label} doesn't use that field.`)
    const { supabase } = await requireMember()
    const { data: item, error } = await supabase.from("items").select("site_fields").eq("id", id).single()
    if (error) throw error
    const { error: upErr } = await supabase.from("items").update({ site_fields: mergeSiteFields(item.site_fields, m, p) }).eq("id", id)
    if (upErr) throw upErr
    return done()
  } catch (e) {
    return fail(e)
  }
}

/**
 * Change one live listing's price, leaving the item's other listings alone (row 335): eBay is
 * revised in place, the other sites get "Update <site>: change the price".
 */
export async function setListingPrice(listingId: string, priceCents: number): Promise<ActionResult> {
  try {
    const id = z.uuid().parse(listingId)
    const cents = z.number().int().min(1, "Enter a price").max(100_000_000).parse(priceCents)
    const { supabase } = await requireMember()
    const { data: l, error } = await supabase.from("marketplace_listings").select("item_id, marketplace, status").eq("id", id).single()
    if (error) throw error
    if (l.status !== "active") throw new UserError("This listing isn't live any more.")
    if (l.marketplace === "ebay" && cents < 99) throw new UserError("eBay needs a price of at least $0.99.")
    const [out] = await propagateToListings(supabase, l.item_id, { priceCents: cents }, { canUseApi: await isMember(), listingId: id })
    revalidatePath("/", "layout")
    if (out?.status === "failed") return { ok: false, error: out.error ?? "eBay didn't take the new price." }
    return { ok: true }
  } catch (e) {
    return fail(e)
  }
}

/** The user listed it themselves on an assisted marketplace. */
export async function markAssistedListed(
  itemId: string,
  input: { marketplace: string; url?: string; priceCents?: number | null },
): Promise<ActionResult> {
  try {
    const m = assistedId.parse(input.marketplace)
    const url = z.union([z.literal(""), z.url().max(1000)]).optional().parse(input.url?.trim())
    const { supabase } = await requireMember()
    const { error } = await supabase.from("marketplace_listings").upsert(
      {
        item_id: itemId,
        marketplace: m,
        status: "active",
        external_url: url || null,
        price_cents: input.priceCents ?? null,
        listed_at: new Date().toISOString(),
        delisted_at: null,
        last_error: null,
      },
      { onConflict: "item_id,marketplace" },
    )
    if (error) throw error
    return done()
  } catch (e) {
    return fail(e)
  }
}

/**
 * End one listing: through the API for eBay, or confirm the user took it down by hand.
 * `manual` skips the API (e.g. the user ended it on eBay themselves after a failed attempt).
 */
export async function endListing(listingId: string, opts: { manual?: boolean } = {}): Promise<ActionResult> {
  try {
    // Marking a listing ended stays open to everyone so a lapsed member can clear delist alerts;
    // ending it through a marketplace API needs a membership.
    const { supabase } = await requireUser()
    const { data: l, error } = await supabase.from("marketplace_listings").select("*").eq("id", listingId).single()
    if (error) throw error
    const listing = l as Listing
    const adapter = marketplace(listing.marketplace).mode === "api" ? adapters[listing.marketplace] : undefined
    if (adapter && !opts.manual) {
      await requireMember()
      await adapter.end(listing)
    }
    const { error: upErr } = await supabase
      .from("marketplace_listings")
      .update({ status: "delisted", delisted_at: new Date().toISOString(), last_error: null })
      .eq("id", listingId)
    if (upErr) throw upErr
    return done()
  } catch (e) {
    return fail(e)
  }
}

/** Remove a listing record entirely (e.g. marked listed by mistake). Live API listings are ended first. */
export async function forgetListing(listingId: string): Promise<ActionResult> {
  try {
    const { supabase } = await requireMember()
    const { data: l, error } = await supabase.from("marketplace_listings").select("*").eq("id", listingId).single()
    if (error) throw error
    const listing = l as Listing
    if (listing.status === "active") {
      const adapter = marketplace(listing.marketplace).mode === "api" ? adapters[listing.marketplace] : undefined
      if (adapter) await adapter.end(listing)
    }
    const { error: delErr } = await supabase.from("marketplace_listings").delete().eq("id", listingId)
    if (delErr) throw delErr
    return done()
  } catch (e) {
    return fail(e)
  }
}

/** Take an unsold item down everywhere (e.g. kept it, or selling it in person). */
export async function delistEverywhere(itemId: string): Promise<ActionResult> {
  try {
    const { supabase } = await requireMember()
    const out = await takeDown(supabaseStore(supabase), adapters, itemId)
    if (out.failed.length) throw new UserError(`Couldn't end the ${marketplace(out.failed[0].marketplace).label} listing. ${out.failed[0].error}`)
    return done()
  } catch (e) {
    return fail(e)
  }
}

// ---- Sale checks by the Chrome extension (Poshmark, Mercari) ----

export type WatchedListing = { listingId: string; marketplace: string; url: string }

/** Live or to-be-delisted listings whose public page the extension should check. */
export async function extensionWatchList(): Promise<Result<WatchedListing[]>> {
  try {
    const { supabase } = await requireMember()
    const data = await allRows(() =>
      supabase
        .from("marketplace_listings")
        .select("id, marketplace, external_url")
        .in("status", ["active", "delist_pending"])
        .in("marketplace", ["poshmark", "mercari"])
        .not("external_url", "is", null),
    )
    return { ok: true, data: data.map((l) => ({ listingId: l.id, marketplace: l.marketplace, url: l.external_url! })) }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}

export type DelistJob = { listingId: string; itemId: string; marketplace: MarketplaceId; url: string; title: string }

/** Listings waiting to come down that the extension can take down by itself. */
export async function extensionDelistQueue(): Promise<Result<DelistJob[]>> {
  try {
    const { supabase } = await requireMember()
    const { data, error } = await supabase
      .from("marketplace_listings")
      .select("id, item_id, marketplace, external_url, items(title)")
      .eq("status", "delist_pending")
      .in("marketplace", ["facebook", "poshmark", "mercari"])
      .not("external_url", "is", null)
    if (error) throw error
    return {
      ok: true,
      data: data.map((l) => ({
        listingId: l.id,
        itemId: l.item_id,
        marketplace: l.marketplace as MarketplaceId,
        url: l.external_url!,
        title: ([l.items].flat()[0] as { title: string | null } | undefined)?.title ?? "",
      })),
    }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}

const saleChecksSchema = z
  .array(
    z.object({
      listingId: z.uuid(),
      state: z.enum(["sold", "available", "unavailable", "unknown"]),
      priceCents: cents.nullable(),
    }),
  )
  .max(100)

/** Record what the extension found: new sales, and listings that are confirmed gone. */
export async function applyExtensionSaleChecks(input: unknown): Promise<Result<SaleCheckOutcome>> {
  try {
    const checks = saleChecksSchema.parse(input)
    const { supabase } = await requireMember()
    const { soldItemIds = [], ...out } = await applySaleChecks(saleCheckStore(supabase, createAdminClient()), adapters, checks)
    // Opt-in Discord posts, after the response; they can't fail the sale.
    if (soldItemIds.length) after(async () => { for (const id of soldItemIds) await notifySale(id, "sync") })
    if (out.sales.length || out.delisted) revalidatePath("/", "layout")
    return { ok: true, data: out }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}

// ---- eBay ----

export async function ebayCategories(q: string): Promise<Result<CategorySuggestion[]>> {
  try {
    const query = z.string().trim().min(2).max(200).parse(q)
    const { userId } = await requireMember()
    return { ok: true, data: await suggestCategories(userId, query) }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}

/** Everything eBay needs for a category: item specifics, the conditions it allows, and whether shipping needs a weight. */
export async function ebayCategoryDetails(
  categoryId: string,
): Promise<Result<{ aspects: Aspect[]; conditions: ConditionOption[]; conditionRequired: boolean; weightRequired: boolean }>> {
  try {
    const id = z.string().regex(/^\d+$/).parse(categoryId)
    const { userId } = await requireMember()
    const [aspects, cond, weightRequired] = await Promise.all([
      categoryAspects(userId, id), categoryConditions(userId, id), shippingNeedsWeight(userId),
    ])
    return { ok: true, data: { aspects, conditions: cond.options, conditionRequired: cond.required, weightRequired } }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}

const publishSchema = z.object({
  categoryId: z.string().regex(/^\d+$/, "Pick an eBay category"),
  conditionId: z.string().regex(/^\d+$/, "Pick the item's condition for eBay").optional(),
  priceCents: cents.min(99, "eBay needs a price of at least $0.99"),
  aspects: z.record(z.string(), z.array(z.string().trim().min(1).max(65)).max(30)),
  /** Promote at this ad rate (percent) right after listing; null/absent = don't promote. */
  adRate: z.number().nullable().optional(),
  /** Packed weight in ounces; null/absent when the seller left it blank. */
  weightOz: z.number().positive("Enter the packed weight").max(PACKED_WEIGHT_MAX_LB * 16, "Check the packed weight").nullable().optional(),
  /** Box size in inches (row 334); null/absent when left blank. */
  dims: z
    .object({
      lengthIn: z.number().positive().max(PACKED_SIDE_MAX_IN),
      widthIn: z.number().positive().max(PACKED_SIDE_MAX_IN),
      heightIn: z.number().positive().max(PACKED_SIDE_MAX_IN),
    }, "Check the box size")
    .nullable()
    .optional(),
})

const adRateSchema = z
  .number()
  .transform((r, ctx) => normalizeAdRate(r) ?? (ctx.addIssue({ code: "custom", message: `Enter an ad rate from ${AD_RATE_MIN}% to ${AD_RATE_MAX}%` }), z.NEVER))

/**
 * Add a live eBay listing to the seller's FlipLedger campaign and record the rate.
 * Throws on failure; the listing itself stays live either way.
 */
async function promoteOnEbay(userId: string, listing: { id: string; external_id: string | null }, rate: number) {
  if (!listing.external_id) throw new UserError("This listing has no eBay listing ID yet. List it on eBay first.")
  const admin = createAdminClient()
  const { token, account } = await requireUserToken(userId, admin)
  if (!canPromote(account.scopes))
    throw new UserError("To promote listings, reconnect eBay in Settings → Marketplaces (FlipLedger needs eBay's OK to manage your ads).")
  const { campaignId } = await promoteListing(token, account.settings, listing.external_id, rate)
  if (campaignId !== account.settings.campaignId) await saveSettings(admin, userId, { ...account.settings, campaignId })
  const { error } = await admin.from("marketplace_listings").update({ ad_rate: rate }).eq("id", listing.id).eq("user_id", userId)
  if (error) throw error
}

export async function publishEbay(
  itemId: string,
  input: z.input<typeof publishSchema>,
): Promise<{ ok: true; data: { promoteError?: string } } | { ok: false; error: string; weightRefused?: boolean }> {
  try {
    const p = publishSchema.parse(input)
    const adRate = p.adRate == null ? null : adRateSchema.parse(p.adRate)
    const { supabase, userId } = await requireMember()
    const { data: item, error } = await supabase.from("items").select("*").eq("id", itemId).single()
    if (error) throw error
    if (item.status !== "inventory") throw new UserError("Only unsold items can be listed.")
    if (!item.title) throw new UserError("Give the item a title first.")

    // Short signed links: eBay rejects picture URLs over 500 characters, and Supabase's are longer.
    const h = await headers()
    const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`
    const res = await publishToEbay(userId, {
      item,
      quantity: item.quantity,
      priceCents: p.priceCents,
      categoryId: p.categoryId,
      conditionId: p.conditionId,
      aspects: Object.fromEntries(Object.entries(p.aspects).filter(([, v]) => v.length)),
      imageUrls: ((item.photo_paths as string[]) ?? []).map((path) => photoLink(origin, path)),
      weightOz: p.weightOz ?? undefined,
      dims: p.dims ?? null,
    })
    const { data: listing, error: upErr } = await supabase
      .from("marketplace_listings")
      .upsert(
        {
          item_id: itemId,
          marketplace: "ebay",
          status: "active",
          external_id: res.listingId,
          offer_id: res.offerId,
          external_url: res.url,
          price_cents: p.priceCents,
          listed_at: new Date().toISOString(),
          delisted_at: null,
          last_error: null,
          ad_rate: null, // a relist is a new eBay listing; it's promoted below if asked
        },
        { onConflict: "item_id,marketplace" },
      )
      .select("id, external_id")
      .single()
    if (upErr) throw upErr
    // Fill a blank list price, and keep the parcel for the next listing and the other sites' kits (row 334).
    const keep = {
      ...(item.list_price_cents == null ? { list_price_cents: p.priceCents } : {}),
      ...(p.weightOz ? { package_weight_oz: p.weightOz } : {}),
      ...(p.dims ? { package_length_in: p.dims.lengthIn, package_width_in: p.dims.widthIn, package_height_in: p.dims.heightIn } : {}),
    }
    if (Object.keys(keep).length) await supabase.from("items").update(keep).eq("id", itemId)

    // The listing is live now; a failed promotion is reported but doesn't undo it.
    let promoteError: string | undefined
    if (adRate != null) {
      try {
        await promoteOnEbay(userId, listing, adRate)
      } catch (e) {
        promoteError = reportError(e, "ebay promote")
      }
    }
    revalidatePath("/", "layout")
    return { ok: true, data: { promoteError } }
  } catch (e) {
    const weightRefused = e instanceof EbayError && e.has(EBAY_PACKAGE_ERROR) && /weight/i.test(e.message)
    return { ...(fail(e) as { ok: false; error: string }), weightRefused }
  }
}

/** Promote a live eBay listing (or change its ad rate). */
export async function promoteEbayListing(listingId: string, rate: number): Promise<ActionResult> {
  try {
    const id = z.uuid().parse(listingId)
    const adRate = adRateSchema.parse(rate)
    const { supabase, userId } = await requireMember()
    const { data: l, error } = await supabase
      .from("marketplace_listings")
      .select("id, external_id, marketplace, status")
      .eq("id", id)
      .single()
    if (error) throw error
    if (l.marketplace !== "ebay" || l.status !== "active") throw new UserError("Only live eBay listings can be promoted.")
    await promoteOnEbay(userId, l, adRate)
    return done()
  } catch (e) {
    return fail(e)
  }
}

/** What "Sync sales now" says about eBay; null when eBay isn't connected or was skipped as fresh. */
export type EbaySyncInfo = { since: string | null; connectedAt: string } | null

const STATUS_STALE_MS = { auto: 6 * 60 * 60_000, manual: 10 * 60_000 }

/**
 * Pull new sales now: eBay through its API, Poshmark by reading its public listing pages.
 * `ifOlderThanMs` lets the app call this cheaply on open (0 = the manual "Sync sales now").
 * Then marks eBay listings that ended without a sale (`ebayEnded`), at most every 6 hours on open.
 * `sales` counts eBay; `poshmark` is what changed there. Mercari can't be read from a server,
 * so the extension checks it (checkExtensionSales). Every call logs one line (row 81).
 */
export async function syncSales(
  ifOlderThanMs = 0,
): Promise<Result<{ sales: number; poshmark: SaleCheckOutcome; ebay: EbaySyncInfo; ebayEnded: number }>> {
  const kind = ifOlderThanMs ? "auto" : "manual"
  let userId: string | null = null
  try {
    const member = await requireMember()
    userId = member.userId
    const admin = createAdminClient()

    let poshmark: SaleCheckOutcome = { sales: [], delisted: 0 }
    try {
      poshmark = await checkPoshmarkListings(member.supabase, admin, { staleMs: Math.max(ifOlderThanMs, 60_000), limit: 50 })
    } catch (e) {
      reportError(e, "poshmark check") // Don't let this stop the eBay sync.
    }

    let sales = 0
    let ebay: EbaySyncInfo = null
    let ebayEnded = 0
    const { data: conn } = await member.supabase
      .from("marketplace_connections")
      .select("last_synced_at, created_at")
      .eq("marketplace", "ebay")
      .maybeSingle()
    const fresh = ifOlderThanMs && conn?.last_synced_at && Date.now() - new Date(conn.last_synced_at).getTime() < ifOlderThanMs
    if (conn && !fresh) {
      sales = (await syncEbaySales(admin, userId)).sales
      ebay = { since: conn.last_synced_at, connectedAt: conn.created_at }
      // After the sales, so a listing that ended by selling is recorded as sold.
      try {
        ebayEnded = (await checkEbayListingStatus(admin, userId, { staleMs: STATUS_STALE_MS[kind] })).ended
      } catch (e) {
        reportError(e, "ebay listing status") // The sales are in; don't fail the sync over this.
      }
    }

    if (sales || poshmark.sales.length || poshmark.delisted || ebayEnded) revalidatePath("/", "layout")
    if (kind === "manual" || sales) {
      console.log("[sync-sales]", JSON.stringify({ kind, userId, ebayConnected: !!conn, ebaySales: sales, poshmarkSales: poshmark.sales.length }))
    }
    return { ok: true, data: { sales, poshmark, ebay, ebayEnded } }
  } catch (e) {
    const res = fail(e) as { ok: false; error: string }
    console.log("[sync-sales]", JSON.stringify({ kind, userId, error: res.error }))
    // A refused eBay refresh just flagged the account; let Settings and the dashboard show it.
    if (userId) revalidatePath("/", "layout")
    return res
  }
}

export type EbayHistoryPreview = {
  /** Oldest date the import reads (about 90 days back, eBay's limit). */
  from: string
  /** eBay sale lines found in that window. */
  found: number
  create: number
  recorded: number
  tracked: number
  likelyLogged: number
}

/** "Bring in past eBay sales": say what importing the last ~90 days would do. Saves nothing. */
export async function previewEbayHistory(): Promise<Result<EbayHistoryPreview>> {
  try {
    const { userId } = await requireMember()
    const { since, plan, found } = await planEbayHistoryFor(createAdminClient(), userId)
    console.log("[ebay-history]", JSON.stringify({ step: "preview", userId, found, create: plan.create.length, likelyLogged: plan.likelyLogged.length }))
    return {
      ok: true,
      data: {
        from: since.toISOString(), found, create: plan.create.length, recorded: plan.recorded,
        tracked: plan.tracked, likelyLogged: plan.likelyLogged.length,
      },
    }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}

/**
 * Record past eBay sales as sold items marked Add cost, HISTORY_BATCH at a time (call again
 * while `remaining` > 0). Re-plans on the server each time, and every line is claimed in
 * marketplace_sales first, so a repeat or a second tab never adds a sale twice.
 */
export async function importEbayHistory(): Promise<Result<{ created: number; remaining: number }>> {
  try {
    const { userId } = await requireMember()
    const admin = createAdminClient()
    const { plan } = await planEbayHistoryFor(admin, userId)
    const batch = plan.create.slice(0, HISTORY_BATCH)
    let created = 0
    for (const line of batch) if (await recordUntrackedLine(admin, userId, line)) created++
    const remaining = plan.create.length - batch.length
    console.log("[ebay-history]", JSON.stringify({ step: "import", userId, created, remaining }))
    if (created) revalidatePath("/", "layout")
    return { ok: true, data: { created, remaining } }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}

const ebaySettingsSchema = z.object({
  fulfillmentPolicyId: z.string().max(40).optional(),
  paymentPolicyId: z.string().max(40).optional(),
  returnPolicyId: z.string().max(40).optional(),
  postalCode: z.string().trim().regex(/^\d{5}(-\d{4})?$/, "Enter a 5-digit ZIP code").optional(),
  promote: z.object({ enabled: z.boolean(), rate: adRateSchema }).optional(),
})

export async function saveEbaySettings(input: z.input<typeof ebaySettingsSchema>): Promise<ActionResult> {
  try {
    const s = ebaySettingsSchema.parse(input)
    const { userId } = await requireMember()
    const admin = createAdminClient()
    const auth = await getUserToken(userId, admin)
    if (!auth) throw new UserError("eBay isn't connected. Connect it in Settings → Marketplaces.")
    const next = { ...auth.account.settings, ...s }
    if (s.postalCode && s.postalCode !== auth.account.settings.postalCode) {
      next.merchantLocationKey = await ensureLocation(auth.token, s.postalCode.slice(0, 5))
    }
    await saveSettings(admin, userId, next)
    return done()
  } catch (e) {
    return fail(e)
  }
}

export async function refreshEbayPolicies(): Promise<ActionResult> {
  try {
    const { userId } = await requireMember()
    const admin = createAdminClient()
    const auth = await getUserToken(userId, admin)
    if (!auth) throw new UserError("eBay isn't connected. Connect it in Settings → Marketplaces.")
    await saveSettings(admin, userId, await loadPolicies(auth.token, auth.account.settings))
    return done()
  } catch (e) {
    return fail(e)
  }
}

const policyChoicesSchema = z.object({
  shipping: z.object({
    free: z.boolean(),
    costCents: z.number().int().min(0).max(10_000),
    handlingDays: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  }),
  returns: z.object({ accepted: z.boolean() }),
})

/** Create starter business policies on the seller's eBay account for whatever isn't picked yet. */
export async function createEbayPolicies(input: z.input<typeof policyChoicesSchema>): Promise<ActionResult> {
  try {
    const choices = policyChoicesSchema.parse(input)
    const { userId } = await requireMember()
    const admin = createAdminClient()
    const auth = await getUserToken(userId, admin)
    if (!auth) throw new UserError("eBay isn't connected. Connect it in Settings → Marketplaces.")
    await saveSettings(admin, userId, await createPolicies(auth.token, auth.account.settings, choices))
    return done()
  } catch (e) {
    return fail(e)
  }
}

/** Phone app: eBay's consent page for this member, to open in the secure sign-in window. */
export async function startAppEbayConnect(): Promise<Result<{ url: string }>> {
  try {
    const { userId } = await requireMember()
    if (!ebayConfig().configured) throw new UserError("eBay API keys aren't set up for this app yet")
    return { ok: true, data: { url: authorizeUrl(sealEbayState(userId)) } }
  } catch (e) {
    return { ok: false, error: reportError(e, "action") }
  }
}

/** Phone app: save the eBay account. Returns the same status codes as the web callback (?ebay=). */
export async function finishAppEbayConnect(input: { code: string; state: string }): Promise<"connected" | "state_mismatch" | "error"> {
  try {
    const { code, state } = z.object({ code: z.string().min(1).max(4000), state: z.string().max(2000) }).parse(input)
    const { userId } = await requireMember()
    // Only the member who started this connect can finish it.
    if (openEbayState(state) !== userId) return "state_mismatch"
    await connectEbayAccount(userId, code)
    revalidatePath("/", "layout")
    return "connected"
  } catch (e) {
    reportError(e, "app eBay connect")
    return "error"
  }
}

export async function disconnectEbay(): Promise<ActionResult> {
  try {
    const { userId } = await requireUser()
    const { error } = await createAdminClient()
      .from("marketplace_accounts")
      .delete()
      .eq("user_id", userId)
      .eq("marketplace", "ebay")
    if (error) throw error
    return done()
  } catch (e) {
    return fail(e)
  }
}

export type EbayStatus = {
  configured: boolean
  connected: boolean
  sandbox: boolean
  username: string | null
  gaps: string[]
  /** False until the seller reconnects eBay with ad permission. */
  canPromote: boolean
  /** Their default from Settings: promote new listings, and at what rate. */
  promote: { enabled: boolean; rate: number }
}

export async function getEbayStatus(): Promise<EbayStatus> {
  const { supabase } = await requireMember()
  const cfg = ebayConfig()
  const { data } = await supabase
    .from("marketplace_connections")
    .select("external_username, settings, scopes")
    .eq("marketplace", "ebay")
    .maybeSingle()
  const settings = data?.settings ?? {}
  return {
    configured: cfg.configured,
    connected: !!data,
    sandbox: cfg.sandbox,
    username: data?.external_username ?? null,
    gaps: data ? setupGaps(settings) : [],
    canPromote: canPromote(data?.scopes),
    promote: settings.promote ?? { enabled: false, rate: AD_RATE_DEFAULT },
  }
}
