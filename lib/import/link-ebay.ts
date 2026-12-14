import { sameTitle } from "./plan"

// "Already on eBay?" (tracker row 295): attach a listing the seller made on eBay to an item they
// already have in FlipLedger. Pure parts; the action is app/(app)/actions/link-ebay.ts.

/**
 * The item number in what a seller pasted: the bare number, an eBay link in any of its forms, or
 * the share text with a link in it. Null when there isn't one (ebay.us short links carry no number).
 */
export function ebayItemNumber(input: string): string | null {
  const text = input.trim()
  const bare = text.replace(/[\s#-]/g, "")
  if (/^\d{9,15}$/.test(bare)) return bare
  const link = text.match(/(?<![\w.-])(?:https?:\/\/)?(?:[\w-]+\.)*ebay\.[a-z]{2,3}(?:\.[a-z]{2})?\/\S*/i)?.[0]
  if (!link) return null
  try {
    const u = new URL(/^https?:/i.test(link) ? link : `https://${link}`)
    const id = u.pathname.match(/\/itm\/(?:[^/]+\/)?(\d{9,15})(?:\/|$)/)?.[1] ?? u.searchParams.get("item") ?? u.searchParams.get("itemId")
    return id && /^\d{9,15}$/.test(id) ? id : null
  } catch {
    return null
  }
}

export const isEbayShortLink = (input: string) => /(?:^|[\s/.])ebay\.us\//i.test(input)

/** One live eBay listing the seller can pick. */
export type LinkChoice = {
  externalId: string
  url: string
  title: string
  priceCents: number | null
  photoUrl: string | null
  /** The title looks like this item's. */
  likely: boolean
  /** Already on another FlipLedger item (for example one that Import created); picking it moves it. */
  onItem: string | null
}

const words = (t: string | null) => new Set(sameTitle(t).split(" ").filter((w) => w.length > 1))

/** How much of the shorter title's words the other one has: 0 to 1. */
export function titleOverlap(a: string | null, b: string | null): number {
  const [x, y] = [words(a), words(b)]
  const [small, big] = x.size <= y.size ? [x, y] : [y, x]
  if (!small.size) return 0
  return [...small].filter((w) => big.has(w)).length / small.size
}

const LIKELY = 0.6

/** Most likely first, then listings not in FlipLedger yet, then ones on other items. */
export function rankChoices(title: string | null, list: Omit<LinkChoice, "likely">[]): LinkChoice[] {
  return list
    .map((l) => ({ l, score: titleOverlap(title, l.title) }))
    .sort((a, b) => (b.score >= LIKELY ? b.score : 0) - (a.score >= LIKELY ? a.score : 0) || Number(!!a.l.onItem) - Number(!!b.l.onItem))
    .map(({ l, score }) => ({ ...l, likely: score >= LIKELY }))
}

type Row = { item_id: string; status: string; offer_id: string | null; item: { title: string | null; status: string } | null }

/**
 * Whether a live listing can go on `itemId`.
 * - "free": on no other item.
 * - "move": on another unsold item as an imported listing, so it can be moved.
 * - "fixed": it belongs to another item for good. FlipLedger made it there (its sales come back
 *   under that item's ID), or that item already sold.
 */
export function linkState(itemId: string, skuItemId: string | null, rows: Row[]): { state: "free" | "move" | "fixed"; other: Row | null } {
  const other = rows.find((r) => r.item_id !== itemId) ?? null
  if (skuItemId && skuItemId !== itemId) return { state: "fixed", other }
  if (!other) return { state: "free", other: null }
  const movable = !other.offer_id && other.status !== "sold" && other.item?.status === "inventory"
  return { state: movable ? "move" : "fixed", other }
}
