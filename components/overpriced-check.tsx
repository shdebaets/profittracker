"use client"

import { Loader2, TriangleAlert } from "lucide-react"
import { useState, useTransition } from "react"
import { toast } from "sonner"
import { findOverpriced } from "@/app/(app)/actions/comps"
import { RepricePanel } from "@/components/reprice-panel"
import type { Overpriced } from "@/lib/comps/overpriced"
import { formatCents } from "@/lib/money"
import { toRepriceItem } from "@/lib/reprice"
import type { Item } from "@/lib/types"

/** "These 8 items are priced 25%+ above recent sold prices", repriced through the shared RepricePanel. */
export function OverpricedCheck({ items: stock }: { items: Item[] }) {
  const [items, setItems] = useState<Overpriced[] | null>(null)
  const [pending, start] = useTransition()
  // Results the seller unticked, so the panel leaves them alone.
  const [left, setLeft] = useState<Set<string>>(new Set())

  // How far the check got, when there was too much for one go.
  const [progress, setProgress] = useState<{ looked: number; total: number; next: string | null }>({ looked: 0, total: 0, next: null })

  const check = () =>
    start(async () => {
      const res = await findOverpriced(progress.next)
      if (!res.ok) return void toast.error(res.error)
      setItems((cur) => [...(cur ?? []), ...res.items].sort((a, b) => b.overBy - a.overBy))
      setProgress({ looked: progress.looked + res.looked, total: progress.looked + res.total, next: res.next })
      if (!res.checked && !res.next) toast.message("No sold prices on file for your items yet. FlipLedger looks up your listed items overnight, or comp one now on the Comp tab.")
    })

  if (!items) {
    return (
      <button onClick={check} disabled={pending} className="flex h-11 items-center justify-center gap-2 rounded-2xl border bg-card text-sm font-semibold disabled:opacity-60">
        {pending ? <Loader2 className="size-4 animate-spin" /> : <TriangleAlert className="size-4 text-brand" />} Check for overpriced items
      </button>
    )
  }
  const rest = progress.next && (
    <div className="flex items-center justify-between gap-3 rounded-2xl border bg-card px-4 py-3 text-sm">
      <span>Checked {progress.looked.toLocaleString("en-US")} of {progress.total.toLocaleString("en-US")} priced items.</span>
      <button onClick={check} disabled={pending} className="flex shrink-0 items-center gap-1.5 font-semibold text-brand disabled:opacity-60">
        {pending && <Loader2 className="size-4 animate-spin" />} Check the rest
      </button>
    </div>
  )
  if (!items.length) return rest || <p className="rounded-2xl bg-profit-soft px-4 py-3 text-sm">Nothing priced 25%+ above recent sold prices.</p>

  const chosen = items.filter((o) => !left.has(o.itemId))
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-semibold">
        {items.length} item{items.length === 1 ? " is" : "s are"} priced 25%+ above recent sold prices.
      </p>
      {items.map((o) => (
        <label key={o.itemId} className="flex items-center gap-3 rounded-2xl border bg-card p-3 text-sm">
          <input
            type="checkbox" checked={!left.has(o.itemId)} className="size-5 shrink-0 accent-brand"
            onChange={(e) => setLeft((s) => {
              const n = new Set(s)
              if (e.target.checked) n.delete(o.itemId)
              else n.add(o.itemId)
              return n
            })}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold">{o.title}</span>
            <span className="font-mono text-xs text-muted-foreground">
              {formatCents(o.priceCents)} vs sold {formatCents(o.soldMedianCents)} (+{Math.round(o.overBy * 100)}%)
            </span>
          </span>
        </label>
      ))}
      {rest}
      {chosen.length > 0 && (
        <RepricePanel
          label={`Reprice ${chosen.length === items.length ? "them" : `${chosen.length} of them`} to what they sell for?`}
          items={stock.filter((i) => chosen.some((o) => o.itemId === i.id)).map(toRepriceItem)}
          suggested={Object.fromEntries(chosen.map((o) => [o.itemId, o.soldMedianCents]))}
          defaultMode="suggested"
          onDone={(ids) => setItems((cur) => cur?.filter((x) => !ids.includes(x.itemId)) ?? null)}
        />
      )}
    </div>
  )
}
