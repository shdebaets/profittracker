"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { UserError } from "@/lib/errors"
import {
  FIX_BATCH, FIX_MAX, fixStep, matchesFilter, planFix, profitEffect, saleSite,
  type FixChange, type FixFilter, type FixRow, type FixValues, type PlannedFix,
} from "@/lib/fees/fix-sales"
import { fetchOrdersByIds } from "@/lib/marketplaces/ebay/adapter"
import { ordersToSales } from "@/lib/marketplaces/ebay/mapping"
import { getUserToken } from "@/lib/marketplaces/ebay/oauth"
import { createAdminClient } from "@/lib/supabase/admin"
import { allRows } from "@/lib/supabase/all-rows"
import { requireMember, requireUser } from "@/lib/supabase/server"
import { fail } from "./result"

// Row 368: find past sales with a $0 label or $0 fee, change them in bulk, undo the last run.

const PLATFORMS = ["cash", "card", "mercari_depop", "ebay", "poshmark_amz", "poshmark", "depop", "facebook", "custom"] as const
const SITES = ["any", "ebay", "mercari", "facebook", "depop", "vinted", "poshmark", "etsy", "local", "other"] as const
const MAX_CENTS = 1_000_000

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const filterSchema = z.object({
  site: z.enum(SITES),
  problem: z.enum(["label", "fee", "either", "all"]),
  /** The seller's own days (yyyy-mm-dd), both included, turned into times in their time zone. */
  from: day.nullable(),
  to: day.nullable(),
  tzOffsetMin: z.number().int().min(-900).max(900),
})
const changeSchema = z.object({
  labelCents: z.number().int().min(0).max(MAX_CENTS).nullable().optional(),
  fee: z
    .object({ preset: z.enum(PLATFORMS), pct: z.number().min(0).max(0.5).optional(), fixedCents: z.number().int().min(0).max(MAX_CENTS).optional() })
    .nullable()
    .optional(),
  /** Read each eBay sale's exact fee from eBay. */
  ebay: z.boolean().optional(),
})
const previewSchema = z.object({ filter: filterSchema, change: changeSchema })

const COLUMNS = "id, title, sold_at, platform, sold_on, sale_price_cents, quantity, buyer_shipping_cents, fee_pct, fee_fixed_cents, label_cost_cents"

/** Local day → UTC ms. `tzOffsetMin` is the browser's getTimezoneOffset() (minutes behind UTC). */
const dayStart = (d: string, tz: number) => Date.parse(`${d}T00:00:00Z`) + tz * 60_000
const toFilter = (f: z.infer<typeof filterSchema>): FixFilter => ({
  site: f.site as FixFilter["site"],
  problem: f.problem,
  fromMs: f.from ? dayStart(f.from, f.tzOffsetMin) : null,
  toMs: f.to ? dayStart(f.to, f.tzOffsetMin) + 86_400_000 - 1 : null,
})

/**
 * eBay's exact fee for each of these sales that came in through eBay sync, read from eBay now.
 * Sales without an eBay order on file (logged by hand, imported) aren't in the answer.
 */
async function ebayExactFees(userId: string, itemIds: string[]): Promise<Record<string, number>> {
  if (!itemIds.length) return {}
  const admin = createAdminClient()
  const auth = await getUserToken(userId, admin)
  if (!auth) throw new UserError("Connect eBay first in Settings → Marketplaces, then try again.")
  const links: { item_id: string; external_line_id: string; external_order_id: string }[] = []
  for (let i = 0; i < itemIds.length; i += 200) {
    const { data, error } = await admin
      .from("marketplace_sales")
      .select("item_id, external_line_id, external_order_id")
      .eq("marketplace", "ebay")
      .eq("user_id", userId)
      .in("item_id", itemIds.slice(i, i + 200))
      .not("external_order_id", "is", null)
    if (error) throw error
    links.push(...((data ?? []) as typeof links))
  }
  if (!links.length) return {}
  const lines = ordersToSales(await fetchOrdersByIds(auth.token, [...new Set(links.map((l) => l.external_order_id))]))
  const out: Record<string, number> = {}
  for (const l of links) {
    const line = lines.find((x) => x.lineItemId === l.external_line_id)
    // No fee on the order yet (eBay fills it in later): nothing better to put in.
    if (line && line.feeCents > 0) out[l.item_id] = line.feeCents
  }
  console.log("[fix sales] ebay fees read", JSON.stringify({ userId, sales: itemIds.length, orders: new Set(links.map((l) => l.external_order_id)).size, found: Object.keys(out).length }))
  return out
}

