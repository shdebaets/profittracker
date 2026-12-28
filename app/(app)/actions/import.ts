"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { UserError } from "@/lib/errors"
import { endedEbayListings, planImport, type ImportCandidate, type ImportPlan } from "@/lib/import/plan"
import { findRelists, type RelistQuestion } from "@/lib/import/relist"
import { EBAY_PHOTO_HOST } from "@/lib/import/ebay"
import { EbayError } from "@/lib/marketplaces/ebay/client"
import { getUserToken } from "@/lib/marketplaces/ebay/oauth"
import { spendCall } from "@/lib/marketplaces/ebay/listing-status"
import { fetchActiveListings, fetchRelistParent } from "@/lib/marketplaces/ebay/trading"
import { fetchPoshmarkCloset, fetchPoshmarkSoldCloset, POSHMARK_PHOTO_HOST, PoshmarkClosetError, poshmarkUsername } from "@/lib/import/poshmark"
import { PHOTO_BUCKET } from "@/lib/photos"
import { HAND_SALE_WINDOW_DAYS, marketplaceSoldItem, planUntrackedSales, type MarketplaceSale, type SalesPlan } from "@/lib/sales/untracked"
import { createAdminClient } from "@/lib/supabase/admin"
import { allRows } from "@/lib/supabase/all-rows"
import { requireMember, requireUser } from "@/lib/supabase/server"
import { fail } from "./result"

type Result<T> = { ok: true; data: T } | { ok: false; error: string }
type SupabaseClient = Awaited<ReturnType<typeof requireUser>>["supabase"]

export type ImportPreview = {
  candidates: ImportCandidate[]
  create: number
  link: number
  skip: number
  /** Relisted on eBay: goes back on the item whose listing ended. */
  relist: number
  /** Same title as an ended eBay listing, but eBay can't confirm it's a relist. Counted in `create` until the seller says so. */
  questions?: RelistQuestion[]
  /** The closet had more listings than one read covers, or a later page couldn't be read. */
  incomplete?: boolean
}

const MAX_IMPORT = 600
const PHOTO_CONCURRENCY = 6

