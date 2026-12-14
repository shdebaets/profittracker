import { NextResponse, type NextRequest } from "next/server"
import { syncEbaySales } from "@/lib/marketplaces/ebay/sync"
import { createAdminClient } from "@/lib/supabase/admin"
import { cronMemberLookup } from "@/lib/whop/members"

export const maxDuration = 300
/** Stop starting new sellers here; the ones left are the first in line next run. */
const DEADLINE_MS = 240_000
/** Sellers whose app synced this recently are skipped. */
const FRESH_MS = 10 * 60_000
const PARALLEL = 4

/**
 * Vercel Cron, every 15 minutes: new eBay sales only, so "Sold! Take it down elsewhere" (tracker row
 * 258) reaches sellers who don't have FlipLedger open. Everything else stays in the daily
 * `/api/cron/sync-sales`. Members only, like that job (row 171).
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const started = Date.now()
  const admin = createAdminClient()
  const { data, error } = await admin
    .from("marketplace_accounts")
    .select("user_id")
    .eq("marketplace", "ebay")
    // eBay refused this seller's link: nothing to read until they reconnect. The daily job still tries.
    .is("reconnect_needed_at", null)
    .or(`last_synced_at.is.null,last_synced_at.lt.${new Date(started - FRESH_MS).toISOString()}`)
    .order("last_synced_at", { ascending: true, nullsFirst: true })
  if (error) {
    console.error("[sales watch] couldn't read accounts", error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const isMember = cronMemberLookup(admin)
  const queue = (data ?? []).map((a) => a.user_id as string)
  const due = queue.length
  let checked = 0, sales = 0, skipped = 0, failed = 0
  const worker = async () => {
    while (Date.now() - started < DEADLINE_MS) {
      const userId = queue.shift()
      if (!userId) return
      if (!(await isMember(userId))) {
        skipped++
        continue
      }
      try {
        const found = (await syncEbaySales(admin, userId)).sales
        sales += found
        checked++
      } catch (e) {
        failed++
        console.error("[sales watch] sync failed", userId, e)
      }
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker))

  const result = { due, checked, sales, skipped, failed, left: queue.length, ms: Date.now() - started }
  console.log("[sales watch]", JSON.stringify(result))
  return NextResponse.json(result)
}
