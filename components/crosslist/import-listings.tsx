"use client"

import { Download, Loader2 } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { findEbayListings, findPoshmarkListings, importListings, previewImport, type ImportPreview } from "@/app/(app)/actions/import"
import { TextInput } from "@/components/fields"
import { formatDate } from "@/lib/dates"
import { formatCents } from "@/lib/money"
import { extensionCanImport, importWithExtension, useExtension } from "@/lib/extension"
import type { ImportCandidate } from "@/lib/import/plan"
import { GENERIC_ERROR } from "@/lib/errors"

// Server actions accept about 1MB, so listings go up in batches.
const BATCH = 50
const batches = (list: ImportCandidate[]) => Array.from({ length: Math.ceil(list.length / BATCH) }, (_, i) => list.slice(i * BATCH, (i + 1) * BATCH))

type Source = "poshmark" | "mercari" | "ebay"
const NAMES: Record<Source, string> = { poshmark: "Poshmark", mercari: "Mercari", ebay: "eBay" }

/**
 * Bring a seller's live eBay, Poshmark and Mercari listings into FlipLedger as inventory.
 * `ebay`: "connected", "reconnect" (eBay refused the link) or null (not connected).
 */
export function ImportListings({ ebay = null }: { ebay?: "connected" | "reconnect" | null }) {
  const ext = useExtension()
  const [closet, setCloset] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const [preview, setPreview] = useState<(ImportPreview & { source: Source }) | null>(null)
  // Listings the seller says are relists (listing number → item), for the ones eBay can't confirm.
  const [relists, setRelists] = useState<Record<string, string>>({})

  async function findPoshmark() {
    setBusy("Reading your closet…")
    const res = await findPoshmarkListings(closet)
    setBusy(null)
    if (res.ok) setPreview({ ...res.data, source: "poshmark" })
    else toast.error(res.error)
  }

  async function findEbay() {
    setBusy("Reading your eBay listings…")
    const res = await findEbayListings()
    setBusy(null)
    if (res.ok) {
      setRelists({})
      setPreview({ ...res.data, source: "ebay" })
    }
    else toast.error(res.error)
  }

  async function findMercari() {
    setBusy("Reading your Mercari listings. Leave the Mercari tab open until it closes by itself…")
    const found = await importWithExtension("mercari")
    if (!found.ok) return setBusy(null) // The extension bridge already showed the error.
    if (!found.candidates.length) {
      setBusy(null)
      return void toast.error("No live Mercari listings found. Make sure you're logged in to Mercari in this Chrome window.")
    }
    const total = { candidates: found.candidates, create: 0, link: 0, skip: 0, relist: 0 }
    for (const part of batches(found.candidates)) {
      const res = await previewImport(part)
      if (!res.ok) {
        setBusy(null)
        return void toast.error(res.error)
      }
      total.create += res.data.create
      total.link += res.data.link
      total.skip += res.data.skip
    }
    setBusy(null)
    setPreview({ ...total, source: "mercari" })
  }

  async function runImport() {
    if (!preview) return
    const parts = batches(preview.candidates.map((c) => (relists[c.externalId] ? { ...c, relistOf: relists[c.externalId] } : c)))
    let created = 0
    let linked = 0
    let relisted = 0
    for (const [i, part] of parts.entries()) {
      setBusy(`Importing… ${Math.min((i + 1) * BATCH, preview.candidates.length)} of ${preview.candidates.length}`)
      const res = await importListings(part)
      if (!res.ok) {
        setBusy(null)
        return void toast.error(`${res.error ?? GENERIC_ERROR} ${created + linked + relisted ? `(${created + linked + relisted} imported before that)` : ""}`.trim())
      }
      created += res.data.created
      linked += res.data.linked
      relisted += res.data.relisted
    }
    setBusy(null)
    setPreview(null)
    toast.success(
      `Imported ${created} new item${created === 1 ? "" : "s"}${linked ? ` and linked ${linked} to items you had` : ""}.` +
        (relisted ? ` ${relisted} relisted: live again on the item${relisted === 1 ? "" : "s"} you already had.` : "") +
        (created ? " Add what you paid under Inventory › Needs Cost." : ""),
    )
  }

  const answered = Object.keys(relists).length
  const newItems = preview ? preview.create - answered : 0
  const relistCount = preview ? preview.relist + answered : 0
  const canMercari = ext.supports("mercari") && extensionCanImport()
  const btn = "flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-bold disabled:opacity-60"

  return (
    <div className="flex flex-col gap-3 rounded-2xl border p-4">
      <div>
        <p className="flex items-center gap-1.5 text-sm font-semibold"><Download className="size-4" /> Import listings you already have</p>
        <p className="text-xs text-muted-foreground">
          Brings your live listings in as inventory, so FlipLedger can track and delist them. A listing whose title matches an item you already have is added to that item. Imported items don&apos;t know what you paid, so they&apos;re marked Needs Cost until you add it.
        </p>
      </div>

      {preview ? (
        <div className="flex flex-col gap-3 rounded-xl bg-muted/60 p-3">
          <p className="text-sm">
            Found <b>{preview.candidates.length}</b> live {NAMES[preview.source]} listing{preview.candidates.length === 1 ? "" : "s"}:
          </p>
          <ul className="list-disc pl-5 text-sm">
            <li>{newItems} new inventory item{newItems === 1 ? "" : "s"}</li>
            {relistCount > 0 && <li>{relistCount} relisted, back on the item{relistCount === 1 ? "" : "s"} you already have</li>}
            {preview.link > 0 && <li>{preview.link} added to items you already have</li>}
            {preview.skip > 0 && <li>{preview.skip} already in FlipLedger (skipped)</li>}
          </ul>
          {!!preview.questions?.length && (
            <fieldset disabled={!!busy} className="flex flex-col gap-2">
              <legend className="text-sm font-semibold">Same item, relisted?</legend>
              <p className="text-xs text-muted-foreground">
                {preview.questions.length === 1 ? "This has" : "These have"} the same title as an item whose eBay listing ended, but eBay doesn&apos;t say if it&apos;s a relist. Tick it if it&apos;s the same item. Leave it unticked if it&apos;s another one, and it comes in as a new item.
              </p>
              <div className="flex max-h-80 flex-col gap-2 overflow-y-auto">
                {preview.questions.map((q) => (
                  <label key={q.externalId} className="flex cursor-pointer items-start gap-3 rounded-xl border bg-card p-3 text-sm">
                    <input
                      type="checkbox" className="mt-0.5 size-5 shrink-0" checked={!!relists[q.externalId]}
                      onChange={(e) => {
                        const next = { ...relists, [q.externalId]: q.itemId }
                        if (!e.target.checked) delete next[q.externalId]
                        setRelists(next)
                      }}
                    />
                    <span className="min-w-0">
                      <span className="block font-medium break-words">{q.title}</span>
                      <span className="block text-xs text-muted-foreground">
                        Live now{q.priceCents != null && ` at ${formatCents(q.priceCents)}`}. Old listing
                        {q.oldPriceCents != null && ` was ${formatCents(q.oldPriceCents)}`}
                        {q.endedAt ? `, ended ${formatDate(q.endedAt)}` : " ended"}.
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {preview.incomplete && (
            <p className="text-xs text-muted-foreground">
              {preview.source === "ebay"
                ? "You have more eBay listings than one read covers (5,000), so some aren't here. Import these, then run it again for the rest."
                : "FlipLedger couldn't read your whole closet, so some listings aren't here. Import these, then add the rest from their item pages or try again later."}
            </p>
          )}
          <div className="flex gap-2">
            <button disabled={!!busy || preview.create + preview.link + preview.relist === 0} onClick={runImport} className={`${btn} flex-1 bg-brand text-ink`}>
              {busy && <Loader2 className="size-4 animate-spin" />} {busy ?? "Import"}
            </button>
            <button disabled={!!busy} onClick={() => setPreview(null)} className={`${btn} border bg-card`}>Cancel</button>
          </div>
        </div>
      ) : (
        <>
          <button disabled={!!busy || ebay !== "connected"} onClick={findEbay} className={`${btn} bg-blue-600 text-white`}>
            Import from eBay
          </button>
          <p className="-mt-1 text-xs text-muted-foreground">
            {ebay === "connected"
              ? "Reads the live listings on the eBay account connected above, including ones you listed straight on eBay. Works on your phone too."
              : ebay === "reconnect"
                ? "Reconnect eBay above first, then import."
                : "Connect your eBay account at the top of Marketplaces first."}
          </p>
          <div className="flex gap-2">
            <TextInput
              value={closet} onChange={(e) => setCloset(e.target.value)}
              placeholder="Poshmark username or closet link" className="h-11" autoCapitalize="none" autoCorrect="off"
            />
            <button disabled={!!busy || !closet.trim()} onClick={findPoshmark} className={`${btn} bg-rose-800 text-white`}>
              Find
            </button>
          </div>
          <button disabled={!!busy || !canMercari} onClick={findMercari} className={`${btn} bg-red-500 text-white`}>
            Import from Mercari
          </button>
          <p className="text-xs text-muted-foreground">
            {canMercari
              ? "Mercari needs this computer: the extension reads your listings while you're logged in to Mercari in Chrome."
              : ext.info
                ? `Mercari import needs a newer FlipLedger extension than this one (${ext.info.version}). Chrome updates it by itself when a new version is out.`
                : "Mercari import needs the FlipLedger Chrome extension on a computer. Connect it at the top of Marketplaces, above."}
          </p>
          <p className="text-xs text-muted-foreground">
            Depop and Vinted listings can&apos;t be imported yet. Add those items under Inventory for now.
          </p>
          {busy && <p className="flex items-center gap-2 text-sm"><Loader2 className="size-4 animate-spin" /> {busy}</p>}
        </>
      )}
    </div>
  )
}