// Candidates come back from the browser, so check them again: listing links must be the
// marketplace's own, and photos are only fetched from that marketplace's image hosts.
const LISTING_URL = {
  poshmark: /^https:\/\/poshmark\.com\/listing\/[^/?#]*-([0-9a-f]{24})$/,
  mercari: /^https:\/\/www\.mercari\.com\/(?:us\/)?item\/(m\d+)\/?$/,
  ebay: /^https:\/\/www\.ebay\.com\/itm\/(\d{9,15})$/,
}
const photoHostAllowed = (url: string) => {
  try {
    const u = new URL(url)
    return u.protocol === "https:" && (u.hostname === POSHMARK_PHOTO_HOST || u.hostname === EBAY_PHOTO_HOST || u.hostname.endsWith(".mercdn.net"))
  } catch {
    return false
  }
}

const candidateSchema = z
  .object({
    marketplace: z.enum(["poshmark", "mercari", "ebay"]),
    externalId: z.string().max(40),
    url: z.string().max(400),
    title: z.string().trim().min(1).max(200),
    description: z.string().max(5000),
    quantity: z.number().int().min(1).max(999).optional(),
    priceCents: z.number().int().min(0).max(100_000_000).nullable(),
    brand: z.string().trim().max(100),
    size: z.string().trim().max(50),
    condition: z.enum(["new_with_tags", "new", "like_new", "good", "fair"]).nullable(),
    photoUrl: z.string().max(1000).nullable(),
    relistOf: z.uuid().optional(),
  })
  .refine((c) => LISTING_URL[c.marketplace].exec(c.url)?.[1] === c.externalId, "Not a listing link")
  .transform((c) => ({ ...c, photoUrl: c.photoUrl && photoHostAllowed(c.photoUrl) ? c.photoUrl : null }))
const candidatesSchema = z.array(candidateSchema).max(MAX_IMPORT)

async function loadExisting(supabase: SupabaseClient) {
  const [items, listings] = await Promise.all([
    allRows(() => supabase.from("items").select("id, title, status").eq("status", "inventory")),
    allRows(() => supabase.from("marketplace_listings").select("id, item_id, marketplace, external_url, external_id, status, price_cents, delisted_at").in("marketplace", ["poshmark", "mercari", "ebay"])),
  ])
  return { items, listings }
}
const plan = async (supabase: SupabaseClient, candidates: ImportCandidate[]) => planImport(candidates, await loadExisting(supabase))

const preview = (candidates: ImportCandidate[], p: ImportPlan): ImportPreview => ({
  candidates, create: p.create.length, link: p.link.length, skip: p.skip.length, relist: p.relist.length,
})

/** Read a public Poshmark closet and say what importing it would do. Nothing is saved yet. */
export async function findPoshmarkListings(closet: string): Promise<Result<ImportPreview>> {
  try {
    const username = poshmarkUsername(closet)
    if (!username) throw new UserError("Enter your Poshmark username, or paste your closet link.")
    const { supabase } = await requireMember()
    let candidates: ImportCandidate[]
    let complete: boolean
    try {
      ;({ listings: candidates, complete } = await fetchPoshmarkCloset(username))
    } catch (e) {
      if (e instanceof PoshmarkClosetError) {
        throw new UserError(
          e.reason === "not_found"
            ? `Couldn't find a Poshmark closet called "${username}". Check the spelling.`
            : "Poshmark didn't let FlipLedger read that closet just now. Try again in a few minutes.",
        )
      }
      throw e
    }
    if (!candidates.length) throw new UserError(`No live listings in ${username}'s closet.`)
    return { ok: true, data: { ...preview(candidates, await plan(supabase, candidates)), incomplete: !complete } }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}

/**
 * Read the seller's live eBay listings through their connected eBay account and say what
 * importing them would do (tracker row 269). Listings FlipLedger made itself are already
 * tracked and skipped, unless they were relisted on eBay (lib/import/relist.ts). Nothing is
 * saved yet, and nothing changes on eBay.
 */
export async function findEbayListings(): Promise<Result<ImportPreview>> {
  try {
    const { supabase, userId } = await requireMember()
    const auth = await getUserToken(userId)
    if (!auth) throw new UserError("Connect your eBay account above first.")
    let found: Awaited<ReturnType<typeof fetchActiveListings>>
    try {
      found = await fetchActiveListings(auth.token)
    } catch (e) {
      if (e instanceof EbayError) {
        console.error("[import ebay] read failed", { userId, status: e.status, errors: e.errors })
        throw new UserError("eBay didn't send your listings just now. Try again in a few minutes, or reconnect eBay if it keeps happening.")
      }
      throw e
    }
    const existing = await loadExisting(supabase)
    const admin = createAdminClient()
    let stopped = false
    const { candidates, questions } = await findRelists(found.listings, existing, async (id) => {
      if (stopped) return null
      try {
        await spendCall(admin)
        return await fetchRelistParent(auth.token, id)
      } catch (e) {
        // 400 and 404 are about that one listing; anything else (limit, eBay down) stops the asking.
        if (!(e instanceof EbayError && (e.status === 400 || e.status === 404))) stopped = true
        console.error("[import ebay] couldn't check a relist; asking the seller instead", { userId, listing: id }, e)
        return null
      }
    })
    const p = planImport(candidates, existing)
    console.log("[import ebay]", { userId, live: found.listings.length, candidates: candidates.length, relist: p.relist.length, questions: questions.length, complete: found.complete })
    if (!candidates.length) {
      throw new UserError(
        found.listings.length
          ? "All your live eBay listings are already in FlipLedger."
          : "No live listings on the eBay account connected to FlipLedger.",
      )
    }
    return { ok: true, data: { ...preview(candidates, p), questions, incomplete: !found.complete } }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}

/** Say what importing listings found by the extension (Mercari) would do. Nothing is saved yet. */
export async function previewImport(input: ImportCandidate[]): Promise<Result<ImportPreview>> {
  try {
    const candidates = candidatesSchema.parse(input)
    if (!candidates.length) throw new UserError("No live listings found.")
    const { supabase } = await requireMember()
    return { ok: true, data: preview(candidates, await plan(supabase, candidates)) }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}

/** Copy a marketplace photo into the seller's own folder. Null if it can't be fetched. */
async function copyPhoto(supabase: SupabaseClient, userId: string, url: string | null): Promise<string | null> {
  if (!url) return null
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) })
    const type = res.headers.get("content-type") ?? ""
    if (!res.ok || !/^image\/(jpeg|png|webp)/.test(type)) return null
    const body = await res.arrayBuffer()
    if (body.byteLength > 10 * 1024 * 1024) return null
    const path = `${userId}/${crypto.randomUUID()}.jpg`
    const { error } = await supabase.storage.from(PHOTO_BUCKET).upload(path, body, { contentType: type.split(";")[0] })
    return error ? null : path
  } catch {
    return null
  }
}

