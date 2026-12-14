import { isItemId } from "@/lib/sales/untracked"
import { endedEbayListings, listingKey, sameTitle, type Existing, type ExistingListing, type ImportCandidate } from "./plan"

// An item relisted on eBay gets a new item number, while its old, ended row still holds the item's
// one eBay slot. This decides which live listings are relists of which items. Two different items
// can share a title, so a title match alone is only ever a question for the seller.

type EbayFound = ImportCandidate & { sku: string | null }
type EndedListing = ExistingListing & { price_cents: number | null; delisted_at: string | null }

/** A live listing that may be a relist; the seller decides. */
export type RelistQuestion = {
  externalId: string
  itemId: string
  title: string
  priceCents: number | null
  oldUrl: string | null
  oldPriceCents: number | null
  endedAt: string | null
}

/** eBay lookups per import; listings past this become questions. */
export const MAX_RELIST_LOOKUPS = 25
const AT_ONCE = 5

const groupBy = <T>(list: T[], key: (t: T) => string) => {
  const out = new Map<string, T[]>()
  for (const t of list) out.set(key(t), [...(out.get(key(t)) ?? []), t])
  return out
}

/**
 * Turn the seller's live eBay listings into import candidates, marking relists (`relistOf`) when:
 * - the SKU is one of our item ids (FlipLedger's own listing, relisted on eBay) and no other live
 *   listing has it. Any other listing with such a SKU is already tracked and left out.
 * - the title matches an ended item and eBay names that item's old listing as the original.
 * What eBay can't confirm becomes a question, if exactly one unsold item and one new listing have
 * the title. `parentOf` asks eBay for a listing's original (null = none); a failed lookup counts as
 * not confirmed.
 */
export async function findRelists(
  found: EbayFound[],
  existing: Existing<EndedListing>,
  parentOf: (externalId: string) => Promise<string | null>,
): Promise<{ candidates: ImportCandidate[]; questions: RelistQuestion[] }> {
  const ended = endedEbayListings(existing)
  const tracked = new Set(existing.listings.map((l) => listingKey(l.marketplace, l.external_url)))
  const isNew = (c: ImportCandidate) => !tracked.has(`ebay:${c.externalId}`)
  const proven = new Map<string, string>() // listing number → item id

  const own = found.filter((l) => isItemId(l.sku))
  for (const [sku, live] of groupBy(own, (l) => l.sku!.toLowerCase())) {
    if (live.length === 1 && isNew(live[0]) && ended.has(sku)) proven.set(live[0].externalId, sku)
  }

  const others = found.filter((l) => !isItemId(l.sku))
  const itemsByTitle = groupBy(existing.items.filter((i) => i.status === "inventory" && sameTitle(i.title)), (i) => sameTitle(i.title))
  const newByTitle = groupBy(others.filter(isNew), (l) => sameTitle(l.title))
  const taken = new Set(proven.values())
  const endedWithTitle = (title: string) => (itemsByTitle.get(title) ?? []).filter((i) => ended.has(i.id) && !taken.has(i.id))
  const suspects = others.filter((l) => isNew(l) && endedWithTitle(sameTitle(l.title)).length)

  const parents = new Map<string, string | null>()
  const queue = suspects.slice(0, MAX_RELIST_LOOKUPS)
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let l = queue.shift(); l; l = queue.shift()) parents.set(l.externalId, await parentOf(l.externalId).catch(() => null))
    }),
  )
  const relistsByItem = new Map<string, string[]>()
  for (const l of suspects) {
    const parent = parents.get(l.externalId)
    const item = parent && endedWithTitle(sameTitle(l.title)).find((i) => listingKey("ebay", ended.get(i.id)!.external_url) === `ebay:${parent}`)
    if (item) relistsByItem.set(item.id, [...(relistsByItem.get(item.id) ?? []), l.externalId])
  }
  // One old listing relisted twice, both live: nothing says which one is this item.
  for (const [itemId, ids] of relistsByItem) if (ids.length === 1) proven.set(ids[0], itemId)

  const questions: RelistQuestion[] = []
  for (const l of suspects) {
    const title = sameTitle(l.title)
    if (proven.has(l.externalId) || newByTitle.get(title)!.length !== 1 || itemsByTitle.get(title)!.length !== 1) continue
    const itemId = itemsByTitle.get(title)![0].id
    const old = ended.get(itemId)!
    questions.push({
      externalId: l.externalId, itemId, title: l.title, priceCents: l.priceCents,
      oldUrl: old.external_url, oldPriceCents: old.price_cents, endedAt: old.delisted_at,
    })
  }

  const candidates = found
    .filter((l) => !isItemId(l.sku) || proven.has(l.externalId))
    .map(({ sku: _sku, ...c }) => (void _sku, proven.has(c.externalId) ? { ...c, relistOf: proven.get(c.externalId) } : c))
  return { candidates, questions }
}
