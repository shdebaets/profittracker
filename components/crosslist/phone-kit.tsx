"use client"

import { Check, Copy, ExternalLink, Images, Loader2, Wand2 } from "lucide-react"
import { useState, useTransition } from "react"
import { toast } from "sonner"
import { markAssistedListed } from "@/app/(app)/actions/crosslist"
import { useAppLister } from "@/components/crosslist/app-lister-provider"
import { copy, listingText, photoHint, useListingPhotos, type Draft } from "@/components/crosslist/listing-copy"
import { readSheetStore, writeSheetStore } from "@/components/entry/sheet-storage"
import { TextInput } from "@/components/fields"
import { listInApp } from "@/lib/app-lister"
import { isAppListerSite } from "@/lib/crosslist/app-lister-sites"
import type { ExtListing } from "@/lib/extension"
import type { AiHints } from "@/lib/ai/hints"
import { GENERIC_ERROR } from "@/lib/errors"
import { ITEM_CONDITIONS, type Marketplace } from "@/lib/marketplaces/registry"
import { formatCents, toCents } from "@/lib/money"
import type { Item } from "@/lib/types"
import { cn } from "@/lib/utils"

type Step = "photos" | "title" | "description" | "price"
type Kept = { itemId: string; done: Partial<Record<string, Step[]>> }

/** Ticks outlive a reload: switching to the marketplace's app can make the phone drop this page. */
const readDone = (itemId: string, site: string): Step[] => {
  const kept = readSheetStore<Kept>("crosslist-steps")
  return (kept?.itemId === itemId && kept.done[site]) || []
}

/**
 * Posting to a site by hand from a phone (tracker row 292): save the photos, copy each field, open
 * the site, mark it listed. The extension can't run on phones, but in the phone app testers get its
 * auto-fill in a window inside FlipLedger (lib/app-lister.ts) above these steps.
 */