/**
 * Import listings: new inventory items (cost unknown until the seller adds it) and
 * listings on items that already match. Re-plans on the server, so listings imported
 * since the preview are skipped rather than doubled. A relist takes over its item's ended row
 * (the item keeps its cost, photos and quantity).
 */
export async function importListings(
  input: ImportCandidate[],
): Promise<Result<{ created: number; linked: number; relisted: number; skipped: number }>> {
  try {
    const candidates = candidatesSchema.parse(input)
    const { supabase, userId } = await requireMember()
    const existing = await loadExisting(supabase)
    const p = planImport(candidates, existing)
    const now = new Date().toISOString()

    const ended = endedEbayListings(existing)
    let relisted = 0
    for (const { candidate: c, itemId } of p.relist) {
      const old = ended.get(itemId)!
      const update = supabase
        .from("marketplace_listings")
        .update({
          status: "active",
          external_id: c.externalId,
          offer_id: null, // made on ebay.com now, so edits and ending go by item number
          external_url: c.url,
          price_cents: c.priceCents,
          listed_at: now,
          delisted_at: null,
          last_error: null,
          ad_rate: null,
          sync_status: "synced",
          sync_error: null,
          pending_changes: null,
          checked_at: null,
        })
        .eq("id", old.id)
        .eq("status", "delisted")
      // Only the row as it was read: one listed again or sold meanwhile is left alone.
      const { data, error } = await (old.external_id === null ? update.is("external_id", null) : update.eq("external_id", old.external_id)).select("id")
      if (error) throw error
      relisted += data.length
    }

    const photos: (string | null)[] = new Array(p.create.length).fill(null)
    const queue = p.create.map((c, i) => [c, i] as const)
    await Promise.all(
      Array.from({ length: PHOTO_CONCURRENCY }, async () => {
        for (let next = queue.shift(); next; next = queue.shift()) photos[next[1]] = await copyPhoto(supabase, userId, next[0].photoUrl)
      }),
    )

    const newItems = p.create.map((c, i) => ({
      id: crypto.randomUUID(),
      title: c.title,
      status: "inventory",
      quantity: c.quantity ?? 1,
      cost_cents: 0,
      cost_unknown: true,
      description: c.description || null,
      brand: c.brand || null,
      size: c.size || null,
      condition: c.condition,
      list_price_cents: c.priceCents,
      photo_paths: photos[i] ? [photos[i]] : [],
    }))
    if (newItems.length) {
      const { error } = await supabase.from("items").insert(newItems)
      if (error) throw error
    }

    const listing = (c: ImportCandidate, itemId: string) => ({
      item_id: itemId,
      marketplace: c.marketplace,
      status: "active",
      // eBay's item number: how sale sync, delisting and edits find a listing made on ebay.com.
      external_id: c.marketplace === "ebay" ? c.externalId : null,
      external_url: c.url,
      price_cents: c.priceCents,
      listed_at: now,
    })
    const rows = [...p.create.map((c, i) => listing(c, newItems[i].id)), ...p.link.map((l) => listing(l.candidate, l.itemId))]
    if (rows.length) {
      const { error } = await supabase.from("marketplace_listings").insert(rows)
      if (error) throw error
    }
    // So a real import can be confirmed in the Vercel logs (row 269): search "[import done]".
    console.log("[import done]", JSON.stringify({ userId, site: candidates[0]?.marketplace ?? null, created: p.create.length, linked: p.link.length, skipped: p.skip.length }))

    revalidatePath("/", "layout")
    return { ok: true, data: { created: p.create.length, linked: p.link.length, relisted, skipped: p.skip.length + p.relist.length - relisted } }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}

// ---- Sales of items FlipLedger didn't know about (Mercari read by the extension; Poshmark
// read from the public closet's sold filter on the server, row 118) ----

export type SalesPreview = {
  sales: MarketplaceSale[]
  create: number
  skip: number
  /** Same price within a few days of a sale logged by hand: left out (Poshmark only). */
  likelyLogged?: number
  /** Poshmark: the closet's sold list was bigger than one read covers, or a later page failed. */
  incomplete?: boolean
  /** Poshmark: sold listings left out because they sold before the chosen window. */
  older?: number
}

const saleSchema = z
  .object({
    marketplace: z.enum(["mercari", "poshmark"]),
    externalId: z.string().max(40),
    url: z.string().max(400),
    title: z.string().trim().min(1).max(200),
    priceCents: z.number().int().min(0).max(100_000_000).nullable(),
    soldAt: z.string().max(40).nullable(),
    photoUrl: z.string().max(1000).nullable(),
    quantity: z.number().int().min(1).max(100).optional(),
  })
  .refine((c) => LISTING_URL[c.marketplace].exec(c.url)?.[1] === c.externalId, "Not a listing link")
  .refine((c) => c.soldAt === null || !Number.isNaN(Date.parse(c.soldAt)), "Not a date")
  .transform((c) => ({ ...c, photoUrl: c.photoUrl && photoHostAllowed(c.photoUrl) ? c.photoUrl : null }))
const salesSchema = z.array(saleSchema).max(MAX_IMPORT)

/**
 * marketplace_sales' key (marketplace, external_line_id) is shared by every user. Poshmark closets
 * are typed in, so two accounts could import the same closet; a per-user id keeps one from
 * blocking the other. Mercari's are read from the seller's own logged-in account, so they keep
 * Mercari's id.
 */
const saleLineId = (s: Pick<MarketplaceSale, "marketplace" | "externalId">, userId: string) =>
  s.marketplace === "poshmark" ? `${userId}:${s.externalId}` : s.externalId

async function planSales(supabase: SupabaseClient, userId: string, sales: MarketplaceSale[]): Promise<SalesPlan> {
  const plans: SalesPlan = { skip: [], create: [], likelyLogged: [] }
  for (const site of ["mercari", "poshmark"] as const) {
    const these = sales.filter((s) => s.marketplace === site)
    if (!these.length) continue
    const byLine = new Map(these.map((s) => [saleLineId(s, userId), s.externalId]))
    const [listings, recorded, handSales] = await Promise.all([
      allRows(() => supabase.from("marketplace_listings").select("id, marketplace, external_url").eq("marketplace", site)),
      supabase.from("marketplace_sales").select("external_line_id").eq("marketplace", site).in("external_line_id", [...byLine.keys()]),
      site === "poshmark" ? loadHandSales(supabase, these) : Promise.resolve([]),
    ])
    if (recorded.error) throw recorded.error
    const done = (recorded.data ?? []).map((r) => byLine.get(r.external_line_id) ?? r.external_line_id)
    const p = planUntrackedSales(these, { listings, recorded: done, handSales })
    plans.skip.push(...p.skip)
    plans.create.push(...p.create)
    plans.likelyLogged.push(...p.likelyLogged)
  }
  return plans
}

/** Sold items the seller logged by hand (no marketplace_sales row points at them) around these sales' dates. */
async function loadHandSales(supabase: SupabaseClient, sales: MarketplaceSale[]) {
  const times = sales.map((s) => (s.soldAt ? Date.parse(s.soldAt) : NaN)).filter(Number.isFinite)
  if (!times.length) return []
  const pad = HAND_SALE_WINDOW_DAYS * 86_400_000
  const sold = await allRows(() =>
    supabase
      .from("items")
      .select("id, sale_price_cents, sold_at, sales:marketplace_sales(item_id)")
      .eq("status", "sold")
      .gte("sold_at", new Date(Math.min(...times) - pad).toISOString())
      .lte("sold_at", new Date(Math.max(...times) + pad).toISOString()),
  )
  return sold.filter((r) => !r.sales.length)
}

/** How far back "Find Poshmark sales" reads by default. */
const POSH_HISTORY_DAYS = 90

/**
 * Read a public Poshmark closet's sold listings and say what recording them would do (row 118:
 * Poshmark sync only sees listings FlipLedger tracks, so sales made before an import never came in).
 * Nothing is saved yet. `range` "90d" keeps sales from the last 90 days; "all" keeps every one.
 */
export async function findPoshmarkSales(closet: string, range: "90d" | "all"): Promise<Result<SalesPreview>> {
  try {
    const username = poshmarkUsername(closet)
    if (!username) throw new UserError("Enter your Poshmark username, or paste your closet link.")
    z.enum(["90d", "all"]).parse(range)
    const { supabase, userId } = await requireMember()
    let found: MarketplaceSale[]
    let complete: boolean
    try {
      ;({ sales: found, complete } = await fetchPoshmarkSoldCloset(username))
    } catch (e) {
      if (e instanceof PoshmarkClosetError) {
        throw new UserError(
          e.reason === "not_found"
            ? `Couldn't find a Poshmark closet called "${username}". Check the spelling.`
            : "Poshmark didn't let FlipLedger read that closet just now. Try again in a few minutes.",
        )
      }
      throw e
    }
    if (!found.length) throw new UserError(`No sold listings in ${username}'s closet.`)
    const since = Date.now() - POSH_HISTORY_DAYS * 86_400_000
    const sales = range === "all" ? found : found.filter((s) => s.soldAt && Date.parse(s.soldAt) >= since)
    const older = found.length - sales.length
    if (!sales.length) throw new UserError(`No Poshmark sales in the last ${POSH_HISTORY_DAYS} days (${older} older). Pick "Everything" to bring those in.`)
    const p = await planSales(supabase, userId, sales.slice(0, MAX_IMPORT))
    console.log("[posh-history]", JSON.stringify({ step: "preview", username, found: found.length, range, create: p.create.length, skip: p.skip.length, likelyLogged: p.likelyLogged.length }))
    return {
      ok: true,
      data: { sales: sales.slice(0, MAX_IMPORT), create: p.create.length, skip: p.skip.length, likelyLogged: p.likelyLogged.length, incomplete: !complete || sales.length > MAX_IMPORT, older },
    }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}

/** Say what recording sales found by the extension would do. Nothing is saved yet. */
export async function previewSales(input: MarketplaceSale[]): Promise<Result<SalesPreview>> {
  try {
    const sales = salesSchema.parse(input)
    const { supabase, userId } = await requireMember()
    const p = await planSales(supabase, userId, sales)
    return { ok: true, data: { sales, create: p.create.length, skip: p.skip.length, likelyLogged: p.likelyLogged.length } }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}

/**
 * Record sales of items FlipLedger didn't know about as sold items with an unknown cost.
 * Each sale is claimed in marketplace_sales first (external_line_id = Mercari's item ID; Poshmark: user id + listing id),
 * so recording the same sales twice, or from two tabs, only adds them once.
 */
export async function recordSales(input: MarketplaceSale[]): Promise<Result<{ created: number; skipped: number }>> {
  try {
    const sales = salesSchema.parse(input)
    const { supabase, userId } = await requireMember()
    // marketplace_sales has no insert policy; the admin client writes it, always for this user.
    const admin = createAdminClient()
    const p = await planSales(supabase, userId, sales)
    let created = 0
    for (const s of p.create) {
      const { error: claimErr } = await admin
        .from("marketplace_sales")
        .insert({ marketplace: s.marketplace, external_line_id: saleLineId(s, userId), user_id: userId, item_id: null })
      if (claimErr) continue // recorded meanwhile
      try {
        const photo = await copyPhoto(supabase, userId, s.photoUrl)
        const { data: item, error } = await supabase
          .from("items")
          .insert({ ...marketplaceSoldItem(s, userId), photo_paths: photo ? [photo] : [] })
          .select("id")
          .single()
        if (error) throw error
        await admin
          .from("marketplace_sales")
          // The page's price, so the item sheet can tell whether the seller has corrected it (row 368).
          .update({ item_id: item.id, sale_cents: s.priceCents ?? null })
          .eq("marketplace", s.marketplace)
          .eq("external_line_id", saleLineId(s, userId))
          .eq("user_id", userId)
        created++
      } catch (e) {
        await admin.from("marketplace_sales").delete().eq("marketplace", s.marketplace).eq("external_line_id", saleLineId(s, userId)).eq("user_id", userId)
        throw e
      }
    }
    revalidatePath("/", "layout")
    return { ok: true, data: { created, skipped: sales.length - created } }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}
