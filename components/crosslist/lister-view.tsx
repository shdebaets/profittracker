"use client"

// The desktop one-page lister (/inventory/[id]/list, Unc's Loom, row 232): a sidebar of marketplaces
// with their status, the shared details on top and the picked site's section below. eBay lists from
// here through its API; Mercari, Poshmark and Facebook are filled by the extension, in a background
// tab where the site allows it, with live status. Depop and Vinted stay copy kit. Phones keep the sheet.
import { ArrowLeft, Eye, Loader2, Square, Unplug, Wand2 } from "lucide-react"
import Link from "next/link"
import { useEffect, useState, useSyncExternalStore, useTransition } from "react"
import { toast } from "sonner"
import { delistEverywhere, getEbayStatus, type EbayStatus } from "@/app/(app)/actions/crosslist"
import { AssistedBody, missingFor } from "@/components/crosslist/assisted-section"
import { EbayBody } from "@/components/crosslist/ebay-section"
import { ExtensionHelp } from "@/components/crosslist/extension-help"
import { Chip, statusChip } from "@/components/crosslist/listing-status"
import { UniversalForm, useListingDraft } from "@/components/crosslist/universal-form"
import { useListQueue } from "@/components/crosslist/use-list-queue"
import { isOnSite } from "@/lib/crosslist/phone-steps"
import { jobLabel, running, SITE_GAP_MS, type ListJob } from "@/lib/crosslist/list-jobs"
import { autoPublishEnabled, extensionCanBackground, useExtension } from "@/lib/extension"
import { isPhone } from "@/lib/extension-status"
import { MARKETPLACES, type Marketplace, type MarketplaceId } from "@/lib/marketplaces/registry"
import { centsToInput } from "@/lib/money"
import type { Item } from "@/lib/types"
import { cn } from "@/lib/utils"

const noSubscribe = () => () => {}

function JobChip({ job, m }: { job: ListJob; m: Marketplace }) {
  const tone = job.phase === "live" ? "live" : job.phase === "needs_you" || job.phase === "failed" ? "warn" : "ready"
  return (
    <Chip tone={tone}>
      {running(job.phase) && <Loader2 className="mr-1 inline size-3 animate-spin align-[-2px]" />}
      {jobLabel(job, m.short)}
    </Chip>
  )
}

