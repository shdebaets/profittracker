"use client"

// Talks to the FlipLedger Chrome extension (extension/ in this repo) through
// window.postMessage. The extension's content script on this site relays to it
// (or, for the old Web Store build, the helper window does: lib/extension-helper.ts).
import { useEffect, useState } from "react"
import { listenForHelper, sendToExtension } from "@/lib/extension-helper"
import type { ImportCandidate } from "@/lib/import/plan"
import type { JobProgress } from "@/lib/crosslist/list-jobs"
import type { MarketplaceId } from "@/lib/marketplaces/registry"
import type { MarketplaceSale } from "@/lib/sales/untracked"

const EXT_SOURCE = "flipledger-ext"

export type ExtListing = {
  itemId: string
  title: string
  description: string
  priceCents: number | null
  condition: string | null
  brand: string
  size: string
  photoUrls: string[]
  /** The category menu path per site: the seller's saved one, else the AI's (extension 0.11.0+ tries it
   *  before its own guess; Facebook's from 0.14.0). */
  categoryPaths?: { mercari?: string[]; poshmark?: string[]; facebook?: string[] }
  /** The AI's short Facebook title (0.11.0+). */
  facebookTitle?: string
  /** Poshmark's "Original price" in cents (0.14.0+ fills it). */
  originalPriceCents?: number
  /** Mercari's shipping choice (0.14.0+ picks it). */
  mercariShipping?: { payer: "buyer" | "seller"; method: "prepaid" | "own" }
  /** Packed weight in ounces, for Mercari's prepaid label (0.14.0+). */
  packageWeightOz?: number
}

export type ExtResult =
  | { type: "LISTED"; jobId: string; marketplace: MarketplaceId; itemId: string; url: string | null }
  | { type: "DELISTED"; jobId: string; marketplace: MarketplaceId; listingId: string; itemId: string }
  | { type: "EDITED"; jobId: string; marketplace: MarketplaceId; listingId: string; itemId: string }
  | { type: "OFFERED"; jobId: string; marketplace: MarketplaceId; listingId: string; itemId: string; offerCents: number }
  | { type: "ERROR"; jobId?: string; marketplace?: MarketplaceId; error: string }

type ExtInfo = {
  version: string
  marketplaces: MarketplaceId[]
  /** Reached through the helper window, which has to stay open. */
  helper: boolean
}

/** Jobs started from this tab, so a LISTED result can be saved with its price. */
export const pendingJobs = new Map<string, { priceCents: number | null }>()

/** The installed extension (version + supported marketplaces), or null. */
export function useExtension() {
  const [info, setInfo] = useState<ExtInfo | null>(null)
  /** The extension was updated while this page was open: it can't be used until a reload. */
  const [stale, setStale] = useState(false)
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.source !== window || e.data?.source !== EXT_SOURCE) return
      if (e.data.type === "READY") setInfo({ version: e.data.version, marketplaces: e.data.marketplaces ?? [], helper: e.data.helper === true })
      else if (e.data.type === "GONE" || e.data.type === "STALE") setInfo(null)
      if (e.data.type === "STALE") setStale(true)
    }
    listenForHelper()
    window.addEventListener("message", onMsg)
    // The content script may have announced itself before we mounted; ask again.
    sendToExtension({ type: "PING" })
    return () => window.removeEventListener("message", onMsg)
  }, [])
  return {
    info,
    stale,
    supports: (m: MarketplaceId) => !!info?.marketplaces.includes(m),
  }
}

/**
 * Fill a listing on a site. With `background` (the desktop lister, extension 0.14.0+) the site's tab
 * opens without taking focus; it still only publishes by itself when this computer turned on
 * "Publish automatically". Returns the job id, for its progress and for Stop / Show the tab.
 */
export function listWithExtension(marketplace: MarketplaceId, listing: ExtListing, opts: { background?: boolean } = {}) {
  const jobId = crypto.randomUUID()
  pendingJobs.set(jobId, { priceCents: listing.priceCents })
  const autoPublish = autoPublishEnabled() && extensionAtLeast(5)
  const background = !!opts.background && extensionCanBackground()
  sendToExtension({ type: "LIST", jobId, marketplace, listing, autoPublish, background })
  return jobId
}

/** Background tabs, progress, Stop and Show the tab arrived in extension 0.14.0. */
export const extensionCanBackground = () => extensionAtLeast(14)

/** Stop a listing job: no auto-publish; the filled form waits in its tab for the seller. */
export const stopExtensionJob = (jobId: string) => sendToExtension({ type: "STOP", jobId })

/** Bring a job's tab to the front. */
export const showExtensionTab = (jobId: string) => sendToExtension({ type: "SHOW_TAB", jobId })

/** Progress of a listing job (0.14.0+): filling, the auto-publish countdown, publishing, or needs the seller. */
export function onExtensionProgress(handler: (jobId: string, p: JobProgress) => void) {
  const onMsg = (e: MessageEvent) => {
    if (e.source !== window || e.origin !== location.origin) return
    const d = e.data
    if (d?.source !== EXT_SOURCE || d.type !== "PROGRESS" || typeof d.jobId !== "string") return
    if (!["filling", "countdown", "publishing", "needs_you"].includes(d.state)) return
    handler(d.jobId, {
      state: d.state,
      seconds: typeof d.seconds === "number" ? d.seconds : undefined,
      note: typeof d.note === "string" ? d.note.slice(0, 300) : undefined,
    })
  }
  window.addEventListener("message", onMsg)
  return () => window.removeEventListener("message", onMsg)
}

