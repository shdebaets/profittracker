export type Range = "all" | "today" | "week" | "month"

export const RANGE_LABELS: Record<Range, string> = {
  all: "All Time",
  today: "Today",
  week: "This Week",
  month: "This Month",
}

/** Start of the range in local time; null for "all". Week starts Sunday. */
export function rangeStart(range: Range, now = new Date()): Date | null {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  switch (range) {
    case "all":
      return null
    case "today":
      return d
    case "week":
      d.setDate(d.getDate() - d.getDay())
      return d
    case "month":
      return new Date(now.getFullYear(), now.getMonth(), 1)
  }
}

/**
 * A range the seller picks: yyyy-mm-dd days in local time, both included (tracker row 271).
 * An empty side is open-ended. Reversed days are swapped.
 */
export type CustomRange = { from: string; to: string }
/** A preset or a custom range. Everything that filters by time takes this. */
export type Period = Range | CustomRange

export const isCustom = (p: Period): p is CustomRange => typeof p === "object"

function localDay(dateStr: string): Date {
  const [y, mo, da] = dateStr.split("-").map(Number)
  return new Date(y, mo - 1, da)
}

/** Start (included) and end (excluded: the day after `to`) of a custom range; null = open. */
export function customBounds(p: CustomRange): { start: Date | null; end: Date | null } {
  let { from, to } = p
  if (from && to && from > to) [from, to] = [to, from]
  const start = from ? localDay(from) : null
  let end: Date | null = null
  if (to) {
    end = localDay(to)
    end.setDate(end.getDate() + 1)
  }
  return { start, end }
}

export function inRange(iso: string | null | undefined, period: Period, now = new Date()): boolean {
  if (period === "all") return true
  if (!iso) return false
  const t = new Date(iso)
  if (isCustom(period)) {
    const { start, end } = customBounds(period)
    return (!start || t >= start) && (!end || t < end)
  }
  const start = rangeStart(period, now)!
  return t >= start && t <= now
}

const shortDay = (d: Date, withYear: boolean) =>
  d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(withYear ? { year: "numeric" } : {}) })

/** "Nov 1 – Nov 30", "Dec 20, 2025 – Jan 5, 2026", "Since Nov 1", "Through Nov 30". */
export function periodLabel(p: Period, now = new Date()): string {
  if (!isCustom(p)) return RANGE_LABELS[p]
  const { start, end } = customBounds(p)
  const last = end ? new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1) : null
  const thisYear = now.getFullYear()
  if (start && last) {
    const sameYear = start.getFullYear() === last.getFullYear()
    const withYear = !sameYear || start.getFullYear() !== thisYear
    if (start.getTime() === last.getTime()) return shortDay(start, withYear)
    return `${shortDay(start, !sameYear || withYear)} – ${shortDay(last, withYear)}`
  }
  if (start) return `Since ${shortDay(start, start.getFullYear() !== thisYear)}`
  if (last) return `Through ${shortDay(last, last.getFullYear() !== thisYear)}`
  return RANGE_LABELS.all
}

/** A starting custom range when the seller taps Custom: from the preset they were on (else the 1st of the month) to today. */
export function customFrom(p: Period, now = new Date()): CustomRange {
  if (isCustom(p)) return p
  const start = (p === "all" ? null : rangeStart(p, now)) ?? new Date(now.getFullYear(), now.getMonth(), 1)
  return { from: toDateInput(start), to: toDateInput(now) }
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
}

export function relativeTime(iso: string, now = new Date()): string {
  const s = Math.round((now.getTime() - new Date(iso).getTime()) / 1000)
  if (s < 60) return "just now"
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.round(h / 24)
  if (d < 30) return `${d}d ago`
  return formatDate(iso)
}

/** Whole days from now until an ISO date (yyyy-mm-dd), negative if past. */
export function daysUntil(dateStr: string, now = new Date()): number {
  const [y, mo, da] = dateStr.split("-").map(Number)
  const target = new Date(y, mo - 1, da)
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((target.getTime() - today.getTime()) / 86_400_000)
}

export function addDays(days: number, from = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + days)
  return toDateInput(d)
}

export function toDateInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** Timestamp for a yyyy-mm-dd picked in a date input: now if it's today, else local noon. */
export function dateInputToIso(dateStr: string, now = new Date()): string {
  if (!dateStr || dateStr === toDateInput(now)) return now.toISOString()
  return new Date(`${dateStr}T12:00:00`).toISOString()
}

/** "Sep 23 at 5:15 PM" */
export function formatDateAt(iso: string): string {
  const d = new Date(iso)
  const day = d.toLocaleDateString("en-US", { month: "short", day: "numeric" })
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
  return `${day} at ${time}`
}

/**
 * Checks a sale's dates from the entry form (tracker row 270): the sold day can't be after today
 * or before the purchase day. Returns a message for the seller, or null when they're fine.
 */
export function saleDateProblem(soldDate: string, purchasedDate: string | null, now = new Date()): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(soldDate)) return "Pick the date it sold."
  if (soldDate > toDateInput(now)) return "The sold date can't be in the future."
  if (purchasedDate && soldDate < purchasedDate) return "The sold date can't be before the purchase date."
  return null
}
