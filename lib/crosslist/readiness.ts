// Tracker row 232 (UncFlips, Dec 2026): each marketplace says "Ready to list" or how many fields
// are left. Every site needs the shared details (missingDetails) and a category; Poshmark also its
// original price and Mercari its shipping (missingFor). eBay's item specifics are checked in its form.
import { toCents } from "@/lib/money"
import type { MarketplaceId } from "@/lib/marketplaces/registry"
import type { SiteFields } from "@/lib/crosslist/site-fields"

export type ReadinessInput = {
  photos: number
  title: string
  description: string
  price: string
  condition: string
}

/** The listing details still missing, in the order the form shows them. Empty = ready to list. */
export function missingDetails(d: ReadinessInput): string[] {
  const missing: string[] = []
  if (d.photos < 1) missing.push("Photo")
  if (!d.title.trim()) missing.push("Title")
  if (!d.description.trim()) missing.push("Description")
  if (!d.condition) missing.push("Condition")
  if (toCents(d.price) <= 0) missing.push("Price")
  return missing
}

export type SiteReadinessInput = ReadinessInput & {
  /** What the seller saved for this site (items.site_fields[site]). */
  fields?: SiteFields
  /** The AI's category for this site ("Write it from photos"), which the extension uses when nothing is saved. */
  aiCategory?: string[]
}

/** What this one site still needs before it can be listed, in form order. Empty = ready to list. */
export function missingFor(site: MarketplaceId, d: SiteReadinessInput): string[] {
  const missing = missingDetails(d)
  missing.push(...siteMissing(site, d))
  return missing
}

/** Only the site's own fields (category, original price, shipping): shown under its section. */
export function siteMissing(site: MarketplaceId, d: Pick<SiteReadinessInput, "fields" | "aiCategory">): string[] {
  const f = d.fields ?? {}
  const missing: string[] = []
  const hasCategory = site === "ebay" ? !!f.categoryId : !!f.category?.trim() || (d.aiCategory?.length ?? 0) > 0
  if (!hasCategory) missing.push("Category")
  if (site === "poshmark" && !(f.originalPriceCents && f.originalPriceCents > 0)) missing.push("Original price")
  if (site === "mercari" && !f.shipping) missing.push("Shipping")
  return missing
}

/** The AI category for a site, where "Write it from photos" gives one (Mercari and Poshmark). */
export function aiCategoryFor(site: MarketplaceId, hints: { mercariCategory: string[]; poshmarkCategory: string[] } | null): string[] {
  if (!hints) return []
  return site === "mercari" ? hints.mercariCategory : site === "poshmark" ? hints.poshmarkCategory : []
}
