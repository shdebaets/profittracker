// Listing several sites from the desktop lister (row 232): one extension job per site, one at a
// time with a gap between them, and what each job's live status says. Pure, so it's unit tested.
import type { MarketplaceId } from "@/lib/marketplaces/registry"

export type JobPhase = "queued" | "opening" | "filling" | "countdown" | "publishing" | "needs_you" | "live" | "failed"

export type ListJob = {
  marketplace: MarketplaceId
  phase: JobPhase
  jobId?: string
  /** Seconds left in the auto-publish countdown. */
  seconds?: number
  /** Why it needs the seller, or why it failed. */
  note?: string
  /** The tab was opened in the background (the seller can bring it forward). */
  background?: boolean
}

/** What the extension reports while it works (extension 0.14.0+). */
export type JobProgress = { state: "filling" | "countdown" | "publishing" | "needs_you"; seconds?: number; note?: string }

/** Wait between starting one site and the next, so the sites don't see a burst of new listings. */
export const SITE_GAP_MS = 20_000

/** A job that won't move without the seller or is over: the next site may start. */
export const settled = (p: JobPhase) => p === "needs_you" || p === "live" || p === "failed"
export const running = (p: JobPhase) => p === "opening" || p === "filling" || p === "countdown" || p === "publishing"

export function jobLabel(j: ListJob, site: string): string {
  switch (j.phase) {
    case "queued": return "Waiting its turn"
    case "opening": return `Opening ${site}…`
    case "filling": return "Filling…"
    case "countdown": return `Publishing in ${j.seconds ?? 5}…`
    case "publishing": return "Publishing…"
    case "needs_you": return "Needs you"
    case "live": return "Live"
    case "failed": return "Didn't list"
  }
}

/** Queue the picked sites after whatever is already there; a site already queued or running isn't added twice. */
export function enqueue(jobs: ListJob[], sites: MarketplaceId[]): ListJob[] {
  const busy = new Set(jobs.filter((j) => !settled(j.phase)).map((j) => j.marketplace))
  const kept = jobs.filter((j) => !sites.includes(j.marketplace) || busy.has(j.marketplace))
  return [...kept, ...sites.filter((s) => !busy.has(s)).map((marketplace): ListJob => ({ marketplace, phase: "queued" }))]
}

/** The next site to start, once nothing is running; null while one is still on the go or none is waiting. */
export function nextToStart(jobs: ListJob[]): MarketplaceId | null {
  if (jobs.some((j) => running(j.phase))) return null
  return jobs.find((j) => j.phase === "queued")?.marketplace ?? null
}

const patch = (jobs: ListJob[], pick: (j: ListJob) => boolean, p: Partial<ListJob>) => jobs.map((j) => (pick(j) ? { ...j, ...p } : j))

export function started(jobs: ListJob[], site: MarketplaceId, jobId: string, background: boolean): ListJob[] {
  return patch(jobs, (j) => j.marketplace === site && j.phase === "queued", { phase: "opening", jobId, background })
}

export function progressed(jobs: ListJob[], jobId: string, p: JobProgress): ListJob[] {
  const phase: JobPhase = p.state
  return patch(jobs, (j) => j.jobId === jobId && j.phase !== "live" && j.phase !== "failed", { phase, seconds: p.seconds, note: p.note })
}

/** LISTED came back: only a link proves it's up (row 307); without one the seller has to look. */
export function listed(jobs: ListJob[], jobId: string, hasLink: boolean): ListJob[] {
  return patch(jobs, (j) => j.jobId === jobId, hasLink ? { phase: "live", note: undefined } : { phase: "needs_you", note: "Couldn't confirm it's up. Check the site and paste the link." })
}

export function failed(jobs: ListJob[], jobId: string, error: string): ListJob[] {
  return patch(jobs, (j) => j.jobId === jobId, { phase: "failed", note: error })
}

/** Take a waiting site off the queue. */
export function unqueue(jobs: ListJob[], site: MarketplaceId): ListJob[] {
  return jobs.filter((j) => !(j.marketplace === site && j.phase === "queued"))
}
