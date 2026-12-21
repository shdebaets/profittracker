"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { EBAY_RATE_MAX_PCT, planEbayRecalc, type EbayFeeRow } from "@/lib/fees/ebay-rate"
import { allRows } from "@/lib/supabase/all-rows"
import { requireMember, requireUser } from "@/lib/supabase/server"
import { fail, type ActionResult } from "./result"

// Row 332: the seller's own eBay fee rate, and moving past sales onto it.

const rate = z.number().gt(0).max(EBAY_RATE_MAX_PCT / 100)

/** Save the rate (null = eBay's standard 13.6%). Account setting, so lapsed members can change it too. */
export async function saveEbayFeeRate(pct: number | null): Promise<ActionResult> {
  try {
    const value = rate.nullable().parse(pct)
    const { supabase, userId } = await requireUser()
    const { error } = await supabase.from("settings").upsert({ user_id: userId, ebay_fee_pct: value }, { onConflict: "user_id" })
    if (error) throw error
    revalidatePath("/", "layout")
    return { ok: true }
  } catch (e) {
    return fail(e)
  }
}

const recalcSchema = z.object({ pct: rate, fromIso: z.iso.datetime({ offset: true }).nullable() })

async function plan(input: z.input<typeof recalcSchema>) {
  const { pct, fromIso } = recalcSchema.parse(input)
  const { supabase } = await requireUser()
  const rows = await allRows<EbayFeeRow>(() =>
    supabase
      .from("items")
      .select("id, sale_price_cents, quantity, buyer_shipping_cents, fee_pct, fee_fixed_cents, sold_at")
      .eq("status", "sold")
      .eq("platform", "ebay")
      .gt("fee_pct", 0),
  )
  return { supabase, pct, ...planEbayRecalc(rows, pct, fromIso ? Date.parse(fromIso) : null) }
}

export type EbayRecalcPreview = { count: number; feesBefore: number; feesAfter: number }

/** How many past eBay sales the rate would change, and their fees before and after. Changes nothing. */
export async function previewEbayRecalc(input: z.input<typeof recalcSchema>): Promise<{ ok: true; data: EbayRecalcPreview } | { ok: false; error: string }> {
  try {
    const p = await plan(input)
    return { ok: true, data: { count: p.ids.length, feesBefore: p.feesBefore, feesAfter: p.feesAfter } }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}

/**
 * Put past eBay sales that were charged a rate (logged or imported by hand) on the new rate.
 * Sales synced from eBay keep eBay's real fee. Run it again with the old rate to go back.
 */
export async function recalcEbayFees(input: z.input<typeof recalcSchema>): Promise<{ ok: true; data: { updated: number } } | { ok: false; error: string }> {
  try {
    await requireMember()
    const p = await plan(input)
    let updated = 0
    for (let i = 0; i < p.ids.length; i += 200) {
      const ids = p.ids.slice(i, i + 200)
      // Only rows still on a rate and still sold, in case something changed since the read.
      const { error, count } = await p.supabase
        .from("items")
        .update({ fee_pct: p.pct }, { count: "exact" })
        .in("id", ids)
        .eq("status", "sold")
        .eq("platform", "ebay")
        .gt("fee_pct", 0)
      if (error) throw error
      updated += count ?? 0
    }
    console.log("[ebay fee recalc]", JSON.stringify({ pct: p.pct, planned: p.ids.length, updated }))
    revalidatePath("/", "layout")
    return { ok: true, data: { updated } }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}
