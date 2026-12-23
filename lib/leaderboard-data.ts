import "server-only"
import type { SupabaseClient } from "@supabase/supabase-js"
import { allRows } from "@/lib/supabase/all-rows"
import { badgeLabel, monthRange, monthTotals, type Badge, type Month, type MonthTotals } from "./leaderboard"

export type BoardRow = { userId: string; name: string; totals: MonthTotals }

/** Totals for one seller's month. Works with their own client (RLS) or the admin client. */
export async function sellerMonth(supabase: SupabaseClient, userId: string, m: Month): Promise<MonthTotals> {
  const { from, to } = monthRange(m)
  const [items, trips] = await Promise.all([
    allRows(() => supabase
      .from("items")
      .select("id, status, sold_at, quantity, sale_price_cents, buyer_shipping_cents, label_cost_cents, ad_cost_cents, fee_pct, fee_fixed_cents, cost_cents")
      .eq("user_id", userId)
      .eq("status", "sold")
      .gte("sold_at", from.toISOString())
      .lt("sold_at", to.toISOString())),
    allRows(() => supabase
      .from("expenses")
      .select("id, kind, spent_at, miles")
      .eq("user_id", userId)
      .eq("kind", "mileage")
      .gte("spent_at", from.toISOString())
      .lt("spent_at", to.toISOString())),
  ])
  return monthTotals(items, trips, m)
}

/** Every opted-in seller's month. Admin client: only names and totals leave this function. */
export async function boardRows(admin: SupabaseClient, m: Month): Promise<BoardRow[]> {
  const { data } = await admin.from("leaderboard_profiles").select("user_id, display_name").eq("opted_in", true).limit(500)
  return Promise.all((data ?? []).map(async (p) => ({ userId: p.user_id, name: p.display_name, totals: await sellerMonth(admin, p.user_id, m) })))
}

/** The signed-in seller's newest badges up to month `m`, for their win card. User client (RLS: own rows). */
export async function cardBadges(supabase: SupabaseClient, m: Month) {
  const { data } = await supabase
    .from("leaderboard_badges")
    .select("year, month, board, place")
    .or(`year.lt.${m.year},and(year.eq.${m.year},month.lte.${m.month})`)
    .order("year", { ascending: false })
    .order("month", { ascending: false })
    .order("place", { ascending: true })
    .limit(3)
  return ((data ?? []) as Badge[]).map((b) => ({ place: b.place, label: badgeLabel(b) }))
}