export function delistWithExtension(
  marketplace: MarketplaceId,
  job: { listingId: string; itemId: string; url: string | null; title: string; auto?: boolean },
) {
  sendToExtension({ type: "DELIST", jobId: crypto.randomUUID(), marketplace, ...job })
}

/** Edit once, update everywhere on a site with no API: the extension fills the changes on its edit page. */
export function editWithExtension(
  marketplace: MarketplaceId,
  job: {
    listingId: string
    itemId: string
    url: string
    title: string
    changes: { title?: string; description?: string; priceCents?: number; quantity?: number; photoPaths?: string[] }
    /** The item's photos when they changed; 0.11.0+ adds them to the site's edit form. */
    photoUrls?: string[]
  },
) {
  sendToExtension({ type: "EDIT", jobId: crypto.randomUUID(), marketplace, ...job })
}

/** Smart Offers on Poshmark/Mercari: the extension opens the listing and fills the offer form; the seller sends it. */
export function offerWithExtension(
  marketplace: MarketplaceId,
  job: { listingId: string; itemId: string; url: string; title: string; offerCents: number },
) {
  sendToExtension({ type: "OFFER", jobId: crypto.randomUUID(), marketplace, ...job })
}

/** Filling offers arrived in extension 0.9.0, with edits. */
export const extensionCanOffer = () => extensionAtLeast(9)

/** Filling edits on Poshmark, Mercari and Facebook arrived in extension 0.9.0 (quantity and photos in 0.11.0). */
export const extensionCanEdit = () => extensionAtLeast(9)

export function onExtensionResult(handler: (r: ExtResult) => void) {
  const onMsg = (e: MessageEvent) => {
    if (e.source !== window || e.origin !== location.origin) return
    const d = e.data
    if (d?.source !== EXT_SOURCE || !["LISTED", "DELISTED", "EDITED", "OFFERED", "ERROR"].includes(d.type)) return
    handler(d as ExtResult)
  }
  window.addEventListener("message", onMsg)
  return () => window.removeEventListener("message", onMsg)
}

export type ExtSaleCheck = { listingId: string; state: "sold" | "available" | "unavailable" | "unknown"; priceCents: number | null }

/**
 * Ask the extension to read each listing's public page and say whether it sold.
 * Resolves null when the extension isn't installed, is too old, or doesn't answer.
 */
export function checkSalesWithExtension(listings: { listingId: string; marketplace: string; url: string }[]): Promise<ExtSaleCheck[] | null> {
  if (!document.documentElement.hasAttribute("data-flipledger-ext")) return Promise.resolve(null)
  const jobId = crypto.randomUUID()
  return new Promise((resolve) => {
    const finish = (r: ExtSaleCheck[] | null) => {
      clearTimeout(timer)
      window.removeEventListener("message", onMsg)
      resolve(r)
    }
    const onMsg = (e: MessageEvent) => {
      if (e.source !== window || e.origin !== location.origin) return
      const d = e.data
      if (d?.source === EXT_SOURCE && d.type === "SALES" && d.jobId === jobId) finish(Array.isArray(d.results) ? d.results : null)
    }
    const timer = setTimeout(() => finish(null), 60_000)
    window.addEventListener("message", onMsg)
    sendToExtension({ type: "CHECK_SALES", jobId, listings })
  })
}

// Per-computer switches for what the extension may do by itself. Off unless the seller turned them on.
function readFlag(key: string) {
  try {
    return localStorage.getItem(key) === "1"
  } catch {
    return false
  }
}
function writeFlag(key: string, on: boolean) {
  try {
    if (on) localStorage.setItem(key, "1")
    else localStorage.removeItem(key)
  } catch {
    // Blocked storage: the setting just stays off.
  }
}

const AUTO_DELIST_KEY = "flipledger-auto-delist"
const AUTO_PUBLISH_KEY = "flipledger-auto-publish"

/** Whether this computer's extension may take listings down by itself. */
export const autoDelistEnabled = () => readFlag(AUTO_DELIST_KEY)
export const setAutoDelist = (on: boolean) => writeFlag(AUTO_DELIST_KEY, on)

/** Whether this computer's extension may click Publish after filling a listing in. */
export const autoPublishEnabled = () => readFlag(AUTO_PUBLISH_KEY)
export const setAutoPublish = (on: boolean) => writeFlag(AUTO_PUBLISH_KEY, on)

/** The installed extension is at least 0.minor.patch. */
function extensionAtLeast(minor: number, patch = 0) {
  const [major, mi, pa = 0] = (document.documentElement.getAttribute("data-flipledger-ext") ?? "0.0").split(".").map(Number)
  return major > 0 || mi > minor || (mi === minor && pa >= patch)
}

