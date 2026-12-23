// What one marketplace needs on top of the shared listing details (Unc's one-page lister, row 232):
// its category, Poshmark's original price and Mercari's shipping. Stored per item in
// items.site_fields (migration 0046), keyed by marketplace. Pure, so the rules are unit tested.
import { z } from "zod"
import type { MarketplaceId } from "@/lib/marketplaces/registry"

/** Mercari's shipping choice: who pays, and Mercari's prepaid label or the seller's own. */
export type MercariShipping = { payer: "buyer" | "seller"; method: "prepaid" | "own" }

export type SiteFields = {
  /** The site's category as menu texts joined with " > " (eBay: the picked category's path). */
  category?: string
  /** eBay only: the picked category's id, so the List on eBay form can open on it again. */
  categoryId?: string
  /** Poshmark only: "Original price" (what it cost new), in cents. */
  originalPriceCents?: number
  /** Mercari only. */
  shipping?: MercariShipping
}

export type ItemSiteFields = Partial<Record<MarketplaceId, SiteFields>>

const shipping = z.object({ payer: z.enum(["buyer", "seller"]), method: z.enum(["prepaid", "own"]) })

/** One save from the app: a key set to null is removed. */
export const siteFieldsPatch = z
  .object({
    category: z.string().trim().max(300).nullable().optional(),
    categoryId: z.string().regex(/^\d{1,12}$/).nullable().optional(),
    originalPriceCents: z.number().int().min(1).max(100_000_000).nullable().optional(),
    shipping: shipping.nullable().optional(),
  })
  .strict()
export type SiteFieldsPatch = z.infer<typeof siteFieldsPatch>

/** Which keys each site may have; anything else is refused. */
const ALLOWED: Record<MarketplaceId, (keyof SiteFields)[]> = {
  ebay: ["category", "categoryId"],
  poshmark: ["category", "originalPriceCents"],
  mercari: ["category", "shipping"],
  facebook: ["category"],
  depop: ["category"],
  vinted: ["category"],
  etsy: [],
}

export function allowedKeys(site: MarketplaceId) {
  return ALLOWED[site]
}

/** The saved fields, tolerant of anything odd in the column (old rows, hand edits). */
export function readSiteFields(raw: unknown): ItemSiteFields {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {}
  const out: ItemSiteFields = {}
  for (const [site, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!(site in ALLOWED) || !value || typeof value !== "object") continue
    const v = value as Record<string, unknown>
    const f: SiteFields = {}
    if (typeof v.category === "string" && v.category.trim()) f.category = v.category.trim()
    if (typeof v.categoryId === "string" && /^\d{1,12}$/.test(v.categoryId)) f.categoryId = v.categoryId
    if (Number.isInteger(v.originalPriceCents) && (v.originalPriceCents as number) > 0) f.originalPriceCents = v.originalPriceCents as number
    const s = shipping.safeParse(v.shipping)
    if (s.success) f.shipping = s.data
    for (const k of Object.keys(f) as (keyof SiteFields)[]) if (!ALLOWED[site as MarketplaceId].includes(k)) delete f[k]
    if (Object.keys(f).length) out[site as MarketplaceId] = f
  }
  return out
}

/**
 * The column after one save for one site. Null (or an empty category) removes a key, and a
 * site left with nothing is dropped. Throws on a key that site doesn't take.
 */
export function mergeSiteFields(current: unknown, site: MarketplaceId, patch: SiteFieldsPatch): ItemSiteFields {
  const all = readSiteFields(current)
  const next: SiteFields = { ...all[site] }
  for (const [k, v] of Object.entries(patch) as [keyof SiteFields, unknown][]) {
    if (v === undefined) continue
    if (!ALLOWED[site].includes(k)) throw new Error(`${site} has no ${k}`)
    if (v === null || (typeof v === "string" && !v.trim())) delete next[k]
    else (next as Record<string, unknown>)[k] = typeof v === "string" ? v.trim() : v
  }
  const out = { ...all }
  if (Object.keys(next).length) out[site] = next
  else delete out[site]
  return out
}

/** "Men > Tops > Hoodies" as menu texts, for the extension's category picker. */
export function categoryLevels(category: string | undefined): string[] {
  return (category ?? "").split(/\s*[>›]\s*/).map((s) => s.trim()).filter(Boolean).slice(0, 6)
}
