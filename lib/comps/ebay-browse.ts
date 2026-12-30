// Live eBay listings for a barcode or keywords through the Browse API (app token, no seller login).
// eBay's public APIs don't return sold prices; those come from comp_sales (collected by the extension).
import "server-only"
import { ebayFetch } from "@/lib/marketplaces/ebay/client"
import { getAppToken } from "@/lib/marketplaces/ebay/oauth"
import { countSearch } from "./ebay-budget"
import type { ActiveComp } from "./stats"

type Summary = {
  itemId?: string
  legacyItemId?: string
  title?: string
  price?: { value?: string; currency?: string }
  shippingOptions?: { shippingCost?: { value?: string } }[]
  condition?: string
  buyingOptions?: string[]
  image?: { imageUrl?: string }
}

const cents = (v: string | undefined) => (v ? Math.round(Number(v) * 100) : NaN)

export type LiveSearch = { comps: ActiveComp[]; title: string | null; image: string | null; total: number }

/**
 * One Browse API call (eBay's default quota is 5,000 a day for the whole app), reading up to 200
 * listings. Callers go through the comp_cache (lib/comps/cache.ts) so a search costs at most one
 * call per cache window no matter how many people scan it.
 */
export async function searchActive(input: { gtin?: string; q?: string }): Promise<LiveSearch> {
  const token = await getAppToken()
  const params = new URLSearchParams({ limit: "200", filter: "buyingOptions:{FIXED_PRICE|AUCTION},deliveryCountry:US,priceCurrency:USD" })
  if (input.gtin) params.set("gtin", input.gtin)
  else params.set("q", (input.q ?? "").slice(0, 100))
  await countSearch()
  const res = await ebayFetch<{ itemSummaries?: Summary[]; total?: number }>(token, `/buy/browse/v1/item_summary/search?${params}`)
  const items = res.itemSummaries ?? []
  const comps: ActiveComp[] = items
    .filter((i) => i.price?.currency === "USD" && Number.isFinite(cents(i.price.value)))
    .map((i) => {
      const ship = i.shippingOptions?.[0]?.shippingCost?.value
      return {
        // eBay's item number ("v1|123456789012|0" → 123456789012), the same id sold rows carry.
        itemId: i.legacyItemId ?? i.itemId?.match(/\|(\d{9,15})\|/)?.[1] ?? null,
        priceCents: cents(i.price!.value),
        shippingCents: ship != null ? cents(ship) : null,
        title: i.title ?? "",
        condition: i.condition ?? null,
        buyItNow: (i.buyingOptions ?? []).includes("FIXED_PRICE"),
        image: i.image?.imageUrl ?? null,
      }
    })
  return { comps, title: items[0]?.title ?? null, image: items[0]?.image?.imageUrl ?? null, total: res.total ?? comps.length }
}
