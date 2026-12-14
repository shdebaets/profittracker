import type { ItemCondition } from "@/lib/marketplaces/registry"

/** A live listing found on a marketplace, not yet in FlipLedger. */
export type ImportCandidate = {
  marketplace: "poshmark" | "mercari" | "ebay"
  /** The marketplace's own listing ID (Poshmark's 24-hex ID, Mercari's m123…, eBay's item number). */
  externalId: string
  url: string
  title: string
  description: string
  priceCents: number | null
  brand: string
  size: string
  condition: ItemCondition | null
  photoUrl: string | null
  /** Units still for sale (eBay); one when the marketplace doesn't say. */
  quantity?: number
  /** eBay only: this is a relist of that item, whose own eBay listing ended (lib/import/relist.ts). */
  relistOf?: string
}

export type ExistingItem = { id: string; title: string | null; status: string }
export type ExistingListing = { item_id: string; marketplace: string; external_url: string | null; status: string }
export type Existing<L extends ExistingListing = ExistingListing> = { items: ExistingItem[]; listings: L[] }

export type ImportPlan = {
  /** Already tracked in FlipLedger (same marketplace listing). */
  skip: ImportCandidate[]
  /** Same title as an inventory item without a listing there yet: add the listing to it. */
  link: { candidate: ImportCandidate; itemId: string }[]
  /** New inventory items. */
  create: ImportCandidate[]
  /** Relisted on eBay under a new number: the item's ended listing row becomes this listing. */
  relist: { candidate: ImportCandidate; itemId: string }[]
}

const ID_IN_URL: Record<string, RegExp> = {
  poshmark: /-([0-9a-f]{24})(?:[/?#]|$)/,
  mercari: /\/item\/(m\d+)/,
  ebay: /\/itm\/(?:[^/?#]*\/)?(\d{9,15})(?:[/?#]|$)/,
}

/** "poshmark:6ae3…" for a saved listing link, or null if the link has no listing ID. */
export function listingKey(marketplace: string, url: string | null): string | null {
  const id = String(url ?? "").match(ID_IN_URL[marketplace] ?? /$^/)?.[1]
  return id ? `${marketplace}:${id}` : null
}

/** Titles compared loosely: case, spacing and punctuation don't matter ("Levi's" = "levis"). */
export const sameTitle = (t: string | null) =>
  String(t ?? "").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim()

/**
 * Unsold items whose eBay listing ended, by item id. Only these rows may be reused for a relist:
 * a live, sold, failed or to-be-delisted row, or a sold item's row, never is.
 */
export function endedEbayListings<L extends ExistingListing>({ items, listings }: Existing<L>): Map<string, L> {
  const unsold = new Set(items.filter((i) => i.status === "inventory").map((i) => i.id))
  return new Map(listings.filter((l) => l.marketplace === "ebay" && l.status === "delisted" && unsold.has(l.item_id)).map((l) => [l.item_id, l]))
}

/**
 * Decide what importing `candidates` does. Matching by title is what joins the same
 * item listed on Poshmark and Mercari: whichever import runs second links to the
 * item the first one created. A title alone never reuses an ended listing's row; only
 * `relistOf` does, and if that row can't be used any more the listing is skipped, not doubled.
 */
export function planImport(
  candidates: ImportCandidate[],
  existing: Existing,
): ImportPlan {
  const ended = endedEbayListings(existing)
  const tracked = new Set(existing.listings.map((l) => listingKey(l.marketplace, l.external_url)).filter(Boolean))
  const listedOn = new Set(existing.listings.map((l) => `${l.item_id}:${l.marketplace}`))
  const byTitle = new Map<string, string[]>()
  for (const i of existing.items) {
    if (i.status !== "inventory" || !sameTitle(i.title)) continue
    byTitle.set(sameTitle(i.title), [...(byTitle.get(sameTitle(i.title)) ?? []), i.id])
  }

  const plan: ImportPlan = { skip: [], link: [], create: [], relist: [] }
  const seen = new Set<string>()
  for (const c of candidates) {
    const key = `${c.marketplace}:${c.externalId}`
    if (seen.has(key)) continue
    seen.add(key)
    if (tracked.has(key)) {
      plan.skip.push(c)
      continue
    }
    if (c.relistOf) {
      // delete() so two listings can't take the same row.
      if (c.marketplace === "ebay" && ended.delete(c.relistOf)) plan.relist.push({ candidate: c, itemId: c.relistOf })
      else plan.skip.push(c)
      continue
    }
    const itemId = byTitle.get(sameTitle(c.title))?.find((id) => !listedOn.has(`${id}:${c.marketplace}`))
    if (itemId) {
      listedOn.add(`${itemId}:${c.marketplace}`)
      plan.link.push({ candidate: c, itemId })
    } else plan.create.push(c)
  }
  return plan
}
