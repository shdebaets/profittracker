"use client"

import { Loader2, Undo2 } from "lucide-react"
import { useEffect, useState, useTransition } from "react"
import { toast } from "sonner"
import {
  applySaleFix, lastSaleFix, previewSaleFix, undoSaleFix, type FixPreview, type LastSaleFix,
} from "@/app/(app)/actions/fix-sales"
import { FieldLabel, MoneyInput, NativeSelect, Segmented, TextInput, WeightInput } from "@/components/fields"
import { useFeeRates } from "@/components/fee-rates"
import { FIX_BATCH, FIX_PROBLEMS, FIX_SITES, profitEffect, type FixProblem, type FixSite, type PlannedFix } from "@/lib/fees/fix-sales"
import { formatCents, formatSignedCents, toCents } from "@/lib/money"
import { feeLabel, pickablePresets } from "@/lib/profit"
import { BOX_PRESETS, cheapestTypical, estimateShipping, type BoxPresetId } from "@/lib/shipping/estimate"
import type { Platform } from "@/lib/types"

type Mode = "label" | "fee" | "ebay"
const SITE_LABEL = Object.fromEntries(FIX_SITES.map((s) => [s.id, s.label])) as Record<FixSite, string>
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const shortDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "No date")

/**
 * Settings → Fix past sales (tracker row 368): find sales with a $0 label or $0 fee, set a label
 * cost or fee on the ones you tick, or read eBay's exact fee. The last run can be undone.
 */
