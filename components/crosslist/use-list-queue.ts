"use client"

// Runs the desktop lister's extension jobs (row 232): one site at a time, SITE_GAP_MS after the last
// one settled, each in a background tab where the site allows it (registry `background`), with live
// status from the extension (0.14.0+). Saving a listed result stays with ExtensionBridge.
import { useEffect, useRef, useState } from "react"
import type { Draft } from "@/components/crosslist/listing-copy"
import { extListingFor } from "@/components/crosslist/assisted-section"
import { listedResult } from "@/lib/crosslist/unconfirmed"
import {
  enqueue, failed, listed, nextToStart, progressed, SITE_GAP_MS, started, unqueue, type ListJob,
} from "@/lib/crosslist/list-jobs"
import {
  extensionCanBackground, listWithExtension, onExtensionProgress, onExtensionResult, showExtensionTab, stopExtensionJob,
} from "@/lib/extension"
import { marketplace, type MarketplaceId } from "@/lib/marketplaces/registry"
import type { AiHints } from "@/lib/ai/hints"
import type { Item } from "@/lib/types"

/** No word from the extension this long after opening a site: it isn't there or didn't start. */
const OPEN_TIMEOUT_MS = 90_000

export function useListQueue({
  item, draftFor, saveDraft, hints,
}: { item: Item; draftFor: (site: MarketplaceId) => Draft; saveDraft: () => Promise<boolean>; hints: AiHints | null }) {
  const [jobs, setJobs] = useState<ListJob[]>([])

  useEffect(() => onExtensionProgress((jobId, p) => setJobs((j) => progressed(j, jobId, p))), [])
  useEffect(
    () =>
      onExtensionResult((r) => {
        if (r.type === "LISTED") setJobs((j) => listed(j, r.jobId, listedResult(r.url).save))
        else if (r.type === "ERROR" && r.jobId) setJobs((j) => failed(j, r.jobId!, r.error))
      }),
    [],
  )

  // The next site starts a gap after the previous one settled (or at once, for the first).
  const next = nextToStart(jobs)
  const anyStarted = jobs.some((j) => j.jobId)
  const readyAt = useRef<number | null>(null)
  const latest = useRef({ item, draftFor, hints })
  useEffect(() => {
    latest.current = { item, draftFor, hints }
  })
  useEffect(() => {
    if (!next) {
      readyAt.current = null
      return
    }
    readyAt.current ??= Date.now() + (anyStarted ? SITE_GAP_MS : 0)
    const t = setTimeout(() => {
      readyAt.current = null
      const { item: it, draftFor: df, hints: h } = latest.current
      const m = marketplace(next)
      const background = !!m.background && extensionCanBackground()
      const jobId = listWithExtension(next, extListingFor(it, m, df(next), h), { background })
      setJobs((j) => {
        const s = started(j, next, jobId, background)
        // Extensions before 0.14.0 send no progress: the tab is in front, waiting for the seller.
        return extensionCanBackground() ? s : progressed(s, jobId, { state: "needs_you", note: `Opened ${m.label} in a new tab. Finish it there.` })
      })
    }, Math.max(0, readyAt.current - Date.now()))
    return () => clearTimeout(t)
  }, [next, anyStarted])

  // A site that never answers doesn't hold up the rest.
  const opening = jobs.filter((j) => j.phase === "opening" && j.jobId).map((j) => j.jobId!).join(",")
  useEffect(() => {
    if (!opening) return
    const t = setTimeout(() => {
      for (const id of opening.split(",")) setJobs((j) => (j.some((x) => x.jobId === id && x.phase === "opening") ? failed(j, id, "The extension didn't answer. Reload this page and try again.") : j))
    }, OPEN_TIMEOUT_MS)
    return () => clearTimeout(t)
  }, [opening])

  return {
    jobs,
    jobFor: (site: MarketplaceId) => jobs.find((j) => j.marketplace === site),
    /** Queue these sites; the details are saved first so every site gets the same ones. */
    async list(sites: MarketplaceId[]) {
      if (!sites.length || !(await saveDraft())) return
      setJobs((j) => enqueue(j, sites))
    },
    unqueue: (site: MarketplaceId) => setJobs((j) => unqueue(j, site)),
    /** Stop: no auto-publish; the filled form waits in its tab. Shown at once (the extension confirms with needs_you). */
    stop(jobId: string) {
      stopExtensionJob(jobId)
      setJobs((j) => progressed(j, jobId, { state: "needs_you", note: "Stopped. Check it in its tab, then publish it yourself." }))
    },
    show: (jobId: string) => showExtensionTab(jobId),
  }
}
