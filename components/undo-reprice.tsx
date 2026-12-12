"use client"

import { Undo2 } from "lucide-react"
import { useState, useSyncExternalStore } from "react"
import { BottomSheet } from "@/components/bottom-sheet"
import { PinnedAction, PriceMove, runDone, RunReport, useRepriceRun } from "@/components/reprice-run"
import type { LastReprice } from "@/lib/reprice"

const subscribe = () => () => {}

/** "Last reprice: 12 items. Undo", for a run saved in the last 30 days. After an undo the run before it shows. */
export function UndoReprice({ last }: { last: LastReprice | null }) {
  const [open, setOpen] = useState(false)
  const { run, start, retry, stop, clear } = useRepriceRun()
  // The server doesn't know the seller's time zone, so the time is only shown once this runs in the browser.
  const mounted = useSyncExternalStore(subscribe, () => true, () => false)
  // The run being undone stays on screen when the page refreshes to the one before it.
  const [picked, setPicked] = useState<LastReprice | null>(null)
  const shown = picked ?? last
  if (!shown) return null
  const n = shown.items.length
  const when = mounted ? `, ${new Date(shown.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : ""

  const close = (o: boolean) => {
    setOpen(o)
    if (!o && !run?.running) {
      clear()
      setPicked(null)
    }
  }
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="flex items-center gap-3 rounded-2xl border bg-card px-4 py-3 text-left text-sm"
      >
        <Undo2 className="size-4 shrink-0 text-brand" />
        <span className="min-w-0 flex-1">
          Last reprice: {n} item{n === 1 ? "" : "s"}{when}
        </span>
        <b className="shrink-0">{run?.running ? `${runDone(run)} of ${run.items.length}` : "Undo"}</b>
      </button>
      <BottomSheet
        open={open} onOpenChange={close}
        icon={<Undo2 className="size-5 text-brand" />} iconClass="bg-brand-soft"
        title="Undo reprice" description={`${n} item${n === 1 ? "" : "s"}${when}`}
      >
        {run ? (
          <RunReport run={run} onRetry={retry} onStop={stop}>
            <button onClick={() => close(false)} className="h-12 rounded-2xl bg-ink font-bold text-white">Done</button>
          </RunReport>
        ) : (
          <div className="flex flex-col gap-4 text-sm">
            <p className="text-muted-foreground">
              Each item goes back to its old price. eBay listings change by themselves; on other sites you save the old price again. Items sold or re-priced since are left alone.
            </p>
            <ul className="flex flex-col gap-2 rounded-2xl border bg-card p-4">
              {shown.items.map((i) => (
                <li key={i.id} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate">{i.title}</span>
                  {i.from == null ? <span className="text-xs text-muted-foreground">back to no price</span> : <PriceMove from={i.to} to={i.from} />}
                </li>
              ))}
            </ul>
            <PinnedAction>
              <button
                onClick={() => {
                  setPicked(shown)
                  start("undo", shown.runId, shown.items)
                }}
                className="h-12 w-full rounded-2xl bg-brand font-bold text-ink"
              >
                Put {n === 1 ? "the old price" : `${n} old prices`} back
              </button>
            </PinnedAction>
          </div>
        )}
      </BottomSheet>
    </>
  )
}
