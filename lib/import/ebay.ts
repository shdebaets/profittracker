import type { ItemCondition } from "@/lib/marketplaces/registry"
import type { ImportCandidate } from "./plan"

// Reading a seller's live eBay listings (tracker row 269). The REST Inventory API only knows
// listings made through it, so listings made on ebay.com come from the Trading API's
// GetMyeBaySelling ActiveList, which answers XML. Parsing is pure and tested here; the call
// itself is in lib/marketplaces/ebay/listings.ts.

/** Listings per page (Trading API maximum). */
export const EBAY_PAGE_SIZE = 200
/** 25 pages = 5,000 listings; bigger stores get what was read and an "incomplete" note. */
export const EBAY_MAX_PAGES = 25

export const EBAY_PHOTO_HOST = "i.ebayimg.com"

export function activeListRequest(page: number): string {
  return (
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<GetMyeBaySellingRequest xmlns="urn:ebay:apis:eBLBaseComponents">' +
    "<ActiveList><Include>true</Include>" +
    `<Pagination><EntriesPerPage>${EBAY_PAGE_SIZE}</EntriesPerPage><PageNumber>${page}</PageNumber></Pagination>` +
    "</ActiveList>" +
    "<DetailLevel>ReturnAll</DetailLevel>" +
    "</GetMyeBaySellingRequest>"
  )
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }
export const xmlText = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
      e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e.toLowerCase()],
    )
    .trim()

/** Text of the first <tag …>…</tag> in `xml` (attributes allowed), or null. */
export function tag(xml: string, name: string): string | null {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`))
  return m ? xmlText(m[1]) : null
}

// eBay condition IDs → FlipLedger's conditions. Anything else (refurbished, for parts) stays unset.
const CONDITIONS: Record<string, ItemCondition> = {
  "1000": "new_with_tags",
  "1500": "new",
  "1750": "new",
  "2750": "like_new",
  "3000": "good",
  "4000": "like_new",
  "5000": "good",
  "6000": "fair",
}

/** eBay serves gallery thumbnails (s-l140); ask for the large version of the same picture. */
export function largePhoto(url: string | null): string | null {
  if (!url) return null
  try {
    const u = new URL(url)
    if (u.protocol !== "https:" || u.hostname !== EBAY_PHOTO_HOST) return null
    return url.replace(/\/s-l\d+\.(jpg|jpeg|png|webp)/i, "/s-l1600.$1")
  } catch {
    return null
  }
}

const price = (s: string | null) => {
  const n = Number(s)
  return s && Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null
}

export class EbayListError extends Error {
  constructor(message: string, readonly code: string | null) {
    super(message)
    this.name = "EbayListError"
  }
}

export type EbayActivePage = { listings: (ImportCandidate & { quantity: number; sku: string | null })[]; totalPages: number }

/** One page of GetMyeBaySelling's answer. Throws EbayListError when eBay says Failure. */
export function parseActiveList(xml: string): EbayActivePage {
  const ack = tag(xml, "Ack")
  if (ack === "Failure" || (!ack && !xml.includes("GetMyeBaySellingResponse"))) {
    const errors = xml.match(/<Errors>[\s\S]*?<\/Errors>/g) ?? []
    const first = errors.find((e) => tag(e, "SeverityCode") === "Error") ?? errors[0] ?? ""
    throw new EbayListError(tag(first, "LongMessage") ?? tag(first, "ShortMessage") ?? "eBay didn't return your listings.", tag(first, "ErrorCode"))
  }
  const active = xml.match(/<ActiveList>([\s\S]*?)<\/ActiveList>/)?.[1] ?? ""
  const totalPages = Number(tag(active.match(/<PaginationResult>[\s\S]*?<\/PaginationResult>/)?.[0] ?? "", "TotalNumberOfPages")) || 1
  const listings: EbayActivePage["listings"] = []
  for (const item of active.match(/<Item>[\s\S]*?<\/Item>/g) ?? []) {
    const id = tag(item, "ItemID")
    const title = tag(item, "Title")
    if (!id || !/^\d{9,15}$/.test(id) || !title) continue
    const selling = item.match(/<SellingStatus>[\s\S]*?<\/SellingStatus>/)?.[0] ?? ""
    const qty = Number(tag(item, "QuantityAvailable") ?? tag(item, "Quantity") ?? 1)
    listings.push({
      marketplace: "ebay",
      externalId: id,
      url: `https://www.ebay.com/itm/${id}`,
      title: title.slice(0, 200),
      description: "",
      priceCents: price(tag(selling, "CurrentPrice")) ?? price(tag(item, "BuyItNowPrice")),
      brand: "",
      size: "",
      condition: CONDITIONS[tag(item, "ConditionID") ?? ""] ?? null,
      photoUrl: largePhoto(tag(item.match(/<PictureDetails>[\s\S]*?<\/PictureDetails>/)?.[0] ?? "", "GalleryURL")),
      quantity: Number.isInteger(qty) && qty > 0 ? Math.min(qty, 999) : 1,
      sku: tag(item, "SKU") || null,
    })
  }
  return { listings, totalPages }
}
