import { Lock } from "lucide-react"
import Link from "next/link"

/** Shown in place of cross-listing tools for people without an active membership. */
export function CrosslistUpsell({ compact = false, inSheet = false }: { compact?: boolean; inSheet?: boolean }) {
  return (
    <div className="flex flex-col gap-3 rounded-3xl border bg-card p-5 text-sm">
      <p className="flex items-center gap-2 font-semibold">
        <Lock className="size-4 text-brand" /> Cross-listing needs a FlipLedger membership
      </p>
      {!compact && (
        <p className="text-muted-foreground">
          List on eBay, Facebook, Poshmark and Mercari from FlipLedger, and delist everywhere when something sells.
        </p>
      )}
      <p className="hidden text-muted-foreground app:block">This account doesn&apos;t have an active FlipLedger membership.</p>
      {/* The phone app never points people to a purchase (Apple 3.1.3(f)). */}
      <Link
        replace={inSheet}
        href="/crosslister"
        className="flex h-11 items-center justify-center rounded-2xl bg-primary font-semibold text-primary-foreground app:hidden"
      >
        How to get access
      </Link>
    </div>
  )
}