export function PhoneKit({
  item, m, draft, saveDraft, hints, fillWith, onListed,
}: {
  item: Item
  m: Marketplace
  draft: Draft
  saveDraft: () => Promise<boolean>
  hints: AiHints | null
  /** What the in-app window fills the site's form with. */
  fillWith: () => ExtListing
  onListed: () => void
}) {
  const photos = item.photo_urls.slice(0, m.photoLimit)
  const { files, save } = useListingPhotos(photos, draft.title)
  const [done, setDone] = useState(() => readDone(item.id, m.id))
  const [url, setUrl] = useState("")
  const [pending, start] = useTransition()

  function tick(step: Step) {
    if (done.includes(step)) return
    const next = [...done, step]
    setDone(next)
    const kept = readSheetStore<Kept>("crosslist-steps")
    writeSheetStore("crosslist-steps", { itemId: item.id, done: { ...(kept?.itemId === item.id ? kept.done : {}), [m.id]: next } })
  }

  function listed() {
    start(async () => {
      try {
        if (!(await saveDraft())) return
        const res = await markAssistedListed(item.id, { marketplace: m.id, url, priceCents: draft.price ? toCents(draft.price) : null })
        if (!res.ok) return void toast.error(res.error)
        toast.success(`Tracking it on ${m.short}`)
        onListed()
      } catch {
        toast.error(GENERIC_ERROR)
      }
    })
  }

  const appLister = useAppLister()
  const site = appLister && isAppListerSite(m.id) ? m.id : null
  function fillInApp() {
    if (!site) return
    if (!draft.title.trim()) return void toast.error("Add a title first")
    start(async () => {
      try {
        if (!(await saveDraft())) return
        const res = await listInApp(site, fillWith())
        if (!res.ok) {
          if (res.error) toast.error(res.error)
          else if (res.filled) toast.message(`If you published it on ${m.short}, add its link in step 4.`, { duration: 10_000 })
          return
        }
        const saved = await markAssistedListed(item.id, { marketplace: m.id, url: res.url, priceCents: draft.price ? toCents(draft.price) : null })
        if (!saved.ok) return void toast.error(saved.error)
        toast.success(`Listed on ${m.short}`)
        onListed()
      } catch {
        toast.error(GENERIC_ERROR)
      }
    })
  }

  const price = toCents(draft.price)
  const fields: { step: Step; label: string; show: string; text: string }[] = [
    { step: "title", label: "Title", show: draft.title, text: draft.title },
    { step: "description", label: "Description", show: listingText(draft).replace(/\s+/g, " "), text: listingText(draft) },
    { step: "price", label: "Price", show: price ? formatCents(price) : "", text: price ? (price / 100).toFixed(2) : "" },
  ]
  const category = m.id === "mercari" ? hints?.mercariCategory : m.id === "poshmark" ? hints?.poshmarkCategory : undefined
  const choose = [
    category?.length && ["Category", category.join(" › ")],
    draft.condition && ["Condition", ITEM_CONDITIONS.find((c) => c.value === draft.condition)?.label],
    draft.brand && ["Brand", draft.brand],
    draft.size && ["Size", draft.size],
  ].filter(Boolean) as [string, string][]

  return (
    <>
    {site && (
      <div className="flex flex-col gap-2">
        <button type="button" disabled={pending} onClick={fillInApp} className="flex h-12 items-center justify-center gap-2 rounded-xl bg-ink font-bold text-white disabled:opacity-60">
          {pending ? <Loader2 className="size-4 animate-spin" /> : <Wand2 className="size-4" />} Fill it in on {m.short}
        </button>
        <p className="text-xs text-muted-foreground">
          Opens {m.label} here and fills in your photos and details. You check it and publish it. The first time, sign in with your {m.label} email
          and password; Google, Apple and Facebook sign-in may not work in this window.
        </p>
        <p className="pt-2 text-xs font-bold tracking-wider text-muted-foreground uppercase">Or do it by hand</p>
      </div>
    )}
    <ol className="flex flex-col gap-4">
      <StepRow n={1} title="Save the photos" done={done.includes("photos")}>
        <button
          type="button" disabled={!files?.length} onClick={async () => void ((await save()) && tick("photos"))}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border bg-card font-semibold disabled:opacity-50"
        >
          {files === null && photos.length ? <Loader2 className="size-4 animate-spin" /> : <Images className="size-4" />}
          {!photos.length ? "No photos yet" : files?.length === 0 ? "Couldn't load the photos" : `Save ${photos.length} photo${photos.length === 1 ? "" : "s"}`}
        </button>
        <p className="text-xs text-muted-foreground">
          {photos.length ? photoHint() : "Add photos with Edit on the item first."}
          {item.photo_urls.length > m.photoLimit && ` ${m.short} takes ${m.photoLimit}, so you get the first ${m.photoLimit}.`}
        </p>
      </StepRow>

      <StepRow n={2} title={`Copy each one into ${m.short}`} done={fields.every((f) => done.includes(f.step))}>
        <div className="divide-y rounded-xl border bg-card">
          {fields.map((f) => {
            const copied = done.includes(f.step)
            return (
              <button
                key={f.step} type="button" onClick={async () => void ((await copy(f.text, f.label.toLowerCase())) && tick(f.step))}
                className="flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-xs text-muted-foreground">{f.label}</span>
                  <span className={cn("block truncate text-sm font-semibold", !f.show && "text-muted-foreground")}>{f.show || "Not filled in yet"}</span>
                </span>
                <span className={cn("flex shrink-0 items-center gap-1 text-sm font-semibold", copied ? "text-profit" : "text-muted-foreground")}>
                  {copied ? <><Check className="size-4" /> Copied</> : <><Copy className="size-4" /> Copy</>}
                </span>
              </button>
            )
          })}
        </div>
        {choose.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Then choose there: {choose.map(([k, v], i) => <span key={k}>{i > 0 && ", "}{k.toLowerCase()} <b className="text-foreground">{v}</b></span>)}
          </p>
        )}
      </StepRow>

      <StepRow n={3} title={`Post it on ${m.short}`}>
        <a href={m.sellUrl} target="_blank" rel="noopener noreferrer" className="flex h-12 items-center justify-center gap-2 rounded-xl bg-ink font-bold text-white">
          Open {m.short} <ExternalLink className="size-4" />
        </a>
        <p className="text-xs text-muted-foreground">
          If {m.short} wants you in its app, start a new listing there. Switch back here any time to copy the next field.
        </p>
      </StepRow>

      <StepRow n={4} title="Tell FlipLedger it's up">
        <TextInput
          type="url" inputMode="url" autoCapitalize="none" autoCorrect="off" className="h-12"
          placeholder="Listing link (optional)" aria-label={`${m.short} listing link`}
          value={url} onChange={(e) => setUrl(e.target.value)}
        />
        <button type="button" disabled={pending} onClick={listed} className="flex h-12 items-center justify-center gap-2 rounded-xl bg-profit font-bold text-white disabled:opacity-60">
          {pending && <Loader2 className="size-4 animate-spin" />} I listed it on {m.short}
        </button>
        <p className="text-xs text-muted-foreground">
          {m.id === "poshmark" && "With the link, FlipLedger checks for the Posh sale by itself. "}
          {m.id === "mercari" && "With the link, the extension on a computer can check for the Mercari sale. "}
          When it sells on another site, you get a reminder to take this one down.
        </p>
      </StepRow>
    </ol>
    </>
  )
}

function StepRow({ n, title, done, children }: { n: number; title: string; done?: boolean; children: React.ReactNode }) {
  return (
    <li className="flex flex-col gap-2">
      <p className="flex items-center gap-2 text-sm font-bold">
        <span className={cn("grid size-6 shrink-0 place-items-center rounded-full text-xs", done ? "bg-profit text-white" : "bg-muted text-foreground")}>
          {done ? <Check className="size-3.5" aria-label="Done" /> : n}
        </span>
        {title}
      </p>
      {children}
    </li>
  )
}
