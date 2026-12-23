"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { saleWebhookUrl } from "@/lib/discord/sale-post"
import { UserError } from "@/lib/errors"
import { requireUser } from "@/lib/supabase/server"
import { fail, type ActionResult } from "./result"

const prefs = z.object({ on: z.boolean(), showProfit: z.boolean() })

/**
 * Settings → "Post my sales to the FlipLedger Discord". Turning it on stamps discord_sales_since,
 * so synced sales from before now are never posted (no backfill). Account setting: requireUser.
 */
export async function saveDiscordSales(input: z.input<typeof prefs>): Promise<ActionResult> {
  try {
    const { on, showProfit } = prefs.parse(input)
    if (!saleWebhookUrl()) throw new UserError("Posting to the FlipLedger Discord isn't set up yet.")
    const { supabase, userId } = await requireUser()
    const { data: before, error: readErr } = await supabase.from("settings").select("discord_sales").maybeSingle()
    if (readErr) throw readErr
    const { error } = await supabase.from("settings").upsert(
      {
        user_id: userId,
        discord_sales: on,
        discord_sales_profit: on && showProfit,
        ...(on && !before?.discord_sales ? { discord_sales_since: new Date().toISOString() } : {}),
      },
      { onConflict: "user_id" },
    )
    if (error) throw error
    revalidatePath("/settings")
    return { ok: true }
  } catch (e) {
    return fail(e)
  }
}