export function ListerView({ item }: { item: Item }) {
  const phone = useSyncExternalStore(noSubscribe, isPhone, () => false)
  const autoPublish = useSyncExternalStore(noSubscribe, autoPublishEnabled, () => false)
  // Reads the page's extension marker, so never during the server render; re-read on every render (ext changes re-render).
  const canBackground = useSyncExternalStore(noSubscribe, extensionCanBackground, () => false)
  const form = useListingDraft(item)
  const { draft, saveDraft, ai } = form
  const ext = useExtension()
  const [ebay, setEbay] = useState<EbayStatus | null>(null)
  useEffect(() => {
    getEbayStatus().then(setEbay, () => setEbay(null))
  }, [])

  // Each site's own price box (row 335), kept here so it survives switching sites.
  const [own, setOwn] = useState<Partial<Record<MarketplaceId, string>>>(() =>
    Object.fromEntries(MARKETPLACES.map((m) => [m.id, centsToInput(item.site_prices?.[m.id] ?? null)])),
  )
  const draftFor = (id: MarketplaceId) => ({ ...draft, price: own[id]?.trim() ? own[id]! : draft.price })
  const queue = useListQueue({ item, draftFor, saveDraft, hints: ai })

  const listingFor = (id: MarketplaceId) => item.listings.find((l) => l.marketplace === id)
  const inventory = item.status === "inventory"
  const missing = (m: Marketplace) => {
    if (!inventory) return undefined
    // eBay's readiness counts only once eBay itself is set up (same as the sheet).
    if (m.mode === "api" && !(ebay?.connected && !ebay.gaps.length)) return undefined
    return missingFor(m.id, item, draftFor(m.id), ai)
  }
  // Sites the extension can fill now: not on the site yet, nothing missing, not already going.
  const canQueue = (m: Marketplace) =>
    inventory && !!m.extension && ext.supports(m.id) && !isOnSite(item.listings, m.id) && missing(m)?.length === 0 &&
    !(queue.jobFor(m.id) && ["queued", "opening", "filling", "countdown", "publishing"].includes(queue.jobFor(m.id)!.phase))

  const [selected, setSelected] = useState<MarketplaceId>(() => MARKETPLACES.find((m) => !isOnSite(item.listings, m.id))?.id ?? "ebay")
  const [picked, setPicked] = useState<Set<MarketplaceId>>(new Set())
  const toList = MARKETPLACES.filter((m) => picked.has(m.id) && canQueue(m)).map((m) => m.id)
  const onSites = MARKETPLACES.filter((m) => isOnSite(item.listings, m.id)).length
  const [pending, startTransition] = useTransition()

  if (phone)
    return (
      <div className="flex flex-col gap-3 rounded-3xl border bg-card p-5 text-sm">
        <p className="font-semibold">The one-page lister is for computers.</p>
        <p className="text-muted-foreground">On a phone, open the item and tap Cross-list: it walks you through each site.</p>
        <Link href="/inventory" className="flex h-11 items-center justify-center rounded-2xl bg-ink font-bold text-white">Back to inventory</Link>
      </div>
    )

  const m = MARKETPLACES.find((x) => x.id === selected)!
  const job = queue.jobFor(m.id)
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-3">
        <Link href="/inventory" className="flex items-center gap-1.5 text-sm font-semibold text-muted-foreground">
          <ArrowLeft className="size-4" /> Inventory
        </Link>
        <h1 className="min-w-0 flex-1 truncate text-2xl font-bold tracking-tight">{item.title || `Item #${item.seq}`}</h1>
        <span className="text-sm text-muted-foreground">#{item.seq} · on {onSites} of {MARKETPLACES.length} sites</span>
      </div>

      <div className="grid grid-cols-[280px_minmax(0,1fr)] items-start gap-5">
        <aside className="sticky top-4 flex flex-col gap-3">
          <p className="text-xs font-bold tracking-wider text-muted-foreground uppercase">Marketplaces</p>
          <nav className="flex flex-col gap-1.5" aria-label="Marketplaces">
            {MARKETPLACES.map((x) => {
              const j = queue.jobFor(x.id)
              const listing = listingFor(x.id)
              const showJob = j && !(j.phase === "live" && listing)
              return (
                <div
                  key={x.id}
                  className={cn("flex items-center gap-2 rounded-2xl border bg-card px-3 py-2.5", selected === x.id && "border-brand ring-2 ring-brand/20")}
                >
                  {x.extension && inventory ? (
                    <input
                      type="checkbox" aria-label={`List on ${x.label}`} disabled={!canQueue(x)}
                      checked={picked.has(x.id) && canQueue(x)}
                      onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(x.id); else n.delete(x.id); return n })}
                      className="size-4 shrink-0 accent-brand disabled:opacity-30"
                    />
                  ) : (
                    <span className="size-4 shrink-0" />
                  )}
                  <button type="button" onClick={() => setSelected(x.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                    <span className={cn("grid h-7 min-w-14 place-items-center rounded-lg px-2 text-xs font-bold", x.badge)}>{x.short}</span>
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold">{x.mode === "api" ? x.label : x.short}</span>
                    {showJob ? <JobChip job={j} m={x} /> : statusChip(listing, missing(x))}
                  </button>
                </div>
              )
            })}
          </nav>
          {inventory && (
            <>
              <button
                type="button" disabled={!toList.length}
                onClick={() => { void queue.list(toList); setPicked(new Set()) }}
                className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-ink font-bold text-white disabled:opacity-40"
              >
                <Wand2 className="size-4" /> List on {toList.length || "the"} selected
              </button>
              <p className="text-xs text-muted-foreground">
                Tick the sites that say Ready to list. FlipLedger fills them one at a time, {SITE_GAP_MS / 1000} seconds apart
                {canBackground ? ", each in a tab behind this one" : ""}. eBay lists from its own section with List on eBay. Depop and Vinted: copy and post them yourself.
              </p>
              <p className={cn("rounded-xl px-3 py-2 text-xs", autoPublish ? "bg-brand-soft text-brand" : "bg-muted text-muted-foreground")}>
                {autoPublish
                  ? "Publish automatically is on for this computer: each site posts by itself after a 5-second countdown, unless something is left to fill. You can stop it here. These sites ban automation, so this could put your accounts at risk."
                  : "Publish automatically is off on this computer, so each site waits filled in for you to check it and click Publish (Show the tab)."}{" "}
                <Link href="/settings#marketplaces" className="font-semibold underline">Settings</Link>
              </p>
              {MARKETPLACES.some((x) => x.extension) && <ExtensionHelp ext={ext} />}
            </>
          )}
          {item.listings.some((l) => l.status === "active") && (
            <button
              disabled={pending}
              onClick={() => {
                if (!confirm("Take this item down everywhere? eBay ends automatically; the others go on your to-do list.")) return
                startTransition(async () => {
                  const res = await delistEverywhere(item.id)
                  if (res.ok) toast.success("Delisting everywhere")
                  else toast.error(res.error)
                })
              }}
              className="flex h-11 items-center justify-center gap-2 rounded-2xl border bg-card text-sm font-semibold text-destructive"
            >
              <Unplug className="size-4" /> Delist everywhere
            </button>
          )}
        </aside>

        <main className="flex min-w-0 flex-col gap-4">
          <UniversalForm form={form} wide />
          <section className="flex flex-col gap-3 rounded-3xl border bg-card p-4" aria-label={m.label}>
            <div className="flex items-center gap-3">
              <span className={cn("grid h-8 min-w-16 place-items-center rounded-lg px-2 text-sm font-bold", m.badge)}>{m.short}</span>
              <h2 className="min-w-0 flex-1 truncate text-lg font-bold">{m.label}</h2>
              {statusChip(listingFor(m.id), missing(m))}
            </div>
            {job && <JobPanel job={job} m={m} onStop={queue.stop} onShow={queue.show} onUnqueue={() => queue.unqueue(m.id)} />}
            {m.mode === "api" ? (
              <EbayBody item={item} listing={listingFor(m.id)} status={ebay} draft={draft} saveDraft={saveDraft} hints={ai} />
            ) : (
              <AssistedBody
                key={m.id}
                item={item} m={m} listing={listingFor(m.id)} draft={draft} saveDraft={saveDraft} hints={ai}
                own={own[m.id] ?? ""} setOwn={(v) => setOwn((o) => ({ ...o, [m.id]: v }))}
                missing={missing(m)}
                onAutofill={m.extension && ext.supports(m.id) ? () => void queue.list([m.id]) : undefined}
              />
            )}
          </section>
        </main>
      </div>
    </div>
  )
}