export function FixSalesForm({ ebayConnected }: { ebayConnected: boolean }) {
  const rates = useFeeRates()
  const presets = pickablePresets(rates)
  const [site, setSite] = useState<FixSite | "any">("any")
  const [problem, setProblem] = useState<FixProblem>("either")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [mode, setMode] = useState<Mode>("label")
  const [label, setLabel] = useState("")
  const [lb, setLb] = useState("")
  const [oz, setOz] = useState("")
  const [box, setBox] = useState<BoxPresetId>("poly")
  const [preset, setPreset] = useState<Platform>("poshmark")
  const [customPct, setCustomPct] = useState("")
  const [customFixed, setCustomFixed] = useState("")
  const [preview, setPreview] = useState<FixPreview | null>(null)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [last, setLast] = useState<LastSaleFix>(null)
  const [pending, start] = useTransition()

  useEffect(() => {
    lastSaleFix().then((r) => r.ok && setLast(r.data))
  }, [])

  const weightOz = (Number(lb) || 0) * 16 + (Number(oz) || 0)
  const dims = BOX_PRESETS.find((b) => b.id === box)!.dims
  const estimate = weightOz > 0 ? cheapestTypical(estimateShipping(weightOz, { lengthIn: dims[0], widthIn: dims[1], heightIn: dims[2] })) : null

  const filter = () => ({ site, problem, from: from || null, to: to || null, tzOffsetMin: new Date().getTimezoneOffset() })
  function change() {
    // No amount yet: just find, so the seller sees how many sales need one.
    if (mode === "label") return label.trim() === "" ? {} : { labelCents: toCents(label) }
    if (mode === "ebay") return { ebay: true }
    if (preset === "custom") {
      const pct = (Number(customPct.replace(",", ".")) || 0) / 100
      const fixedCents = toCents(customFixed)
      if (!(pct >= 0 && pct <= 0.5)) return null
      return { fee: { preset, pct, fixedCents } }
    }
    return { fee: { preset } }
  }

  function find() {
    const c = change()
    if (!c) return void toast.error("Enter a fee between 0% and 50%.")
    start(async () => {
      const res = await previewSaleFix({ filter: filter(), change: c })
      if (!res.ok) return void toast.error(res.error)
      setPreview(res.data)
      setTicked(new Set(res.data.changes.filter((x) => !x.kept).map((x) => x.id)))
    })
  }

  const picked = preview?.changes.filter((c) => !c.kept && ticked.has(c.id)) ?? []

  function apply() {
    if (!picked.length) return
    const runId = crypto.randomUUID()
    start(async () => {
      let applied = 0, skipped = 0
      for (let i = 0; i < picked.length; i += FIX_BATCH) {
        const res = await applySaleFix({ runId, changes: picked.slice(i, i + FIX_BATCH).map((c) => ({ id: c.id, before: c.before, after: c.after })) })
        if (!res.ok) {
          toast.error(applied ? `${res.error} ${plural(applied, "sale")} changed before that; Undo puts them back.` : res.error)
          break
        }
        applied += res.data.applied
        skipped += res.data.changed + res.data.gone
      }
      if (applied) toast.success(`${plural(applied, "sale")} updated${skipped ? `. ${plural(skipped, "sale")} changed since the preview and ${skipped === 1 ? "was" : "were"} left alone` : ""}.`)
      else if (skipped) toast.error("Those sales changed since the preview. Preview again.")
      setPreview(null)
      const r = await lastSaleFix()
      if (r.ok) setLast(r.data)
    })
  }

  function undo() {
    if (!last) return
    start(async () => {
      let restored = 0, skipped = 0
      for (let guard = 0; guard < 20; guard++) {
        const res = await undoSaleFix({ runId: last.runId })
        if (!res.ok) return void toast.error(res.error)
        restored += res.data.restored
        skipped += res.data.skipped
        if (!res.data.left) break
      }
      toast.success(`${plural(restored, "sale")} put back${skipped ? `; ${plural(skipped, "sale")} had changed since and ${skipped === 1 ? "was" : "were"} left as ${skipped === 1 ? "it is" : "they are"}` : ""}.`)
      setPreview(null)
      const r = await lastSaleFix()
      if (r.ok) setLast(r.data)
    })
  }

  const toggle = (id: string) => setTicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })

  return (
    <div className="flex flex-col gap-4">
      {last && (
        <section className="flex items-center gap-3 rounded-3xl border bg-card p-4 text-sm shadow-sm">
          <p className="flex-1">Last change: <b>{plural(last.count, "sale")}</b> on {shortDate(last.at)}.</p>
          <button type="button" onClick={undo} disabled={pending} className="flex h-10 items-center gap-1.5 rounded-xl border px-3 font-semibold disabled:opacity-60">
            <Undo2 className="size-4" /> Undo
          </button>
        </section>
      )}

      <section className="flex flex-col gap-3 rounded-3xl border bg-card p-5 shadow-sm">
        <p className="font-semibold">1. Find sales</p>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <FieldLabel htmlFor="fix-site">Sold on</FieldLabel>
            <NativeSelect id="fix-site" value={site} onChange={(e) => { setSite(e.target.value as FixSite | "any"); setPreview(null) }}>
              <option value="any">Any site</option>
              {FIX_SITES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </NativeSelect>
          </div>
          <div>
            <FieldLabel htmlFor="fix-problem">Show</FieldLabel>
            <NativeSelect id="fix-problem" value={problem} onChange={(e) => { setProblem(e.target.value as FixProblem); setPreview(null) }}>
              {FIX_PROBLEMS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </NativeSelect>
          </div>
          <div>
            <FieldLabel htmlFor="fix-from">From</FieldLabel>
            <TextInput id="fix-from" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPreview(null) }} />
          </div>
          <div>
            <FieldLabel htmlFor="fix-to">To</FieldLabel>
            <TextInput id="fix-to" type="date" value={to} onChange={(e) => { setTo(e.target.value); setPreview(null) }} />
          </div>
        </div>
      </section>

      <section className="flex flex-col gap-3 rounded-3xl border bg-card p-5 shadow-sm">
        <p className="font-semibold">2. What to change</p>
        <Segmented
          value={mode}
          onChange={(m) => { setMode(m); setPreview(null) }}
          options={[
            { value: "label", label: "Label cost" },
            { value: "fee", label: "Fee" },
            ...(ebayConnected ? [{ value: "ebay" as const, label: "eBay's fee" }] : []),
          ]}
        />
        {mode === "label" && (
          <>
            <div>
              <FieldLabel htmlFor="fix-label">Label cost for each sale</FieldLabel>
              <MoneyInput id="fix-label" value={label} onChange={(v) => { setLabel(v); setPreview(null) }} />
            </div>
            <div className="flex flex-col gap-2 rounded-2xl bg-muted/60 p-3 text-sm">
              <p className="font-semibold">Don&apos;t know it? Estimate from weight</p>
              <WeightInput lb={lb} oz={oz} onLb={setLb} onOz={setOz} />
              <NativeSelect aria-label="Box" value={box} onChange={(e) => setBox(e.target.value as BoxPresetId)}>
                {BOX_PRESETS.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
              </NativeSelect>
              <button
                type="button" disabled={estimate == null}
                onClick={() => { setLabel((estimate! / 100).toFixed(2)); setPreview(null) }}
                className="h-11 rounded-xl border bg-card font-semibold disabled:opacity-50"
              >
                {estimate == null ? "Enter a weight" : `Use ${formatCents(estimate)}`}
              </button>
              <p className="text-xs text-muted-foreground">USPS commercial price for a typical distance, the cheapest service. Real labels vary by distance.</p>
            </div>
          </>
        )}
        {mode === "fee" && (
          <>
            <div>
              <FieldLabel htmlFor="fix-preset">Fee</FieldLabel>
              <NativeSelect id="fix-preset" value={preset} onChange={(e) => { setPreset(e.target.value as Platform); setPreview(null) }}>
                {presets.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </NativeSelect>
              <p className="mt-1 text-xs text-muted-foreground">Worked out for each sale with the site&apos;s tiers. eBay sales FlipLedger brought in from eBay keep eBay&apos;s exact fee.</p>
            </div>
            {preset === "custom" && (
              <div className="grid grid-cols-2 gap-2">
                <label className="flex h-12 items-center gap-2 rounded-2xl border bg-muted/60 px-4">
                  <input inputMode="decimal" placeholder="0" value={customPct} onChange={(e) => { setCustomPct(e.target.value.replace(/[^0-9.,]/g, "")); setPreview(null) }} className="w-full min-w-0 bg-transparent font-mono font-semibold outline-none" aria-label="Fee percent" />
                  <span className="text-sm text-muted-foreground">%</span>
                </label>
                <MoneyInput value={customFixed} onChange={(v) => { setCustomFixed(v); setPreview(null) }} />
              </div>
            )}
          </>
        )}
        {mode === "ebay" && (
          <p className="text-sm text-muted-foreground">
            Reads each eBay sale&apos;s exact fee from your connected eBay account. Works for sales FlipLedger brought in from eBay; sales you logged by hand have no eBay order to read.
          </p>
        )}
        <button type="button" onClick={() => find()} disabled={pending} className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-ink font-bold text-white disabled:opacity-60">
          {pending && <Loader2 className="size-4 animate-spin" />} Preview changes
        </button>
      </section>

      {preview && <Preview preview={preview} ticked={ticked} toggle={toggle} picked={picked} apply={apply} pending={pending} mode={mode} nothingPicked={mode === "label" && !label.trim()} />}
    </div>
  )
}

function Preview({
  preview, ticked, toggle, picked, apply, pending, mode, nothingPicked,
}: { preview: FixPreview; ticked: Set<string>; toggle: (id: string) => void; picked: PlannedFix[]; apply: () => void; pending: boolean; mode: Mode; nothingPicked: boolean }) {
  const effect = profitEffect(picked)
  if (!preview.changes.length) {
    return (
      <section className="rounded-3xl border bg-card p-5 text-sm shadow-sm">
        {!preview.found
          ? "No sales match. Try another site, filter or dates."
          : nothingPicked
            ? `Found ${plural(preview.found, "sale")}. Enter a label cost above (or pick a fee) and preview again to see each one.`
            : `Found ${plural(preview.found, "sale")}; this change wouldn't alter any of them.`}
      </section>
    )
  }
  return (
    <section className="flex flex-col gap-3 rounded-3xl border bg-card p-5 shadow-sm">
      <p className="font-semibold">3. Check and confirm</p>
      <p className="text-sm">
        Found {plural(preview.found, "sale")}. <b>{picked.length}</b> ticked
        {preview.total > preview.changes.length && ` (showing the newest ${preview.changes.length} of ${preview.total}; run it again for the rest)`}.
        {" "}Profit changes by <span className={`font-mono font-semibold ${effect < 0 ? "text-loss" : "text-profit"}`}>{formatSignedCents(effect)}</span>.
      </p>
      <ul className="flex max-h-[28rem] flex-col divide-y overflow-y-auto rounded-2xl border">
        {preview.changes.map((c) => {
          const feeMoved = c.feeAfter !== c.feeBefore || c.after.fee_pct !== c.before.fee_pct || c.after.fee_fixed_cents !== c.before.fee_fixed_cents
          const labelMoved = c.after.label_cost_cents !== c.before.label_cost_cents
          return (
            <li key={c.id}>
              <label className={`flex gap-3 p-3 text-sm ${c.kept ? "opacity-60" : "cursor-pointer"}`}>
                <input type="checkbox" className="mt-1 size-4 shrink-0 accent-profit" disabled={!!c.kept} checked={!c.kept && ticked.has(c.id)} onChange={() => toggle(c.id)} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{c.title || "Untitled"}</span>
                  <span className="block text-xs text-muted-foreground">{shortDate(c.soldAt)} · {SITE_LABEL[c.site] ?? c.site}</span>
                  {c.kept ? (
                    <span className="block text-xs">{c.kept === "ebay_exact" ? "Keeps eBay's exact fee" : "No eBay order to read (logged by hand or imported)"}</span>
                  ) : (
                    <span className="mt-0.5 block font-mono text-xs">
                      {feeMoved && <>Fee {formatCents(c.feeBefore)} → <b>{formatCents(c.feeAfter)}</b>{mode !== "label" && c.after.fee_pct ? ` (${feeLabel({ pct: c.after.fee_pct, fixedCents: c.after.fee_fixed_cents })})` : ""}</>}
                      {feeMoved && labelMoved && " · "}
                      {labelMoved && <>Label {formatCents(c.before.label_cost_cents)} → <b>{formatCents(c.after.label_cost_cents)}</b></>}
                    </span>
                  )}
                </span>
              </label>
            </li>
          )
        })}
      </ul>
      <button type="button" onClick={apply} disabled={pending || !picked.length} className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-profit font-bold text-white disabled:opacity-50">
        {pending && <Loader2 className="size-4 animate-spin" />} Update {plural(picked.length, "sale")}
      </button>
      <p className="text-xs text-muted-foreground">You can undo this from the top of this page for 30 days.</p>
    </section>
  )
}
