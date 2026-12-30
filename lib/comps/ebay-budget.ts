// Sharing out eBay's Browse API allowance (5,000 calls a day for the whole app). Searches and unit
// counts come out of the same pool, and once it's empty every comp fails until eBay resets it, so
// background work (unit counts, daily readings, tracked products) stops while SEARCH_RESERVE calls
// are still left for members' searches. eBay's own count (getRateLimits) is what we trust; our own
// counters are the second opinion, and the fallback when eBay doesn't answer.
import "server-only"
import { ebayFetch } from "@/lib/marketplaces/ebay/client"
import { getAppToken } from "@/lib/marketplaces/ebay/oauth"
import { createAdminClient } from "@/lib/supabase/admin"

const BROWSE_DAILY = 5000
const DAY_SECONDS = 86_400
/** Calls a day kept for searches: about 135 products at up to 11 searches each. */
export const searchReserve = () => Number(process.env.COMP_SEARCH_RESERVE) || 1500
/** Most unit-count calls a day. */
export const unitsDailyLimit = () => Number(process.env.COMP_UNITS_DAILY_LIMIT) || 4000

/** eBay's day: its daily limits reset at midnight Pacific, not UTC. */
export const ebayDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(d)

export type BrowseQuota = { limit: number; remaining: number; resetAt: string | null }

type Rate = { limit?: number; remaining?: number; count?: number; reset?: string; timeWindow?: number }

/** The daily Browse allowance from a getRateLimits answer, or null when it isn't in there. Pure. */
export function parseBrowseQuota(body: unknown): BrowseQuota | null {
  const apis = (body as { rateLimits?: { resources?: { name?: string; rates?: Rate[] }[] }[] } | null)?.rateLimits
  if (!Array.isArray(apis)) return null
  // "buy.browse" is every Browse method but getItems, which has its own "buy.browse.item.bulk".
  const rates = apis.flatMap((a) => a.resources ?? []).find((r) => r.name?.toLowerCase() === "buy.browse")?.rates ?? []
  const rate = rates.find((r) => r.timeWindow === DAY_SECONDS) ?? rates.find((r) => r.timeWindow == null)
  if (!rate || typeof rate.limit !== "number") return null
  const remaining = typeof rate.remaining === "number" ? rate.remaining : typeof rate.count === "number" ? rate.limit - rate.count : null
  return remaining == null ? null : { limit: rate.limit, remaining: Math.max(0, remaining), resetAt: rate.reset ?? null }
}

/** Calls background work may still make now, keeping `reserve` back for searches. Pure. */
export function backgroundCallsLeft(p: { quota: BrowseQuota | null; units: number; searches: number; unitsLimit: number; reserve: number }): number {
  // The lower of eBay's count and ours: eBay's can lag behind calls just made.
  const ours = BROWSE_DAILY - p.units - p.searches
  const left = p.quota ? Math.min(p.quota.remaining, Math.max(ours, p.quota.limit - p.units - p.searches)) : ours
  return Math.max(0, Math.min(left - p.reserve, p.unitsLimit - p.units))
}

const unitsKey = () => `units-calls:${ebayDay(new Date())}`
const searchesKey = () => `browse-searches:${ebayDay(new Date())}`

async function add(key: string, n: number) {
  const { error } = await createAdminClient().rpc("comp_count_add", { p_key: key, p_n: n })
  if (error) console.error("[ebay budget] count", error)
}

/** Count unit-count calls (negative gives back ones that weren't made). */
export const countUnitCalls = (n: number) => (n ? add(unitsKey(), n) : Promise.resolve())
export const countSearch = () => add(searchesKey(), 1)

// Reused for 2 minutes per server instance (failures too), so the readings job doesn't ask on every
// batch; our own counters cover the calls made in between.
const QUOTA_TTL_MS = 2 * 60_000
let lastQuota: { at: number; quota: Promise<BrowseQuota | null> } | null = null
function browseQuota() {
  if (!lastQuota || Date.now() - lastQuota.at > QUOTA_TTL_MS) lastQuota = { at: Date.now(), quota: readQuota() }
  return lastQuota.quota
}

/** eBay just refused a call (429): no background calls until the next look at its count. */
export function limitReached() {
  lastQuota = { at: Date.now(), quota: Promise.resolve({ limit: BROWSE_DAILY, remaining: 0, resetAt: null }) }
}

async function readQuota(): Promise<BrowseQuota | null> {
  try {
    const quota = parseBrowseQuota(await ebayFetch(await getAppToken(), "/developer/analytics/v1_beta/rate_limit/?api_name=browse&api_context=buy"))
    if (!quota) console.warn("[ebay budget] no Browse limit in eBay's answer")
    return quota
  } catch (e) {
    console.error("[ebay budget] getRateLimits", e)
    return null
  }
}

/** Calls background work may make right now. Asking doesn't use up a Browse call. */
export async function backgroundBudget(): Promise<number> {
  const [quota, { data }] = await Promise.all([
    browseQuota(),
    createAdminClient().from("comp_cache").select("key, payload").in("key", [unitsKey(), searchesKey()]),
  ])
  const used = (key: string) => Number((data?.find((r) => r.key === key)?.payload as { calls?: number } | undefined)?.calls ?? 0)
  const units = used(unitsKey())
  const searches = used(searchesKey())
  const left = backgroundCallsLeft({ quota, units, searches, unitsLimit: unitsDailyLimit(), reserve: searchReserve() })
  console.log("[ebay budget]", JSON.stringify({ quota, units, searches, left }))
  return left
}
