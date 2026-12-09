// Tracker row 258 (Paige, Dec 2026): when an item sells while the seller isn't in the app,
// tell them right away which other listings still have to come down, or which ones we
// could not end ourselves. The in-app "Delist these listings" box stays the to-do list;
// this push is what gets them to open it.
import type { PushMessage } from "@/lib/push/send"
import { marketplace, type MarketplaceId } from "@/lib/marketplaces/registry"
import type { TakedownOutcome } from "./engine"

/** The push for a sale's takedown result, or null when nothing is left for the seller to do. */
export function delistPush(
  soldOn: MarketplaceId | null | undefined,
  outcome: Pick<TakedownOutcome, "needsDelist" | "failed">,
  itemTitle?: string | null,
  itemId?: string,
): PushMessage | null {
  const todo = [...new Set([...outcome.needsDelist, ...outcome.failed.map((f) => f.marketplace)])]
  if (!todo.length) return null
  const names = todo.map((m) => marketplace(m).label)
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`
  const what = itemTitle?.trim() ? `"${itemTitle.trim().slice(0, 60)}"` : "An item"
  const where = soldOn ? ` sold on ${marketplace(soldOn).label}` : " sold"
  const failed = outcome.failed.length
    ? ` We couldn't end it on ${outcome.failed.map((f) => marketplace(f.marketplace).label).join(", ")} automatically.`
    : ""
  return {
    title: "Sold! Take it down elsewhere",
    body: `${what}${where}. Delist it on ${list} now so you don't sell it twice.${failed}`,
    url: "/",
    tag: itemId ? `delist-${itemId}` : "delist",
  }
}
