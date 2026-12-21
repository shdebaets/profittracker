"use client"

import { Loader2 } from "lucide-react"
import { useState, useTransition } from "react"
import { toast } from "sonner"
import { previewEbayRecalc, recalcEbayFees, saveEbayFeeRate, type EbayRecalcPreview } from "@/app/(app)/actions/fees"
import { FieldLabel, TextInput } from "@/components/fields"
import { parseEbayRate, rateText } from "@/lib/fees/ebay-rate"
import { formatCents } from "@/lib/money"
import { EBAY_STANDARD_PCT } from "@/lib/profit"

/**
 * Settings → eBay fee rate (tracker row 332): store subscribers pay less than eBay's standard 13.6%.
 * Used for eBay sales logged or imported by hand; past ones can be moved onto it.
 */
export function EbayFeeRate({ pct, member }: { pct: number | null; member: boolean }) {
  const [input, setInput] = useState(pct == null ? "" : rateText(pct))
  const [saved, setSaved] = useState(pct)
  const [from, setFrom] = useState("")
  const [preview, setPreview] = useState<EbayRecalcPreview | null>(null)
  const [pending, start] = useTransition()
  const parsed = parseEbayRate(input)
  const bad = Number.isNaN(parsed)
  const changed = !bad && parsed !== saved
  const current = saved ?? EBAY_STANDARD_PCT
  const fromIso = from ? new Date(`${from}T00:00:00`).toISOString() : null

  function check(rate = current, since = fromIso) {
    start(async () => {
      const res = await previewEbayRecalc({ pct: rate, fromIso: since })
      if (!res.ok) return void toast.error(res.error)
      setPreview(res.data)
    })
  }

  function save() {
    if (bad) return
    start(async () => {
      const res = await saveEbayFeeRate(parsed)
      if (!res.ok) return void toast.error(res.error)
      setSaved(parsed)
      setInput(parsed == null ? "" : rateText(parsed))
      toast.success(`eBay fee rate saved: ${rateText(parsed)}%`)
      if (member) {
        const p = await previewEbayRecalc({ pct: parsed ?? EBAY_STANDARD_PCT, fromIso })
        if (p.ok) setPreview(p.data)
      }
    })
  }

  function update() {
    if (!preview?.count) return
    start(async () => {
      const res = await recalcEbayFees({ pct: current, fromIso })
      if (!res.ok) return void toast.error(res.error)
      toast.success(`${res.data.updated} eBay sale${res.data.updated === 1 ? "" : "s"} now use ${rateText(current)}%`)
      setPreview({ count: 0, feesBefore: 0, feesAfter: 0 })
    })
  }

  return (
    <section id="ebay-fee" className="flex scroll-mt-4 flex-col gap-3 rounded-3xl border bg-card p-5 shadow-sm">
      <div>
        <FieldLabel htmlFor="ebay-fee-rate">eBay fee rate</FieldLabel>
        <div className="flex gap-2">
          <label className="flex h-12 flex-1 items-center gap-2 rounded-2xl border bg-muted/60 px-4 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20">
            <input
              id="ebay-fee-rate" inputMode="decimal" placeholder={rateText(EBAY_STANDARD_PCT)} value={input}
              onChange={(e) => setInput(e.target.value.replace(/[^0-9.,]/g, ""))}
              className="w-full min-w-0 bg-transparent font-mono font-semibold outline-none"
            />
            <span className="shrink-0 whitespace-nowrap font-mono text-sm text-muted-foreground">% + $0.40</span>
          </label>
          <button
            type="button" onClick={save} disabled={pending || !changed}
            className="h-12 shrink-0 rounded-2xl bg-ink px-5 font-bold text-white disabled:opacity-40"
          >
            Save
          </button>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {bad
            ? `Enter a percent above 0 and up to 30, like 12.7. Leave it empty for eBay's standard ${rateText(EBAY_STANDARD_PCT)}%.`
            : `What eBay charges you per sale. ${rateText(EBAY_STANDARD_PCT)}% is eBay's standard; with an eBay Store it's often lower (12.7% in most categories). Used for eBay sales you log or import yourself. Sales FlipLedger brings in from your connected eBay already use eBay's exact fee.`}
        </p>
      </div>

      {member && (
        <div className="flex flex-col gap-2 rounded-2xl bg-muted/60 p-3 text-sm">
          <p className="font-semibold">Past eBay sales</p>
          {preview === null ? (
            <>
              <p className="text-muted-foreground">See which eBay sales you logged or imported were counted at a different rate than {rateText(current)}%.</p>
              <button type="button" onClick={() => check()} disabled={pending} className="flex h-11 items-center justify-center gap-2 rounded-xl border bg-card font-semibold disabled:opacity-60">
                {pending && <Loader2 className="size-4 animate-spin" />} Check past sales
              </button>
            </>
          ) : preview.count === 0 ? (
            <p className="text-muted-foreground">All your eBay sales use {rateText(current)}% or eBay&apos;s exact fee. Nothing to update.</p>
          ) : (
            <>
              <p>
                <b>{preview.count} eBay sale{preview.count === 1 ? "" : "s"}</b> {preview.count === 1 ? "was" : "were"} counted at another rate. At {rateText(current)}% their fees go from{" "}
                <span className="font-mono">{formatCents(preview.feesBefore)}</span> to <span className="font-mono">{formatCents(preview.feesAfter)}</span>.
              </p>
              <div>
                <label htmlFor="ebay-fee-from" className="mb-1 block text-xs font-semibold text-muted-foreground">Only sales from (optional)</label>
                <TextInput
                  id="ebay-fee-from" type="date" value={from} className="h-11"
                  onChange={(e) => { setFrom(e.target.value); check(current, e.target.value ? new Date(`${e.target.value}T00:00:00`).toISOString() : null) }}
                />
              </div>
              <button type="button" onClick={update} disabled={pending} className="flex h-11 items-center justify-center gap-2 rounded-xl bg-profit font-bold text-white disabled:opacity-60">
                {pending && <Loader2 className="size-4 animate-spin" />} Update {preview.count} sale{preview.count === 1 ? "" : "s"} to {rateText(current)}%
              </button>
              <p className="text-xs text-muted-foreground">The $0.40 per order stays. To undo, set your old rate and update again.</p>
            </>
          )}
        </div>
      )}
    </section>
  )
}
