"use client"

import { Loader2, Tag, TrendingDown, TrendingUp } from "lucide-react"
import { useEffect, useState, useTransition } from "react"
import { toast } from "sonner"
import { suggestPrices } from "@/app/(app)/actions/edit"
import { BottomSheet } from "@/components/bottom-sheet"
import { MoneyInput } from "@/components/fields"
import { PinnedAction, PriceMove, runDone, RunReport, useRepriceRun } from "@/components/reprice-run"
import { marketplace, type MarketplaceId } from "@/lib/marketplaces/registry"
import { toCents } from "@/lib/money"
import { planReprice, REPRICE_MAX, usesFloor, validChange, type Floor, type RepriceItem, type RepriceMode } from "@/lib/reprice"
import { cn } from "@/lib/utils"

const MODES: { value: RepriceMode; label: string }[] = [
  { value: "suggested", label: "Suggested" },
  { value: "percent", label: "By %" },
  { value: "amount", label: "By $" },
  { value: "set", label: "Set price" },
]
const FLOORS: { value: "none" | Floor["kind"]; label: string }[] = [
  { value: "none", label: "No limit" },
  { value: "price", label: "Lowest price" },
  { value: "profit", label: "Cost + profit" },
]

const choice = (on: boolean) => cn("rounded-xl px-1 py-2 text-xs font-semibold", on ? "bg-ink text-white" : "text-muted-foreground")
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`

/**
 * One reprice tool for a set of items (bulk selection, the stale filter, overpriced results):
 * suggested (each item's recent sold median), up or down by % or $, or one price for all, with a floor.
 * Nothing changes until the seller has seen every old and new price in the preview.
 */
export function RepricePanel({
  items, label, suggested: given, defaultMode = "percent", onDone, className,
}: {
  items: RepriceItem[]
  label: string
  /** Sold medians already known (overpriced results); otherwise fetched when Suggested is picked. */
  suggested?: Record<string, number>
  defaultMode?: RepriceMode
  /** The seller closed the finished run. */
  onDone?: (repricedIds: string[]) => void
  className?: string
}) {
  const [mode, setMode] = useState<RepriceMode>(defaultMode)
  const [up, setUp] = useState(false)
  const [pct, setPct] = useState("15")
  const [money, setMoney] = useState("")
  const [floorKind, setFloorKind] = useState<"none" | Floor["kind"]>("none")
  const [floorMoney, setFloorMoney] = useState("")
  const [fetched, setFetched] = useState<{ key: string; prices: Record<string, number> } | null>(null)
  const [loading, startLoad] = useTransition()
  const [open, setOpen] = useState(false)
  const [off, setOff] = useState<Set<string>>(new Set())
  const { run, start, retry, stop, clear } = useRepriceRun()

  const tooMany = items.length > REPRICE_MAX
  const ids = items.map((i) => i.id)
  const key = ids.join()
  const suggested = given ?? (fetched?.key === key ? fetched.prices : null)
  const moves = mode === "percent" || mode === "amount"
  const change = {
    mode,
    value: mode === "percent" ? Number(pct) : mode === "suggested" ? undefined : toCents(money),
    up: moves && up,
    floor: floorKind === "none" ? undefined : { kind: floorKind, cents: toCents(floorMoney) },
  }
  const ready = !tooMany && validChange(change) && (mode !== "suggested" || !!suggested)
  const plan = planReprice(ready ? items : [], change, suggested ?? {})
  const left = [
    { ids: plan.noCost, why: "no cost entered, so the profit can't be worked out" },
    { ids: plan.atFloor, why: "already at or under your lowest price" },
    { ids: plan.noPrice, why: "no price yet" },
    { ids: plan.noSuggestion, why: "no sold prices on file yet (comp them first)" },
    { ids: plan.unchanged, why: "already at this price" },
  ].filter((g) => g.ids.length)

  // Suggested prices come from the sold comps on file; look them up once per set of items.
  useEffect(() => {
    if (mode !== "suggested" || given || fetched?.key === key || !ids.length || tooMany) return
    startLoad(async () => {
      const res = await suggestPrices(ids)
      if (!res.ok) return void toast.error(res.error)
      setFetched({ key, prices: res.prices })
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, key, given])

  const byId = new Map(items.map((i) => [i.id, i]))
  const chosen = plan.changes.filter((c) => !off.has(c.id))
  const sites = new Map<MarketplaceId, number>()
  for (const c of chosen) for (const s of byId.get(c.id)!.sites) sites.set(s, (sites.get(s) ?? 0) + 1)
  const byHand = [...sites].filter(([s]) => marketplace(s).mode !== "api")
  const unlisted = chosen.filter((c) => !byId.get(c.id)!.sites.length).length

  const close = (o: boolean) => {
    setOpen(o)
    if (o || !run || run.running) return
    const changed = run.items.filter((i) => run.results[i.id]?.status === "done").map((i) => i.id)
    clear()
    onDone?.(changed)
  }
  const Icon = !moves ? Tag : up ? TrendingUp : TrendingDown

  return (
    <div className={cn("flex flex-col gap-3 rounded-3xl border border-brand/40 bg-brand-soft p-4", className)}>
      <p className="flex items-center gap-2 text-sm font-semibold">
        <Icon className="size-4 shrink-0 text-brand" /> {label}
      </p>
      <fieldset disabled={!!run} className="flex min-w-0 flex-col gap-3 disabled:opacity-60">
        <div className="grid grid-cols-4 gap-1 rounded-2xl bg-card/70 p-1">
          {MODES.map((m) => (
            <button key={m.value} type="button" aria-pressed={mode === m.value} onClick={() => setMode(m.value)} className={choice(mode === m.value)}>
              {m.label}
            </button>
          ))}
        </div>
        {mode === "suggested" ? (
          <p className="text-xs text-muted-foreground">
            {loading ? (
              <span className="flex items-center gap-1.5"><Loader2 className="size-3.5 animate-spin" /> Checking recent sold prices…</span>
            ) : (
              "Each item goes to its median eBay sold price from the last 90 days."
            )}
          </p>
        ) : (
          <div className="flex gap-2">
            {moves && (
              <div className="grid w-32 shrink-0 grid-cols-2 gap-1 rounded-2xl bg-card/70 p-1">
                <button type="button" aria-pressed={!up} onClick={() => setUp(false)} className={choice(!up)}>Down</button>
                <button type="button" aria-pressed={up} onClick={() => setUp(true)} className={choice(up)}>Up</button>
              </div>
            )}
            {mode === "percent" ? (
              <label className="flex h-12 min-w-0 flex-1 items-center gap-1 rounded-2xl border bg-card px-3">
                <input
                  inputMode="numeric" value={pct} aria-label={up ? "Percent to raise" : "Percent to drop"}
                  onChange={(e) => setPct(e.target.value.replace(/\D/g, "").slice(0, 3))}
                  className="w-full min-w-0 bg-transparent font-mono font-semibold outline-none"
                />
                <span className="text-muted-foreground">%</span>
              </label>
            ) : (
              <MoneyInput value={money} onChange={setMoney} className="min-w-0 flex-1 bg-card" />
            )}
          </div>
        )}
        {mode === "percent" && !!pct && !validChange({ mode, value: Number(pct), up }) && (
          <p className="text-xs text-destructive">{up ? "Raise by 1% to 200%." : "Drop by 1% to 90%."}</p>
        )}

        {usesFloor(change) && (
          <div className="flex flex-col gap-2">
            <p className="text-xs font-semibold">Don&apos;t drop below</p>
            <div className="grid grid-cols-3 gap-1 rounded-2xl bg-card/70 p-1">
              {FLOORS.map((f) => (
                <button key={f.value} type="button" aria-pressed={floorKind === f.value} onClick={() => setFloorKind(f.value)} className={choice(floorKind === f.value)}>
                  {f.label}
                </button>
              ))}
            </div>
            {floorKind !== "none" && <MoneyInput value={floorMoney} onChange={setFloorMoney} className="bg-card" />}
            {floorKind === "profit" && (
              <p className="text-xs text-muted-foreground">Profit over what you paid, before fees and shipping. Leave it empty to never go under cost.</p>
            )}
          </div>
        )}
      </fieldset>

      {tooMany && <p className="text-xs">You can reprice {REPRICE_MAX} items at a time. Use &quot;Select to reprice&quot; to pick fewer.</p>}
      <button
        disabled={!run && (!ready || (!plan.changes.length && !left.length))}
        onClick={() => {
          if (!run) setOff(new Set())
          setOpen(true)
        }}
        className="h-12 rounded-2xl bg-brand font-bold text-ink disabled:opacity-50"
      >
        {run ? (run.running ? `Updating ${runDone(run)} of ${run.items.length}…` : "See what changed")
          : plan.changes.length || !ready ? `Preview ${plan.changes.length ? plural(plan.changes.length, "new price") : "new prices"}` : "Nothing to change. See why"}
      </button>

      <BottomSheet
        open={open} onOpenChange={close}
        icon={<Icon className="size-5 text-brand" />} iconClass="bg-brand-soft"
        title={run ? "Reprice" : "Check the new prices"}
        description={run ? undefined : "Nothing changes until you tap the orange button."}
      >
        {run ? (
          <RunReport run={run} onRetry={retry} onStop={stop}>
            <button onClick={() => close(false)} className="h-12 rounded-2xl bg-ink font-bold text-white">Done</button>
            {run.kind === "apply" && Object.values(run.results).some((r) => r.status === "done" || r.status === "failed") && (
              <button
                onClick={() => start("undo", run.runId, run.items.filter((i) => ["done", "failed"].includes(run.results[i.id]?.status)))}
                className="h-12 rounded-2xl border bg-card font-semibold"
              >
                Undo: put the old prices back
              </button>
            )}
          </RunReport>
        ) : (
          <div className="flex flex-col gap-4 text-sm">
            {chosen.length > 0 && (
              <ul className="flex flex-col gap-1.5 text-xs text-muted-foreground">
                {sites.has("ebay") && <li><b className="text-foreground">eBay ({sites.get("ebay")}):</b> changes by itself. Watchers and search rank stay.</li>}
                {byHand.length > 0 && (
                  <li>
                    <b className="text-foreground">{byHand.map(([s, n]) => `${marketplace(s).label} (${n})`).join(", ")}:</b> you save the new price on each site. The items go under &quot;Needs Update&quot;.
                  </li>
                )}
                {unlisted > 0 && <li><b className="text-foreground">Not listed ({unlisted}):</b> only the price in FlipLedger changes.</li>}
              </ul>
            )}
            {left.map((g) => (
              <div key={g.why} className="rounded-2xl border bg-card p-4">
                <p className="font-semibold">{plural(g.ids.length, "item")} left alone: {g.why}</p>
                <ul className="mt-1 max-h-20 overflow-y-auto text-xs text-muted-foreground">
                  {g.ids.map((id) => <li key={id} className="truncate">{byId.get(id)!.title}</li>)}
                </ul>
              </div>
            ))}
            {plan.changes.length > 0 && (
              <ul className="flex flex-col rounded-2xl border bg-card px-4">
                {plan.changes.map((c) => {
                  const it = byId.get(c.id)!
                  return (
                    <li key={c.id} className="border-b last:border-0">
                      <label className="flex cursor-pointer items-center gap-3 py-3">
                        <input
                          type="checkbox" checked={!off.has(c.id)} className="size-5 shrink-0 accent-brand"
                          onChange={(e) => setOff((s) => {
                            const n = new Set(s)
                            if (e.target.checked) n.delete(c.id)
                            else n.add(c.id)
                            return n
                          })}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{it.title}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {it.sites.length ? it.sites.map((s) => marketplace(s).short).join(", ") : "Not listed"}
                            {c.floored && " · stopped at your lowest"}
                          </span>
                        </span>
                        <PriceMove from={c.from} to={c.to} />
                      </label>
                    </li>
                  )
                })}
              </ul>
            )}
            <PinnedAction>
              <button
                disabled={!chosen.length}
                onClick={() => start("apply", crypto.randomUUID(), chosen.map((c) => ({ id: c.id, title: byId.get(c.id)!.title, from: c.from, to: c.to })))}
                className="h-12 w-full rounded-2xl bg-brand font-bold text-ink disabled:opacity-50"
              >
                Change {plural(chosen.length, "price")}
              </button>
            </PinnedAction>
          </div>
        )}
      </BottomSheet>
    </div>
  )
}
