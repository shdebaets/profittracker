// Scan to Comp's profit box: what's left after a platform's selling fee, the shipping label and
// what you paid. Platforms and fees come from the cross-lister registry's fee presets (with each
// site's tiers, `feeFor`), plus "FB shipped" next to Facebook's local pickup. Pure.
import { MARKETPLACES } from "@/lib/marketplaces/registry"
import { calcSale, feeFor, feeLabel, type FeeRates } from "@/lib/profit"
import type { Platform } from "@/lib/types"
import { DEFAULT_LABEL_CENTS } from "./stats"

export type ProfitPlatform = { id: string; label: string; preset: Platform }

/** Every marketplace in the registry with its fee preset, eBay first; Facebook as local and shipped. */
export const PROFIT_PLATFORMS: ProfitPlatform[] = MARKETPLACES.flatMap((m) =>
  m.id === "facebook"
    ? [
        { id: "facebook", label: "FB local", preset: m.feePreset },
        { id: "facebook_shipped", label: "FB shipped", preset: "facebook" as Platform },
      ]
    : [{ id: m.id, label: m.short, preset: m.feePreset }],
)

export const profitPlatform = (id: string | null | undefined): ProfitPlatform =>
  PROFIT_PLATFORMS.find((p) => p.id === id) ?? PROFIT_PLATFORMS[0]

/** "Buy at $8, sells for ~$32 on Mercari, profit ~$19" after the fee and the label. */
export function platformProfit(costCents: number, sellCents: number, platform = "ebay", labelCents = DEFAULT_LABEL_CENTS, rates?: FeeRates) {
  const fee = feeFor(profitPlatform(platform).preset, sellCents, rates)
  const s = calcSale({
    costCents,
    salePriceCents: sellCents,
    quantity: 1,
    feePct: fee.pct,
    feeFixedCents: fee.fixedCents,
    labelCostCents: Math.max(0, labelCents),
  })
  return { profit: s.net, fees: s.fees, label: s.shipping, roi: costCents > 0 ? s.net / costCents : null }
}

/** The fee at this sale price: "13.6% + $0.40", "$2.95", "no fee". */
export function feeText(p: ProfitPlatform, sellCents: number, rates?: FeeRates): string {
  return feeLabel(feeFor(p.preset, sellCents, rates))
}
