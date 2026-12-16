import { marketplace } from "@/lib/marketplaces/registry"
import { isUnconfirmed } from "@/lib/crosslist/unconfirmed"
import type { Listing } from "@/lib/types"
import { cn } from "@/lib/utils"

const STATUS_HINT: Partial<Record<Listing["status"], string>> = {
  delist_pending: "needs delisting",
  error: "couldn't end",
  sold: "sold",
  delisted: "ended",
}

/** Small marketplace pills. Live listings are solid; ended ones are muted (only with showEnded). */
export function ListingBadges({ listings, showEnded = false }: { listings: Listing[]; showEnded?: boolean }) {
  const shown = listings.filter((l) => showEnded || l.status !== "delisted")
  if (!shown.length) return null
  return (
    <span className="flex flex-wrap gap-1">
      {shown.map((l) => {
        const m = marketplace(l.marketplace)
        const live = l.status === "active"
        // Live, but a price/title change hasn't reached the site yet (edit once, update everywhere).
        const outOfSync = live && (l.sync_status === "pending" || l.sync_status === "failed")
        // Row 307: marked listed on a site but FlipLedger has no link, so it may never have posted.
        const unconfirmed = isUnconfirmed(l)
        const hint = unconfirmed ? "not confirmed, no link" : outOfSync ? "needs update" : STATUS_HINT[l.status]
        return (
          <span
            key={l.id}
            title={hint ? `${m.label}: ${hint}` : m.label}
            className={cn(
              "rounded-md px-1.5 py-0.5 text-[11px] font-bold",
              live && !unconfirmed
                ? m.badge
                : unconfirmed || l.status === "delist_pending" || l.status === "error"
                  ? "bg-loss/15 text-loss"
                  : l.status === "sold"
                    ? "bg-profit-soft text-profit"
                    : "bg-muted text-muted-foreground line-through",
            )}
          >
            {m.short}
            {(l.status === "delist_pending" || l.status === "error") && " !"}
            {outOfSync && " ↻"}
            {unconfirmed && " ?"}
          </span>
        )
      })}
    </span>
  )
}
