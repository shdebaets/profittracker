import { NextResponse, type NextRequest } from "next/server"
import { refreshTrackedProducts } from "@/lib/comps/tracked-refresh"
import { awardMonthlyBadges } from "@/lib/leaderboard-badges-run"
import { checkPoshmarkListings } from "@/lib/marketplaces/assisted-sync"
import { settleAllOffers } from "@/lib/offers-settle-run"
import { checkEbayListingStatus } from "@/lib/marketplaces/ebay/listing-status"
import { runSmartOffers } from "@/lib/marketplaces/ebay/offers"
import { syncEbaySales } from "@/lib/marketplaces/ebay/sync"
import { createAdminClient } from "@/lib/supabase/admin"
import { allRows } from "@/lib/supabase/all-rows"
import { cronMemberLookup, onlyMembers } from "@/lib/whop/members"

export const maxDuration = 300
const ENDED_CHECK_DEADLINE_MS = 180_000

/**
 * Vercel Cron, daily: new marketplace sales, Smart Offers and their outcomes, monthly leaderboard badges, tracked products.
 * Sales only sync for members (row 171): FlipLedger is paid, and syncing a non-member's sales kept
 * tracking their profit for free. Their history stays, and eBay catches up from `last_synced_at` when they join again.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const started = Date.now()
  const admin = createAdminClient()
  const { data: accounts, error } = await admin.from("marketplace_accounts").select("user_id").eq("marketplace", "ebay")
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const isMember = cronMemberLookup(admin)
  let sales = 0, offers = 0, skipped = 0
  const failures: string[] = []
  const synced: string[] = []
  for (const a of accounts ?? []) {
    if (!(await isMember(a.user_id))) {
      skipped++
      continue
    }
    try {
      sales += (await syncEbaySales(admin, a.user_id)).sales
      synced.push(a.user_id)
    } catch (e) {
      failures.push(a.user_id)
      console.error("sync-sales failed for", a.user_id, e)
    }
    // Smart Offers after the sale sync, so nothing that just sold gets an offer.
    try {
      offers += (await runSmartOffers(admin, a.user_id)).sent
    } catch (e) {
      console.error("smart offers failed for", a.user_id, e)
    }
  }
  // Poshmark: members' listings not already checked in the last hour.
  let poshmark = 0
  try {
    const owners = await allRows(() =>
      admin
        .from("marketplace_listings")
        .select("id, user_id")
        .eq("marketplace", "poshmark")
        .in("status", ["active", "delist_pending"])
        .not("external_url", "is", null),
    )
    const userIds = await onlyMembers(owners.map((o) => o.user_id), isMember)
    poshmark = (await checkPoshmarkListings(admin, admin, { staleMs: 60 * 60_000, limit: 500, userIds })).sales.length
  } catch (e) {
    failures.push("poshmark")
    console.error("sync-sales: poshmark check failed", e)
  }
  // Offer outcomes for everyone (eBay and Poshmark/Mercari), after today's sales are in.
  let settled = { sold: 0, expired: 0 }
  try {
    settled = await settleAllOffers(admin)
  } catch (e) {
    failures.push("offers-settle")
    console.error("sync-sales: settling offers failed", e)
  }
  // Leaderboard badges for last month, early in the month (idempotent).
  let badges = 0
  try {
    badges = (await awardMonthlyBadges(admin)).awarded
  } catch (e) {
    failures.push("badges")
    console.error("sync-sales: badges failed", e)
  }
  // eBay listings that ended without a sale: stop showing them as live. Only for sellers whose
  // sales came in just now, and it stops early so the tracked products below still run.
  let ended = 0
  for (const [i, userId] of synced.entries()) {
    if (Date.now() - started > ENDED_CHECK_DEADLINE_MS) {
      console.warn(`sync-sales: eBay listing check ran out of time, ${synced.length - i} sellers not checked`)
      break
    }
    try {
      ended += (await checkEbayListingStatus(admin, userId, { staleMs: 60 * 60_000 })).ended
    } catch (e) {
      failures.push("ebay-status")
      console.error("sync-sales: eBay listing check failed for", userId, e)
    }
  }
  // Tracked products (Scan to Comp): refresh, alert on price moves. Stops well before maxDuration.
  let tracked: Awaited<ReturnType<typeof refreshTrackedProducts>> | null = null
  try {
    tracked = await refreshTrackedProducts(admin, { deadline: started + 250_000 })
  } catch (e) {
    failures.push("tracked")
    console.error("sync-sales: tracked products failed", e)
  }
  return NextResponse.json({ accounts: accounts?.length ?? 0, skipped, sales, offers, ended, poshmark, settled, badges, tracked, failures: failures.length })
}
