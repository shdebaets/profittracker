import "server-only"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { MarketplaceId } from "@/lib/marketplaces/registry"
import { pushToUser } from "@/lib/push/send"
import { delistPush } from "./delist-notify"
import type { TakedownOutcome } from "./engine"

/**
 * Push a seller about a sale's leftover listings (row 258), and log what happened, so a real
 * case can be confirmed in the Vercel logs: search "[delist push]". devices 0 = the seller has
 * no device with notifications on. Ids and marketplaces only, never titles. Never throws.
 */
export async function sendDelistPush(
  admin: SupabaseClient,
  userId: string,
  sale: { itemId: string; title?: string | null; soldOn: MarketplaceId | null | undefined; outcome: TakedownOutcome },
): Promise<void> {
  const { itemId, soldOn, outcome } = sale
  const msg = delistPush(soldOn, outcome, sale.title, itemId)
  if (!msg && !outcome.ended.length) return // wasn't listed anywhere else
  let devices: number | null = null // null = no push needed, or it failed (logged below)
  try {
    if (msg) devices = await pushToUser(admin, userId, msg)
  } catch (e) {
    console.error("delist push failed", e)
  }
  console.info(
    `[delist push] ${JSON.stringify({
      userId,
      itemId,
      soldOn: soldOn ?? null,
      ended: outcome.ended,
      toDelist: outcome.needsDelist,
      failed: outcome.failed.map((f) => f.marketplace),
      pushNeeded: !!msg,
      devices,
    })}`,
  )
}
