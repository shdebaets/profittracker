// Posting one sale to the FlipLedger Discord success channel. The steps take their storage and
// network through `deps`, so the guards are tested with fakes; ./sale-post-notify.ts wires Supabase.
import {
  overDailyCap, PHOTO_FILENAME, salePostBody, salePostSkip,
  type SaleSource, type SalePostItem, type SalePrefs, type SkipReason,
} from "./sale-post"

export type SalePostStatus = "posted" | "failed" | "capped"

export type SalePostDeps = {
  webhookUrl: string | null
  loadItem(id: string): Promise<SalePostItem | null>
  loadPrefs(userId: string): Promise<SalePrefs>
  /** Record that this sold row is being posted. False if it already was (unique key). */
  claim(itemId: string, userId: string): Promise<boolean>
  /** Claims in the last 24 hours, pending or posted, up to and including this one. */
  countToday(userId: string, itemId: string): Promise<number>
  setStatus(itemId: string, status: SalePostStatus, error?: string): Promise<void>
  displayName(userId: string): Promise<string | null>
  /** The cover photo's bytes, or null (no photo, or it couldn't be read). */
  photo(path: string): Promise<Blob | null>
  /** POST multipart form to the webhook; returns the HTTP status. */
  send(url: string, form: FormData): Promise<number>
}

export type SalePostResult = "unset" | "missing" | SkipReason | "duplicate" | SalePostStatus

/** Never throws: a Discord problem must not touch the sale. */
export async function postSale(deps: SalePostDeps, itemId: string, source: SaleSource, now = new Date()): Promise<SalePostResult> {
  if (!deps.webhookUrl) return "unset"
  let claimed = false
  try {
    const item = await deps.loadItem(itemId)
    if (!item) return "missing"
    const prefs = await deps.loadPrefs(item.user_id)
    const skip = salePostSkip(item, prefs, source, now)
    if (skip) return skip
    if (!(await deps.claim(item.id, item.user_id))) return "duplicate"
    claimed = true
    if (overDailyCap(await deps.countToday(item.user_id, item.id))) {
      await deps.setStatus(item.id, "capped")
      return "capped"
    }
    const cover = item.photo_paths?.[0]
    const photo = cover ? await deps.photo(cover).catch(() => null) : null
    const form = new FormData()
    form.append(
      "payload_json",
      JSON.stringify(salePostBody(item, { name: await deps.displayName(item.user_id), showProfit: prefs.showProfit, hasPhoto: !!photo })),
    )
    if (photo) form.append("files[0]", photo, PHOTO_FILENAME)
    const status = await deps.send(deps.webhookUrl, form)
    if (status < 200 || status >= 300) {
      await deps.setStatus(item.id, "failed", `Discord ${status}`)
      console.warn(`[discord sale post] item ${item.id}: Discord answered ${status}`)
      return "failed"
    }
    await deps.setStatus(item.id, "posted")
    console.info(`[discord sale post] item ${item.id} posted`)
    return "posted"
  } catch (e) {
    // Never log the webhook URL; the error message is enough.
    // (a malformed URL ends up in fetch's own message, so it's blanked out).
    const msg = (e instanceof Error ? e.message : String(e)).replaceAll(deps.webhookUrl, "[webhook]")
    console.warn(`[discord sale post] item ${itemId}: ${msg}`)
    if (claimed) await deps.setStatus(itemId, "failed", msg.slice(0, 200)).catch(() => {})
    return "failed"
  }
}