/** Older extensions don't know auto-delist and would open a normal tab for each listing. */
export const extensionCanAutoDelist = () => extensionAtLeast(3)

/** Importing Mercari listings arrived in extension 0.6.0. */
export const extensionCanImport = () => extensionAtLeast(6)

/** Reading the seller's Mercari sold lists arrived in extension 0.7.0. */
export const extensionCanImportSales = () => extensionAtLeast(7)

/**
 * Ask the extension to read the seller's live Mercari listings (it opens their listings
 * page in a background tab, then reads each listing). Needs them logged in to Mercari in Chrome.
 */
export function importWithExtension(marketplace: "mercari"): Promise<{ ok: true; candidates: ImportCandidate[] } | { ok: false; error: string }> {
  const jobId = crypto.randomUUID()
  return new Promise((resolve) => {
    const finish = (r: { ok: true; candidates: ImportCandidate[] } | { ok: false; error: string }) => {
      clearTimeout(timer)
      window.removeEventListener("message", onMsg)
      resolve(r)
    }
    const onMsg = (e: MessageEvent) => {
      if (e.source !== window || e.origin !== location.origin) return
      const d = e.data
      if (d?.source !== EXT_SOURCE || d.jobId !== jobId) return
      if (d.type === "IMPORTED") finish({ ok: true, candidates: Array.isArray(d.candidates) ? d.candidates : [] })
      else if (d.type === "ERROR") finish({ ok: false, error: d.error })
    }
    const timer = setTimeout(() => finish({ ok: false, error: "The extension took too long. Try again with Mercari open in Chrome." }), 5 * 60_000)
    window.addEventListener("message", onMsg)
    sendToExtension({ type: "IMPORT", jobId, marketplace })
  })
}

/**
 * Ask the extension to read the seller's Mercari sold lists (a tab opens on them, collects
 * the sold items, then each item's page is read). Only reads; it doesn't click anything.
 */
export function importSalesWithExtension(marketplace: "mercari"): Promise<{ ok: true; sales: MarketplaceSale[] } | { ok: false; error: string }> {
  const jobId = crypto.randomUUID()
  return new Promise((resolve) => {
    const finish = (r: { ok: true; sales: MarketplaceSale[] } | { ok: false; error: string }) => {
      clearTimeout(timer)
      window.removeEventListener("message", onMsg)
      resolve(r)
    }
    const onMsg = (e: MessageEvent) => {
      if (e.source !== window || e.origin !== location.origin) return
      const d = e.data
      if (d?.source !== EXT_SOURCE || d.jobId !== jobId) return
      if (d.type === "SOLD_ITEMS") finish({ ok: true, sales: Array.isArray(d.sales) ? d.sales : [] })
      else if (d.type === "ERROR") finish({ ok: false, error: d.error })
    }
    const timer = setTimeout(() => finish({ ok: false, error: "The extension took too long. Try again with Mercari open in Chrome." }), 5 * 60_000)
    window.addEventListener("message", onMsg)
    sendToExtension({ type: "IMPORT_SALES", jobId, marketplace })
  })
}

/** Reading eBay sold prices for comps arrived in extension 0.8.0. */
export const extensionCanCollectComps = () => extensionAtLeast(8)

/** Paging through eBay's sold results (page 2 and on) arrived in extension 0.13.0. */
export const extensionCanPageComps = () => extensionAtLeast(13)

export type SoldCompRow = {
  external_id: string
  title: string
  price: number
  shipping: number | null
  sold_on: string
  best_offer: boolean
  condition: string | null
  auction?: boolean
}

type SoldPage = { ok: true; rows: SoldCompRow[]; total: number | null; cards: number | null } | { ok: false; error: string }

/** Ask the extension to read eBay's public sold listings for a search (background tab, read only). */
export function collectSoldWithExtension(
  query: string,
  /** The words to search (soldPhrase); extension 0.10.0+ also reads eBay's result count. */
  phrase?: string,
  /** eBay results page, 240 a page (extension 0.13.0+). */
  page = 1,
): Promise<SoldPage> {
  const jobId = crypto.randomUUID()
  return new Promise((resolve) => {
    const finish = (r: SoldPage) => {
      clearTimeout(timer)
      window.removeEventListener("message", onMsg)
      resolve(r)
    }
    const onMsg = (e: MessageEvent) => {
      if (e.source !== window || e.origin !== location.origin) return
      const d = e.data
      if (d?.source !== EXT_SOURCE || d.jobId !== jobId) return
      if (d.type === "SOLD_COMPS")
        finish({ ok: true, rows: Array.isArray(d.rows) ? d.rows : [], total: typeof d.total === "number" ? d.total : null, cards: typeof d.cards === "number" ? d.cards : null })
      else if (d.type === "ERROR") finish({ ok: false, error: d.error })
    }
    const timer = setTimeout(() => finish({ ok: false, error: "eBay didn't show its sold listings. Since July 2026 eBay only shows them to signed-in members: sign in at ebay.com in this Chrome, then try again." }), 45_000)
    window.addEventListener("message", onMsg)
    sendToExtension({ type: "COMPS", jobId, query, phrase: phrase ?? query, page })
  })
}
