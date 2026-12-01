"use client"

import { Loader2, ShoppingBag } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { findPoshmarkSales, previewSales, recordSales, type SalesPreview } from "@/app/(app)/actions/import"
import { Segmented, TextInput } from "@/components/fields"
import { extensionCanImportSales, importSalesWithExtension, useExtension } from "@/lib/extension"
import { EXTENSION_STORE_URL } from "@/lib/marketplaces/registry"
import type { MarketplaceSale } from "@/lib/sales/untracked"
import { GENERIC_ERROR } from "@/lib/errors"

// Server actions accept about 1MB, so sales go up in batches.
const BATCH = 50
const batches = (list: MarketplaceSale[]) => Array.from({ length: Math.ceil(list.length / BATCH) }, (_, i) => list.slice(i * BATCH, (i + 1) * BATCH))

type Site = "mercari" | "poshmark"
const NAMES: Record<Site, string> = { mercari: "Mercari", poshmark: "Poshmark" }

/**
 * Record Mercari and Poshmark sales of items FlipLedger didn't track (listed straight on the site,
 * or sold before the seller imported their closet). They come in as sold items marked "Add cost".
 * eBay does this by itself on every sync ("Bring in past eBay sales" for older ones).
 */
export function ImportSales() {
  const ext = useExtension()
  const [busy, setBusy] = useState<string | null>(null)
  const [preview, setPreview] = useState<(SalesPreview & { site: Site }) | null>(null)
  const [closet, setCloset] = useState("")
  const [range, setRange] = useState<"90d" | "all">("90d")

  async function findMercari() {
    setBusy("Reading your Mercari sales. Leave the Mercari tab open until it closes by itself…")
    const found = await importSalesWithExtension("mercari")
    if (!found.ok) return setBusy(null) // The extension bridge already showed the error.
    if (!found.sales.length) {
      setBusy(null)
      return void toast.error("No Mercari sales found. Make sure you're logged in to Mercari in this Chrome window.")
    }
    const total: SalesPreview & { site: Site } = { site: "mercari", sales: found.sales, create: 0, skip: 0, likelyLogged: 0 }
    for (const part of batches(found.sales)) {
      const res = await previewSales(part)
      if (!res.ok) {
        setBusy(null)
        return void toast.error(res.error)
      }
      total.create += res.data.create
      total.skip += res.data.skip
      total.likelyLogged = (total.likelyLogged ?? 0) + (res.data.likelyLogged ?? 0)
    }
    setBusy(null)
    setPreview(total)
  }

  async function findPoshmark() {
    setBusy("Reading your Poshmark sold listings…")
    const res = await findPoshmarkSales(closet, range)
    setBusy(null)
    if (res.ok) setPreview({ ...res.data, site: "poshmark" })
    else toast.error(res.error)
  }

  async function record() {
    if (!preview) return
    // Oldest first, so sales a few days apart at the same price land in the same batch.
    const sorted = [...preview.sales].sort((a, b) => (a.soldAt ?? "").localeCompare(b.soldAt ?? ""))
    const parts = batches(sorted)
    let created = 0
    for (const [i, part] of parts.entries()) {
      setBusy(`Recording… ${Math.min((i + 1) * BATCH, sorted.length)} of ${sorted.length}`)
      const res = await recordSales(part)
      if (!res.ok) {
        setBusy(null)
        return void toast.error(`${res.error ?? GENERIC_ERROR} ${created ? `(${created} recorded before that)` : ""}`.trim())
      }
      created += res.data.created
    }
    const name = NAMES[preview.site]
    setBusy(null)
    setPreview(null)
    toast.success(`Recorded ${created} ${name} sale${created === 1 ? "" : "s"}.${created ? " Add what you paid under Inventory › Needs Cost." : ""}`)
  }

  const can = ext.supports("mercari") && extensionCanImportSales()
  const btn = "flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-bold disabled:opacity-60"

  return (
    <div className="flex flex-col gap-3 rounded-2xl border p-4">
      <div>
        <p className="flex items-center gap-1.5 text-sm font-semibold"><ShoppingBag className="size-4" /> Bring in sales FlipLedger missed</p>
        <p className="text-xs text-muted-foreground">
          Sync only picks up Poshmark and Mercari sales of listings already in FlipLedger. Sales from before you imported your closet, or of items you listed straight on the site, come in here marked Add cost, so you can enter what you paid.
        </p>
      </div>

      {preview ? (
        <div className="flex flex-col gap-3 rounded-xl bg-muted/60 p-3">
          <p className="text-sm">
            Found <b>{preview.sales.length}</b> sold {NAMES[preview.site]} item{preview.sales.length === 1 ? "" : "s"}
            {preview.site === "poshmark" && (range === "90d" ? " from the last 90 days" : "")}:
          </p>
          <ul className="list-disc pl-5 text-sm">
            <li>{preview.create} new sale{preview.create === 1 ? "" : "s"} to record</li>
            {preview.skip > 0 && <li>{preview.skip} already in FlipLedger (skipped)</li>}
            {!!preview.likelyLogged && <li>{preview.likelyLogged} look like sales you already logged by hand (same price within 3 days), so they&apos;re left out</li>}
            {!!preview.older && <li>{preview.older} sold more than 90 days ago (pick Everything to include them)</li>}
          </ul>
          {preview.site === "poshmark" && (
            <p className="text-xs text-muted-foreground">
              Poshmark shows the listing price, not what the buyer paid after an offer. If you took an offer, change the sale price on that item. Poshmark&apos;s fee (20%, or $2.95 under $15) is filled in for you.
            </p>
          )}
          {preview.incomplete && (
            <p className="text-xs text-muted-foreground">FlipLedger couldn&apos;t read every sold listing in one go. Record these, then search again to pick up the rest.</p>
          )}
          <div className="flex gap-2">
            <button disabled={!!busy || preview.create === 0} onClick={record} className={`${btn} flex-1 bg-brand text-ink`}>
              {busy && <Loader2 className="size-4 animate-spin" />} {busy ?? "Record sales"}
            </button>
            <button disabled={!!busy} onClick={() => setPreview(null)} className={`${btn} border bg-card`}>Cancel</button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            <p className="text-xs font-semibold text-muted-foreground">Poshmark (works on your phone too)</p>
            <Segmented
              value={range} onChange={setRange}
              options={[{ value: "90d", label: "Last 90 days" }, { value: "all", label: "Everything" }]}
            />
            <div className="flex gap-2">
              <TextInput
                value={closet} onChange={(e) => setCloset(e.target.value)}
                placeholder="Poshmark username or closet link" className="h-11" autoCapitalize="none" autoCorrect="off"
              />
              <button disabled={!!busy || !closet.trim()} onClick={findPoshmark} className={`${btn} bg-rose-800 text-white`}>
                Find sales
              </button>
            </div>
          </div>
          <button disabled={!!busy || !can} onClick={findMercari} className={`${btn} bg-red-500 text-white`}>
            Find Mercari sales
          </button>
          <p className="text-xs text-muted-foreground">
            {can
              ? "Mercari needs this computer: the extension reads your sold items while you're logged in to Mercari in Chrome. It only reads; it doesn't change anything on Mercari."
              : ext.info
                ? "Mercari needs the newest FlipLedger extension. Update it in chrome://extensions."
                : <>Mercari needs the <a href={EXTENSION_STORE_URL} target="_blank" rel="noreferrer" className="font-semibold underline">FlipLedger Chrome extension</a> on a computer.</>}
          </p>
          {busy && <p className="flex items-center gap-2 text-sm"><Loader2 className="size-4 animate-spin" /> {busy}</p>}
        </>
      )}
    </div>
  )
}
