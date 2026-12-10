"use client"

import { CalendarRange } from "lucide-react"
import { FieldLabel, TextInput } from "@/components/fields"
import { customFrom, isCustom, periodLabel, toDateInput, type Period, type Range } from "@/lib/dates"
import { cn } from "@/lib/utils"

/**
 * Time presets plus "Custom" start/end days (tracker row 271, Paige, Dec 10 2026: members want
 * sales for any range of dates). Picking Custom starts from the preset they were on.
 */
export function PeriodPicker({
  value, onChange, presets, customCount, className,
}: {
  value: Period
  onChange: (p: Period) => void
  presets: { value: Range; label: React.ReactNode }[]
  /** Shown next to "Custom" while a custom range is on (e.g. how many rows it matches). */
  customCount?: number
  className?: string
}) {
  const custom = isCustom(value)
  const today = toDateInput(new Date())
  const btn = (active: boolean) =>
    cn(
      "flex min-w-0 flex-auto items-center justify-center gap-1 rounded-xl px-1.5 py-2.5 text-sm font-semibold whitespace-nowrap transition",
      active ? "bg-card text-foreground shadow-sm" : "text-muted-foreground",
    )

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <div className="flex gap-1 rounded-2xl bg-muted p-1">
        {presets.map((o) => (
          <button key={o.value} type="button" onClick={() => onChange(o.value)} className={btn(!custom && value === o.value)}>
            {o.label}
          </button>
        ))}
        <button
          type="button" aria-pressed={custom} onClick={() => !custom && onChange(customFrom(value))}
          className={btn(custom)}
        >
          <CalendarRange className="hidden size-4 shrink-0 min-[420px]:block" /> Custom
          {custom && customCount !== undefined && <span className="font-mono text-xs text-muted-foreground">({customCount})</span>}
        </button>
      </div>
      {custom && (
        <div className="rounded-2xl border bg-card p-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="min-w-0">
              <FieldLabel htmlFor="period-from" className="mb-1 text-xs">From</FieldLabel>
              <TextInput
                id="period-from" type="date" className="h-11 px-3 text-[15px]" max={value.to || today}
                value={value.from} onChange={(e) => onChange({ ...value, from: e.target.value })}
              />
            </div>
            <div className="min-w-0">
              <FieldLabel htmlFor="period-to" className="mb-1 text-xs">To</FieldLabel>
              <TextInput
                id="period-to" type="date" className="h-11 px-3 text-[15px]" min={value.from || undefined}
                value={value.to} onChange={(e) => onChange({ ...value, to: e.target.value })}
              />
            </div>
          </div>
          <p suppressHydrationWarning className="mt-2 text-xs text-muted-foreground">
            Showing <b className="text-foreground">{periodLabel(value)}</b>. Both days count.
          </p>
        </div>
      )}
    </div>
  )
}
