// eBay's Trading API (XML), for listings made on ebay.com rather than through FlipLedger (tracker
// row 269). The REST Inventory API can't see or change those: they have no SKU/offer of ours.
// Imported eBay listings are marketplace_listings rows with external_id set and offer_id null.
import "server-only"
import { activeListRequest, EBAY_MAX_PAGES, EbayListError, parseActiveList, tag, type EbayActivePage } from "@/lib/import/ebay"
import { ebayConfig, EbayError } from "./client"
import { ebayTitle } from "./mapping"

const COMPAT_LEVEL = "1349"

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

/** One Trading API call with the seller's OAuth token. Returns the raw XML; parse with lib/import/ebay. */
async function tradingCall(token: string, call: string, inner: string): Promise<string> {
  const res = await fetch(`${ebayConfig().api}/ws/api.dll`, {
    method: "POST",
    headers: {
      "X-EBAY-API-IAF-TOKEN": token,
      "X-EBAY-API-CALL-NAME": call,
      "X-EBAY-API-SITEID": "0",
      "X-EBAY-API-COMPATIBILITY-LEVEL": COMPAT_LEVEL,
      "Content-Type": "text/xml",
    },
    body: inner.startsWith("<?xml") ? inner : `<?xml version="1.0" encoding="utf-8"?><${call}Request xmlns="urn:ebay:apis:eBLBaseComponents">${inner}</${call}Request>`,
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  })
  const xml = await res.text()
  if (!res.ok && !xml.includes("<Ack>")) throw new EbayError(`eBay request failed (${res.status})`, res.status)
  return xml
}

/** Throw an EbayError when a Trading answer says Failure (warnings are fine). */
function check(xml: string) {
  if (tag(xml, "Ack") !== "Failure") return
  const errors = (xml.match(/<Errors>[\s\S]*?<\/Errors>/g) ?? []).map((e) => ({
    errorId: Number(tag(e, "ErrorCode")) || undefined,
    message: tag(e, "ShortMessage") ?? undefined,
    longMessage: tag(e, "LongMessage") ?? undefined,
    severity: tag(e, "SeverityCode"),
  }))
  const first = errors.find((e) => e.severity === "Error") ?? errors[0]
  throw new EbayError(first?.longMessage || first?.message || "eBay refused the request", 400, errors)
}

/** One page (200) of the seller's live eBay listings, FlipLedger's own included. */
export async function fetchActivePage(token: string, page: number): Promise<EbayActivePage> {
  const xml = await tradingCall(token, "GetMyeBaySelling", activeListRequest(page))
  try {
    return parseActiveList(xml)
  } catch (e) {
    if (e instanceof EbayListError) throw new EbayError(e.message, 400, [{ errorId: Number(e.code) || undefined, message: e.message }])
    throw e
  }
}

/** Every live listing on the seller's eBay account, newest pages first, up to EBAY_MAX_PAGES. */
export async function fetchActiveListings(token: string): Promise<{ listings: EbayActivePage["listings"]; complete: boolean }> {
  const listings: EbayActivePage["listings"] = []
  let total = 1
  for (let page = 1; page <= Math.min(total, EBAY_MAX_PAGES); page++) {
    const parsed = await fetchActivePage(token, page)
    listings.push(...parsed.listings)
    total = parsed.totalPages
  }
  return { listings, complete: total <= EBAY_MAX_PAGES }
}

/**
 * eBay's status for one listing by item number: "Active", "Completed" or "Ended"; null when the
 * answer doesn't say. eBay stops returning listings about 90 days after they end (that's an error here).
 */
export async function fetchItemStatus(token: string, itemId: string): Promise<string | null> {
  const xml = await tradingCall(token, "GetItem", `<ItemID>${esc(itemId)}</ItemID>`)
  check(xml)
  if (tag(xml, "ItemID") !== itemId) return null
  return tag(xml.match(/<SellingStatus>[\s\S]*?<\/SellingStatus>/)?.[0] ?? "", "ListingStatus")
}

/** The item number a listing was relisted from, or null when eBay doesn't call it a relist. Reads only. */
export async function fetchRelistParent(token: string, itemId: string): Promise<string | null> {
  const xml = await tradingCall(token, "GetItem", `<ItemID>${esc(itemId)}</ItemID>`)
  check(xml)
  const parent = tag(xml, "RelistParentID")
  return tag(xml, "ItemID") === itemId && parent && /^\d{9,15}$/.test(parent) ? parent : null
}

/** eBay error 1047: the listing already ended (sold out, or ended by the seller). */
const ALREADY_ENDED = 1047

/** End a listing made on ebay.com. Already-ended listings count as done. */
export async function endTradingItem(token: string, itemId: string) {
  const xml = await tradingCall(token, "EndItem", `<ItemID>${esc(itemId)}</ItemID><EndingReason>NotAvailable</EndingReason>`)
  try {
    check(xml)
  } catch (e) {
    if (e instanceof EbayError && e.has(ALREADY_ENDED)) return
    throw e
  }
}

/** Change a fixed-price listing made on ebay.com: title, description, price and/or quantity. Photos stay as they are on eBay. */
export async function reviseTradingItem(
  token: string,
  itemId: string,
  c: { title?: string; description?: string; priceCents?: number; quantity?: number },
) {
  const fields = [
    `<ItemID>${esc(itemId)}</ItemID>`,
    c.title !== undefined ? `<Title>${esc(ebayTitle(c.title))}</Title>` : "",
    c.description !== undefined ? `<Description>${esc(c.description)}</Description>` : "",
    c.priceCents !== undefined ? `<StartPrice currencyID="USD">${(c.priceCents / 100).toFixed(2)}</StartPrice>` : "",
    c.quantity !== undefined ? `<Quantity>${c.quantity}</Quantity>` : "",
  ].join("")
  check(await tradingCall(token, "ReviseFixedPriceItem", `<Item>${fields}</Item>`))
}

/** Listings imported from eBay (made on ebay.com): FlipLedger has their item number but no offer. */
export const isImportedEbayListing = (l: { offer_id: string | null; external_id: string | null }) => !l.offer_id && !!l.external_id
