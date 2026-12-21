"use client"

import { Tag } from "lucide-react"
import { useFeeRates } from "@/components/fee-rates"
import { feeLabel, pickablePresets, presetFor, type Fee } from "@/lib/profit"
import type { Platform } from "@/lib/types"
import { cn } from "@/lib/utils"

/** The seller's own fee: a percent and/or a flat dollar amount, as typed. */
export function customFee(customPct: string, customFixed: string): Fee {
  return {
    pct: Math.min(1, Math.max(0, (Number(customPct) || 0) / 100)),
    fixedCents: Math.max(0, Math.round((Number(customFixed) || 0) * 100)),
  }
}

export function FeePresetGrid({
  platform, onPlatform, customPct, onCustomPct, customFixed, onCustomFixed, fee,
}: {
  platform: Platform
  onPlatform: (p: Platform) => void
  customPct: string
  onCustomPct: (v: string) => void
  /** Custom flat fee in dollars, as typed. */
  customFixed: string
  onCustomFixed: (v: string) => void
  /** What this sale will be charged (after the preset's tiers). */
  fee: Fee
}) {
  // A sale saved with an old preset still shows it as picked.
  const rates = useFeeRates()
  const pickable = pickablePresets(rates)
  const presets = pickable.some((p) => p.id === platform) ? pickable : [...pickable, presetFor(platform)]
  return (
    <div className="rounded-2xl border bg-card p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-bold tracking-wide uppercase">
          <Tag className="size-4 text-muted-foreground" /> Platform & payment fee
        </p>
        <span className="font-mono text-sm font-semibold text-brand">{feeLabel(fee)}</span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {presets.map((p) => (
          <button
            key={p.id} type="button" onClick={() => onPlatform(p.id)}
            className={cn(
              "rounded-xl border px-3 py-2.5 text-left transition",
              platform === p.id ? "border-brand bg-brand text-ink" : "bg-card",
            )}
          >
            <p className="text-sm font-bold leading-tight">{p.label}</p>
            <p className={cn("truncate text-xs", platform === p.id ? "text-ink/70" : "text-muted-foreground")}>{p.hint}</p>
          </button>
        ))}
      </div>
      {platform === "custom" && (
        <div className="mt-3 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <label className="flex h-12 items-center gap-2 rounded-xl border bg-muted/60 px-4">
              <input
                inputMode="decimal" placeholder="e.g. 12.9" value={customPct} aria-label="Fee percent"
                onChange={(e) => onCustomPct(e.target.value.replace(/[^0-9.]/g, ""))}
                className="w-full min-w-0 bg-transparent font-mono font-semibold outline-none"
              />
              <span className="font-mono text-muted-foreground">%</span>
            </label>
            <label className="flex h-12 items-center gap-2 rounded-xl border bg-muted/60 px-4">
              <span className="font-mono text-muted-foreground">+$</span>
              <input
                inputMode="decimal" placeholder="0.00" value={customFixed} aria-label="Flat fee in dollars"
                onChange={(e) => onCustomFixed(e.target.value.replace(/[^0-9.]/g, ""))}
                className="w-full min-w-0 bg-transparent font-mono font-semibold outline-none"
              />
            </label>
          </div>
          <p className="text-xs text-muted-foreground">
            Type a percent, a dollar amount, or both. Know the exact fee you paid? Leave % empty and put it in $.
          </p>
        </div>
      )}
    </div>
  )
}