export type FixPreview = {
  /** Sales the filter finds. */
  found: number
  /** Sales the change would touch (`changes` holds the first FIX_MAX). */
  total: number
  changes: PlannedFix[]
  effect: number
}

/** What the filter finds and what the change would do. Changes nothing. */
export async function previewSaleFix(input: z.input<typeof previewSchema>): Promise<{ ok: true; data: FixPreview } | { ok: false; error: string }> {
  try {
    const { filter, change } = previewSchema.parse(input)
    const { supabase, userId } = await requireUser()
    const f = toFilter(filter)
    const [rows, { data: settings }] = await Promise.all([
      allRows<FixRow>(() => supabase.from("items").select(COLUMNS).eq("status", "sold")),
      supabase.from("settings").select("ebay_fee_pct").maybeSingle<{ ebay_fee_pct: number | null }>(),
    ])
    const matched = rows.filter((r) => matchesFilter(r, f))
    const c: FixChange = { labelCents: change.labelCents ?? null, fee: change.fee ?? null }
    if (change.ebay) {
      const ebayRows = matched.filter((r) => saleSite(r) === "ebay").slice(0, FIX_MAX)
      c.ebayFees = await ebayExactFees(userId, ebayRows.map((r) => r.id))
    }
    const rates = { ebayPct: settings?.ebay_fee_pct == null ? null : Number(settings.ebay_fee_pct) }
    // eBay reads only cover eBay sales: other sites' sales aren't part of that change.
    const plan = planFix(change.ebay ? matched.filter((r) => saleSite(r) === "ebay") : matched, f, c, rates)
    const applies = plan.changes.filter((x) => !x.kept)
    return { ok: true, data: { found: matched.length, total: plan.total, changes: plan.changes, effect: profitEffect(applies) } }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}

const values = z.object({
  platform: z.enum(PLATFORMS).nullable(),
  fee_pct: z.number().min(0).max(0.5),
  fee_fixed_cents: z.number().int().min(0).max(MAX_CENTS),
  label_cost_cents: z.number().int().min(0).max(MAX_CENTS),
})
const applySchema = z.object({
  runId: z.uuid(),
  changes: z.array(z.object({ id: z.uuid(), before: values, after: values })).min(1).max(FIX_BATCH),
})

export type FixBatchResult = { ok: true; data: { applied: number; changed: number; gone: number } } | { ok: false; error: string }

/**
 * Change the picked sales to the values the seller saw in the preview. Each sale is changed only
 * if it still holds the "before" values, and the old values are saved first so Undo can put them back.
 * Sending a batch twice changes nothing more.
 */
export async function applySaleFix(input: z.input<typeof applySchema>): Promise<FixBatchResult> {
  try {
    const { runId, changes } = applySchema.parse(input)
    const { supabase } = await requireMember()
    const ids = changes.map((c) => c.id)
    const [current, done] = await Promise.all([
      supabase.from("items").select("id, status, platform, fee_pct, fee_fixed_cents, label_cost_cents").in("id", ids),
      supabase.from("sale_fix_changes").select("item_id").eq("run_id", runId).in("item_id", ids),
    ])
    if (current.error) throw current.error
    if (done.error) throw done.error
    const already = new Set((done.data ?? []).map((r) => r.item_id as string))
    const byId = new Map((current.data ?? []).map((r) => [r.id as string, { ...r, fee_pct: Number(r.fee_pct) } as FixValues & { status: string }]))
    let applied = 0, changed = 0, gone = 0
    for (const c of changes) {
      const now = byId.get(c.id)
      // Already done in an earlier send of this batch.
      if (already.has(c.id) && now && fixStep(now, c.after) === "apply") { applied++; continue }
      const step = fixStep(now, c.before)
      if (step !== "apply") { if (step === "gone") gone++; else changed++; continue }
      const { error: logError } = await supabase
        .from("sale_fix_changes")
        .upsert({ run_id: runId, item_id: c.id, before: c.before, after: c.after }, { onConflict: "user_id,run_id,item_id", ignoreDuplicates: true })
      if (logError) throw logError
      const { error, count } = await supabase
        .from("items")
        .update(c.after, { count: "exact" })
        .eq("id", c.id)
        .eq("status", "sold")
        .eq("fee_pct", c.before.fee_pct)
        .eq("fee_fixed_cents", c.before.fee_fixed_cents)
        .eq("label_cost_cents", c.before.label_cost_cents)
      if (error) throw error
      if (count) applied++
      else changed++
    }
    console.log("[fix sales] applied", JSON.stringify({ runId, sent: changes.length, applied, changed, gone }))
    revalidatePath("/", "layout")
    return { ok: true, data: { applied, changed, gone } }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}

export type LastSaleFix = { runId: string; at: string; count: number } | null

/** The newest run of the last 30 days that hasn't been undone, for "Undo". */
export async function lastSaleFix(): Promise<{ ok: true; data: LastSaleFix } | { ok: false; error: string }> {
  try {
    const { supabase } = await requireUser()
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString()
    const { data, error } = await supabase
      .from("sale_fix_changes")
      .select("run_id, created_at")
      .is("undone_at", null)
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(1)
    if (error) throw error
    const top = data?.[0]
    if (!top) return { ok: true, data: null }
    const { count, error: countError } = await supabase
      .from("sale_fix_changes")
      .select("id", { count: "exact", head: true })
      .eq("run_id", top.run_id)
      .is("undone_at", null)
    if (countError) throw countError
    return { ok: true, data: { runId: top.run_id as string, at: top.created_at as string, count: count ?? 0 } }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}

const undoSchema = z.object({ runId: z.uuid() })

/**
 * Put back what a run changed, FIX_BATCH sales a call (the client calls again while `left` > 0).
 * A sale changed again since (or deleted, or no longer sold) is left as it is.
 */
export async function undoSaleFix(input: z.input<typeof undoSchema>): Promise<{ ok: true; data: { restored: number; skipped: number; left: number } } | { ok: false; error: string }> {
  try {
    const { runId } = undoSchema.parse(input)
    const { supabase } = await requireMember()
    const { data: rows, error } = await supabase
      .from("sale_fix_changes")
      .select("id, item_id, before, after")
      .eq("run_id", runId)
      .is("undone_at", null)
      .limit(FIX_BATCH)
    if (error) throw error
    const list = (rows ?? []) as { id: string; item_id: string; before: FixValues; after: FixValues }[]
    const { data: items, error: itemsError } = list.length
      ? await supabase.from("items").select("id, status, platform, fee_pct, fee_fixed_cents, label_cost_cents").in("id", list.map((r) => r.item_id))
      : { data: [], error: null }
    if (itemsError) throw itemsError
    const byId = new Map((items ?? []).map((r) => [r.id as string, { ...r, fee_pct: Number(r.fee_pct) } as FixValues & { status: string }]))
    let restored = 0, skipped = 0
    for (const r of list) {
      if (fixStep(byId.get(r.item_id), r.after) === "apply") {
        const { error: upError, count } = await supabase
          .from("items")
          .update(r.before, { count: "exact" })
          .eq("id", r.item_id)
          .eq("fee_pct", r.after.fee_pct)
          .eq("fee_fixed_cents", r.after.fee_fixed_cents)
          .eq("label_cost_cents", r.after.label_cost_cents)
        if (upError) throw upError
        if (count) restored++
        else skipped++
      } else skipped++
      const { error: markError } = await supabase.from("sale_fix_changes").update({ undone_at: new Date().toISOString() }).eq("id", r.id)
      if (markError) throw markError
    }
    const { count: left, error: leftError } = await supabase
      .from("sale_fix_changes")
      .select("id", { count: "exact", head: true })
      .eq("run_id", runId)
      .is("undone_at", null)
    if (leftError) throw leftError
    console.log("[fix sales] undo", JSON.stringify({ runId, restored, skipped, left }))
    revalidatePath("/", "layout")
    return { ok: true, data: { restored, skipped, left: left ?? 0 } }
  } catch (e) {
    return fail(e) as { ok: false; error: string }
  }
}