/** One site's job: where it's at, and Stop / Show the tab. */
function JobPanel({ job, m, onStop, onShow, onUnqueue }: { job: ListJob; m: Marketplace; onStop: (id: string) => void; onShow: (id: string) => void; onUnqueue: () => void }) {
  const btn = "flex h-10 items-center justify-center gap-1.5 rounded-xl border bg-card px-3 text-sm font-semibold"
  return (
    <div className={cn("flex flex-col gap-2 rounded-2xl border p-3 text-sm", job.phase === "failed" || job.phase === "needs_you" ? "border-loss/40 bg-loss/5" : "border-brand/40 bg-brand-soft")}>
      <p className="flex items-center gap-2 font-semibold">
        {running(job.phase) && <Loader2 className="size-4 animate-spin" />}
        {jobLabel(job, m.label)}
        {job.background && running(job.phase) && <span className="font-normal text-muted-foreground">in a tab behind this one</span>}
      </p>
      {job.note && <p className="text-muted-foreground">{job.note}</p>}
      {job.phase === "live" && <p className="text-muted-foreground">Saved in FlipLedger with its link.</p>}
      <div className="flex flex-wrap gap-2">
        {job.phase === "queued" && <button type="button" onClick={onUnqueue} className={btn}>Don&apos;t list here</button>}
        {job.jobId && (job.phase === "countdown" || job.phase === "filling" || job.phase === "publishing") && (
          <button type="button" onClick={() => onStop(job.jobId!)} className={btn}><Square className="size-3.5" /> Stop</button>
        )}
        {job.jobId && job.phase !== "live" && job.phase !== "failed" && job.phase !== "queued" && (
          <button type="button" onClick={() => onShow(job.jobId!)} className={btn}><Eye className="size-4" /> Show the tab</button>
        )}
      </div>
    </div>
  )
}
