"use client"

import { CheckCircle2, Loader2, TriangleAlert } from "lucide-react"
import { useRouter } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { repriceBatch, undoRepriceBatch, type RepriceBatchResult, type RepriceItemResult } from "@/app/(app)/actions/edit"
import { formatCents } from "@/lib/money"
import { REPRICE_BATCH } from "@/lib/reprice"

export type RunItem = { id: string; title: string; from: number | null; to: number }
type Kind = "apply" | "undo"
export type Run = {
  kind: Kind
  runId: string
  items: RunItem[]
  results: Record<string, RepriceItemResult>
  running: boolean
  /** Why it stopped before the end. */
  error?: string
}

/**
 * Sends a bulk reprice (or its undo) to the server a few items at a time, so progress shows and a
 * dropped connection only stops the rest. Keeps going if the sheet is closed. Sending an item twice is safe.
 */
export function useRepriceRun() {
  const router = useRouter()
  const [run, setRun] = useState<Run | null>(null)
  const stop = useRef(false)

  // Closing the tab would leave the rest undone; the browser asks first.
  const running = !!run?.running
  useEffect(() => {
    if (!running) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [running])

  async function send(base: Run, todo: RunItem[]) {
    stop.current = false
    let cur: Run = { ...base, running: true, error: undefined }
    setRun(cur)
    for (let i = 0; i < todo.length && !stop.current; i += REPRICE_BATCH) {
      const batch = todo.slice(i, i + REPRICE_BATCH)
      let res: RepriceBatchResult
      try {
        res = base.kind === "apply"
          ? await repriceBatch({ runId: base.runId, items: batch.map(({ id, from, to }) => ({ id, from, to })) })
          : await undoRepriceBatch({ runId: base.runId, itemIds: batch.map((b) => b.id) })
      } catch {
        res = { ok: false, error: "The connection dropped. Check your internet and continue." }
      }
      if (!res.ok) {
        cur = { ...cur, error: res.error }
        break
      }
      cur = { ...cur, results: { ...cur.results, ...Object.fromEntries(res.results.map((r) => [r.id, r])) } }
      setRun(cur)
    }
    setRun({ ...cur, running: false })
    router.refresh()
  }

  return {
    run,
    start: (kind: Kind, runId: string, items: RunItem[]) => send({ kind, runId, items, results: {}, running: true }, items),
    /** Failed items, and any the run never got to. */
    retry: () => run && send(run, run.items.filter((i) => !run.results[i.id] || run.results[i.id].status === "failed")),
    stop: () => void (stop.current = true),
    clear: () => setRun(null),
  }
}

/** How far a run has got, for a button or a progress line. */
export const runDone = (run: Run) => Object.keys(run.results).length

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Keeps the sheet's button in view under a long list. */
export function PinnedAction({ children }: { children: React.ReactNode }) {
  return (
    <div className="sticky -bottom-[max(1.25rem,env(safe-area-inset-bottom))] -mx-5 -mb-[max(1.25rem,env(safe-area-inset-bottom))] border-t bg-background px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
      {children}
    </div>
  )
}

/** Old price → new price. */
export function PriceMove({ from, to }: { from: number | null; to: number }) {
  return (
    <span className="shrink-0 font-mono text-xs">
      <span className="text-muted-foreground line-through">{from == null ? "—" : formatCents(from)}</span>{" "}
      <b>{formatCents(to)}</b>
    </span>
  )
}

/** Progress while a run is going, then what happened and what needs another try. */
export function RunReport({ run, onRetry, onStop, children }: { run: Run; onRetry: () => void; onStop: () => void; children?: React.ReactNode }) {
  const undo = run.kind === "undo"
  const done = runDone(run)
  const results = Object.values(run.results)
  const count = (s: RepriceItemResult["status"]) => results.filter((r) => r.status === s).length
  const sum = (k: "synced" | "pending") => results.reduce((a, r) => a + r[k], 0)
  const left = run.items.length - done
  const failed = run.items.filter((i) => run.results[i.id]?.status === "failed")
  const skipped = run.items.filter((i) => ["sold", "changed"].includes(run.results[i.id]?.status))

  if (run.running) {
    return (
      <div className="flex flex-col gap-4" role="status">
        <p className="flex items-center gap-2 font-semibold">
          <Loader2 className="size-4 animate-spin text-brand" /> {undo ? "Putting prices back" : "Updating prices"}: {done} of {run.items.length}
        </p>
        <div className="h-3 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${Math.max(3, (done / run.items.length) * 100)}%` }} />
        </div>
        <p className="text-sm text-muted-foreground">You can close this and keep using FlipLedger. Leave the tab open until it&apos;s done.</p>
        <button onClick={onStop} className="h-12 rounded-2xl border bg-card font-semibold">Stop</button>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4 text-sm">
      <div className="flex flex-col gap-1.5 rounded-2xl border bg-card p-4" role="status">
        <p className="flex items-center gap-2 text-base font-semibold">
          {count("done") > 0 && <CheckCircle2 className="size-5 text-profit" />}
          {count("done") > 0 ? plural(count("done"), "price") : "No prices"} {undo ? "put back" : "changed"}
        </p>
        {sum("synced") > 0 && <p>{plural(sum("synced"), "listing")} updated on eBay.</p>}
        {sum("pending") > 0 && (
          <p>{plural(sum("pending"), "listing")} on other sites still {sum("pending") === 1 ? "needs" : "need"} you: open the items under &quot;Needs Update&quot; and save the price on each site.</p>
        )}
      </div>

      {left > 0 && (
        <div className="flex flex-col gap-3 rounded-2xl border border-brand/40 bg-brand-soft p-4">
          <p>{run.error ?? "Stopped."} {plural(left, "item")} not done yet.</p>
        </div>
      )}
      {failed.length > 0 && (
        <div className="flex flex-col gap-2 rounded-2xl border border-destructive/30 bg-card p-4">
          <p className="flex items-center gap-2 font-semibold"><TriangleAlert className="size-4 text-destructive" /> {plural(failed.length, "item")} didn&apos;t go through</p>
          <ul className="flex flex-col gap-2">
            {failed.map((i) => (
              <li key={i.id}>
                <span className="block truncate font-medium">{i.title}</span>
                <span className="text-xs text-muted-foreground">{run.results[i.id].error}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {(left > 0 || failed.length > 0) && (
        <button onClick={onRetry} className="h-12 rounded-2xl bg-brand font-bold text-ink">
          {left > 0 ? `Continue (${left + failed.length})` : `Retry (${failed.length})`}
        </button>
      )}
      {skipped.length > 0 && (
        <div className="rounded-2xl border bg-card p-4">
          <p className="font-semibold">{plural(skipped.length, "item")} left alone</p>
          <ul className="mt-1 flex flex-col gap-1 text-xs text-muted-foreground">
            {skipped.map((i) => (
              <li key={i.id} className="truncate">
                {i.title}: {run.results[i.id].status === "sold" ? "no longer in stock" : undo ? "its price was changed again since" : "its price changed since you opened this page"}
              </li>
            ))}
          </ul>
        </div>
      )}
      {children}
    </div>
  )
}
