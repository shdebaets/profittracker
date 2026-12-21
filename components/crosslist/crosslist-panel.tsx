"use client"

import {
  ArrowLeft, Check, ChevronDown, Copy, ExternalLink, Images, Loader2, Search, Sparkles, Unplug, Wand2,
} from "lucide-react"
import Link from "next/link"
import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react"
import { toast } from "sonner"
import { aiDraftListing } from "@/app/(app)/actions/ai"
import { markListingSynced, retryListingSync } from "@/app/(app)/actions/edit"
import {
  delistEverywhere, ebayCategories, ebayCategoryDetails, endListing, forgetListing, getEbayStatus,
  markAssistedListed, promoteEbayListing, publishEbay, saveListingDetails, setListingPrice, setSitePrice, type EbayStatus,
} from "@/app/(app)/actions/crosslist"
import { useFeeRates } from "@/components/fee-rates"
import { calcSale, feeFor } from "@/lib/profit"
import { readSheetStore, writeSheetStore } from "@/components/entry/sheet-storage"
import { DimsInput, FieldLabel, MoneyInput, NativeSelect, TextInput, Toggle, WeightInput } from "@/components/fields"
import type { Aspect, CategorySuggestion, ConditionOption } from "@/lib/marketplaces/ebay/adapter"
import { AD_RATE_MAX, AD_RATE_MIN, defaultConditionId, normalizeAdRate, packedDims, packedWeightOz } from "@/lib/marketplaces/ebay/mapping"
import { ITEM_CONDITIONS, MARKETPLACES, type ItemCondition, type Marketplace, type MarketplaceId } from "@/lib/marketplaces/registry"
import { EbayLink } from "@/components/crosslist/ebay-link"
import { ExtensionHelp } from "@/components/crosslist/extension-help"
import { copy, listingText, packageText, useListingPhotos, type Draft } from "@/components/crosslist/listing-copy"
import { PhoneKit } from "@/components/crosslist/phone-kit"
import { delistWithExtension, editWithExtension, extensionCanEdit, listWithExtension, useExtension } from "@/lib/extension"
import { centsToInput, formatCents, toCents } from "@/lib/money"
import { missingDetails } from "@/lib/crosslist/readiness"
import { aiHintsFrom, ebayCategoryQuery, prefillAspects, readHints, type AiHints } from "@/lib/ai/hints"
import type { Item, Listing } from "@/lib/types"
import { cn } from "@/lib/utils"
import { GENERIC_ERROR } from "@/lib/errors"
import { isPhone } from "@/lib/extension-status"
import { isOnSite, nextSite } from "@/lib/crosslist/phone-steps"
import { isUnconfirmed } from "@/lib/crosslist/unconfirmed"

const draftFrom = (i: Item): Draft => ({
  title: i.title ?? "",
  description: i.description ?? "",
  condition: i.condition ?? "",
  brand: i.brand ?? "",
  size: i.size ?? "",
  price: centsToInput(i.list_price_cents),
})

const noSubscribe = () => () => {}
const ASSISTED = MARKETPLACES.filter((m) => m.mode === "assisted").map((m) => m.id)

export function CrosslistPanel({ item, active, onBack }: { item: Item; active: boolean; onBack: () => void }) {
  // Unsaved edits are kept per tab so a minimised sheet comes back intact after a reload.
  const [draft, setDraft] = useState<Draft>(() => {
    const kept = readSheetStore<{ itemId: string; draft: Draft }>("crosslist-draft")
    return kept?.itemId === item.id ? kept.draft : draftFrom(item)
  })
  const [ebay, setEbay] = useState<EbayStatus | null>(null)
  const [pending, startTransition] = useTransition()
  const saved = draftFrom(item)
  const dirty = (Object.keys(draft) as (keyof Draft)[]).some((k) =>
    k === "price" ? toCents(draft.price) !== toCents(saved.price) : draft[k].trim() !== saved[k],
  )
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }))
  // Linking an eBay listing fills in a blank list price on the server. Follow it here unless the price
  // was edited, or "Save details" would wipe it again.
  const [seenPrice, setSeenPrice] = useState(saved.price)
  if (seenPrice !== saved.price) {
    setSeenPrice(saved.price)
    if (toCents(draft.price) === toCents(seenPrice)) set("price", saved.price)
  }
  // AI suggestions for eBay's category/specifics and the other sites, kept on the item (items.ai_hints).
  const [ai, setAi] = useState<AiHints | null>(() => readHints(item.ai_hints))
  const [aiPending, startAi] = useTransition()

  function writeWithAi() {
    startAi(async () => {
      const res = await aiDraftListing(item.id)
      if (!res.ok) return void toast.error(res.error)
      const d = res.draft
      setDraft((cur) => ({
        title: d.title || cur.title,
        description: d.description || cur.description,
        condition: (d.condition as ItemCondition | null) ?? cur.condition,
        brand: d.brand ?? cur.brand,
        size: d.size ?? cur.size,
        price: d.suggested_price_usd != null ? d.suggested_price_usd.toFixed(2) : cur.price,
      }))
      setAi(aiHintsFrom(d))
      toast.success("Drafted from your photos. Check it, then save.")
    })
  }

  useEffect(() => {
    writeSheetStore("crosslist-draft", dirty ? { itemId: item.id, draft } : null)
  }, [dirty, draft, item.id])

  // Re-check when the sheet is resumed: the user may have just fixed eBay setup in Settings.
  useEffect(() => {
    if (active) getEbayStatus().then(setEbay, () => setEbay(null))
  }, [active])

  async function saveDraft(): Promise<boolean> {
    if (!dirty) return true
    const res = await saveListingDetails(item.id, {
      title: draft.title,
      description: draft.description,
      condition: draft.condition || null,
      brand: draft.brand,
      size: draft.size,
      listPriceCents: draft.price ? toCents(draft.price) : null,
    })
    if (!res.ok) toast.error(res.error)
    return res.ok
  }

  const listingFor = (m: Marketplace) => item.listings.find((l) => l.marketplace === m.id)
  const anyLive = item.listings.some((l) => l.status === "active")

  // Phones get one step-by-step site at a time, kept through a reload (row 292).
  const phone = useSyncExternalStore(noSubscribe, isPhone, () => false)
  const [site, setSite] = useState<MarketplaceId | null>(() => {
    const kept = readSheetStore<{ itemId: string; site: MarketplaceId }>("crosslist-site")
    if (kept?.itemId === item.id) return kept.site
    return (item.listings.find((l) => l.status === "delist_pending")?.marketplace as MarketplaceId) ?? null
  })
  function openSite(id: MarketplaceId | null) {
    setSite(id)
    writeSheetStore("crosslist-site", id && { itemId: item.id, site: id })
  }
  const onSites = MARKETPLACES.filter((m) => isOnSite(item.listings, m.id)).length

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-3 rounded-3xl border bg-card p-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-bold tracking-wider text-muted-foreground uppercase">Listing details</p>
          <button
            type="button"
            disabled={aiPending}
            onClick={writeWithAi}
            className="flex items-center gap-1.5 rounded-xl bg-brand-soft px-3 py-2 text-sm font-bold text-brand disabled:opacity-60"
          >
            {aiPending ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
            {aiPending ? "Writing…" : "Write it from photos"}
          </button>
        </div>
        {ai && (
          <div className="rounded-2xl bg-muted/60 p-3 text-xs">
            <p><b>Category:</b> {ai.category}</p>
            {ai.specifics.length > 0 && (
              <p className="mt-1"><b>Item specifics:</b> {ai.specifics.map((x) => `${x.name}: ${x.value}`).join(" · ")}</p>
            )}
            {ai.priceNote && <p className="mt-1 text-muted-foreground">Price: {ai.priceNote}</p>}
          </div>
        )}
        <div>
          <FieldLabel htmlFor="xl-title">Title</FieldLabel>
          <TextInput id="xl-title" value={draft.title} onChange={(e) => set("title", e.target.value)} placeholder="Brand, item, size, color" />
          {draft.title.length > 80 && <p className="mt-1 text-xs text-muted-foreground">eBay shows the first 80 characters.</p>}
        </div>
        <div>
          <FieldLabel htmlFor="xl-desc">Description</FieldLabel>
          <textarea
            id="xl-desc" rows={4} value={draft.description} onChange={(e) => set("description", e.target.value)}
            placeholder="Measurements, flaws, details buyers ask about"
            className="w-full rounded-2xl border bg-muted/60 px-4 py-3 text-base outline-none focus:border-brand focus:bg-card focus:ring-2 focus:ring-brand/20"
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <FieldLabel htmlFor="xl-cond">Condition</FieldLabel>
            <NativeSelect id="xl-cond" value={draft.condition} onChange={(e) => set("condition", e.target.value as ItemCondition | "")}>
              <option value="">Choose…</option>
              {ITEM_CONDITIONS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </NativeSelect>
          </div>
          <div>
            <FieldLabel htmlFor="xl-price">List price</FieldLabel>
            <MoneyInput id="xl-price" value={draft.price} onChange={(v) => set("price", v)} />
          </div>
          <div>
            <FieldLabel htmlFor="xl-brand">Brand</FieldLabel>
            <TextInput id="xl-brand" value={draft.brand} onChange={(e) => set("brand", e.target.value)} />
          </div>
          <div>
            <FieldLabel htmlFor="xl-size">Size</FieldLabel>
            <TextInput id="xl-size" value={draft.size} onChange={(e) => set("size", e.target.value)} />
          </div>
        </div>
        {dirty && (
          <button
            disabled={pending}
            onClick={() => startTransition(async () => void ((await saveDraft()) && toast.success("Details saved")))}
            className="h-11 rounded-2xl bg-ink font-bold text-white disabled:opacity-60"
          >
            {pending ? "Saving…" : "Save details"}
          </button>
        )}
      </section>

      <div className="-mb-2 flex items-baseline justify-between gap-2">
        <p className="text-xs font-bold tracking-wider text-muted-foreground uppercase">Marketplaces</p>
        {phone && item.status === "inventory" && <p className="text-xs font-semibold text-muted-foreground">On {onSites} of {MARKETPLACES.length} sites</p>}
      </div>
      {phone && item.status === "inventory" && (
        <p className="text-sm text-muted-foreground">
          eBay lists straight from here. For the other sites, FlipLedger gets the photos and text ready and you post it.
        </p>
      )}
      <EbayRow item={item} listing={listingFor(MARKETPLACES[0])} status={ebay} draft={draft} saveDraft={saveDraft} hints={ai} />
      {MARKETPLACES.filter((m) => m.mode === "assisted").map((m) => (
        <AssistedRow
          key={m.id} item={item} m={m} listing={listingFor(m)} draft={draft} saveDraft={saveDraft} hints={ai}
          phone={phone ? { visible: active, open: site === m.id, setOpen: (o) => openSite(o ? m.id : null), onListed: () => openSite(nextSite(ASSISTED, item.listings, m.id)) } : null}
        />
      ))}
      {phone && item.status === "inventory" && (
        <p className="text-xs text-muted-foreground">
          Only on a computer: filling in Mercari, Poshmark and Facebook for you, and taking those listings down for you. Both need the FlipLedger extension in Chrome.
        </p>
      )}

      {anyLive && (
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
          className="flex h-12 items-center justify-center gap-2 rounded-2xl border bg-card font-semibold text-destructive"
        >
          <Unplug className="size-4" /> Delist everywhere
        </button>
      )}
      <button onClick={onBack} className="flex items-center justify-center gap-1.5 text-sm font-semibold text-muted-foreground">
        <ArrowLeft className="size-4" /> Back to item
      </button>
    </div>
  )
}

function RowShell({
  m, status, children, open, onToggle, follow = false,
}: {
  m: Marketplace
  status: React.ReactNode
  children?: React.ReactNode
  open?: boolean
  onToggle?: () => void
  /** Scroll the row into view when it opens, or the sheet comes back with it open (phones). */
  follow?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!follow || !open) return
    // After the sheet has slid in and taken focus, which would cancel the scroll.
    const t = setTimeout(() => ref.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 350)
    return () => clearTimeout(t)
  }, [follow, open])
  return (
    <div ref={ref} className="scroll-mt-2 rounded-2xl border bg-card">
      <button
        type="button" onClick={onToggle} disabled={!onToggle}
        className="flex w-full items-center gap-3 px-4 py-3 text-left"
      >
        <span className={cn("grid h-7 min-w-14 place-items-center rounded-lg px-2 text-xs font-bold", m.badge)}>{m.short}</span>
        <span className="min-w-0 flex-1 truncate font-semibold">{m.label}</span>
        {status}
        {onToggle && <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition", open && "rotate-180")} />}
      </button>
      {open && children && <div className="flex flex-col gap-3 border-t px-4 py-3">{children}</div>}
    </div>
  )
}

function Chip({ tone, children }: { tone: "live" | "warn" | "muted" | "ready"; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-full px-2.5 py-1 text-xs font-bold",
        tone === "live" && "bg-profit-soft text-profit",
        tone === "warn" && "bg-loss/15 text-loss",
        tone === "muted" && "bg-muted text-muted-foreground",
        tone === "ready" && "bg-brand-soft text-brand",
      )}
    >
      {children}
    </span>
  )
}

/** Before it's listed: "Ready to list" or how many details are left (row 232). */
function statusChip(l?: Listing, missing?: string[]) {
  if (!l && missing) return missing.length ? <Chip tone="muted">{missing.length} field{missing.length === 1 ? "" : "s"} left</Chip> : <Chip tone="ready">Ready to list</Chip>
  if (!l) return <Chip tone="muted">Not listed</Chip>
  if (isUnconfirmed(l)) return <Chip tone="warn">Not confirmed</Chip>
  switch (l.status) {
    case "active": return <Chip tone="live">Live{l.price_cents ? ` · ${formatCents(l.price_cents)}` : ""}</Chip>
    case "delist_pending": return <Chip tone="warn">Delist now</Chip>
    case "error": return <Chip tone="warn">Couldn&apos;t end</Chip>
    case "sold": return <Chip tone="live">Sold here</Chip>
    default: return <Chip tone="muted">Ended</Chip>
  }
}

function useRun() {
  const [pending, start] = useTransition()
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, msg: string, after?: () => void) =>
    start(async () => {
      const res = await fn()
      if (!res.ok) return void toast.error(res.error ?? GENERIC_ERROR)
      toast.success(msg)
      after?.()
    })
  return [pending, run] as const
}

/** A site listing marked listed without a link (row 307): add the link, or remove it if it never went up. */
function ConfirmListing({ listing, m }: { listing: Listing; m: Marketplace }) {
  const [url, setUrl] = useState("")
  const [pending, run] = useRun()
  return (
    <>
      <p className="text-sm text-loss">
        FlipLedger has no link for this {m.short} listing, so it can&apos;t tell it&apos;s up. Find it in your {m.short} listings and paste its link here. If it isn&apos;t there, it never posted.
      </p>
      <div className="flex gap-2">
        <TextInput
          type="url" inputMode="url" placeholder={`${m.short} listing link`}
          value={url} onChange={(e) => setUrl(e.target.value)} className="h-11"
        />
        <button
          disabled={pending || !url.trim()}
          onClick={() =>
            run(() => markAssistedListed(listing.item_id, { marketplace: m.id, url, priceCents: listing.price_cents }), `Confirmed on ${m.short}`)
          }
          className="h-11 shrink-0 rounded-xl bg-profit px-4 font-bold text-white disabled:opacity-60"
        >
          Save link
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <a href={m.manageUrl} target="_blank" rel="noopener noreferrer" className="flex h-11 items-center justify-center gap-1.5 rounded-xl border font-semibold">
          My {m.short} listings <ExternalLink className="size-4" />
        </a>
        <button
          disabled={pending}
          onClick={() => {
            if (!confirm(`Remove ${m.label} from this item? Do this if the listing isn't on ${m.label}.`)) return
            run(() => forgetListing(listing.id), `Removed ${m.short}`)
          }}
          className="flex h-11 items-center justify-center gap-1.5 rounded-xl border font-semibold text-destructive disabled:opacity-60"
        >
          It&apos;s not up
        </button>
      </div>
    </>
  )
}

function LiveActions({ listing, m, title, photoUrls = [] }: { listing: Listing; m: Marketplace; title: string; photoUrls?: string[] }) {
  const [pending, run] = useRun()
  const ext = useExtension()
  const api = m.mode === "api"
  const url = listing.external_url ?? m.manageUrl
  if (listing.status === "delist_pending" || listing.status === "error") {
    return (
      <>
        <p className="text-sm text-loss">
          {listing.status === "error"
            ? `We couldn't end this listing: ${listing.last_error ?? "unknown error"}.`
            : `This item sold elsewhere. Take the ${m.short} listing down so nobody else buys it.`}
        </p>
        <div className="grid grid-cols-2 gap-2">
          {!api && ext.supports(m.id) ? (
            <button
              type="button"
              onClick={() => delistWithExtension(m.id, { listingId: listing.id, itemId: listing.item_id, url: listing.external_url, title })}
              className="flex h-11 items-center justify-center gap-1.5 rounded-xl border font-semibold"
            >
              <Wand2 className="size-4" /> Delist on {m.short}
            </button>
          ) : (
            <a href={url} target="_blank" rel="noopener noreferrer" className="flex h-11 items-center justify-center gap-1.5 rounded-xl border font-semibold">
              Open {m.short} <ExternalLink className="size-4" />
            </a>
          )}
          <button
            disabled={pending}
            onClick={() => run(() => endListing(listing.id), api ? "Listing ended" : "Marked delisted")}
            className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-ink font-semibold text-white disabled:opacity-60"
          >
            <Check className="size-4" /> {api ? "Retry" : "It's delisted"}
          </button>
          {listing.status === "error" && (
            <button
              disabled={pending}
              onClick={() => run(() => endListing(listing.id, { manual: true }), "Marked ended")}
              className="col-span-2 text-xs font-semibold text-muted-foreground"
            >
              Already ended it on {m.short} yourself? Mark ended
            </button>
          )}
        </div>
      </>
    )
  }
  if (isUnconfirmed(listing)) return <ConfirmListing listing={listing} m={m} />
  return (
    <div className="grid grid-cols-2 gap-2">
      <ListingPrice listing={listing} m={m} />
      <SyncNotice listing={listing} m={m} url={url} title={title} photoUrls={photoUrls} />
      <a href={url} target="_blank" rel="noopener noreferrer" className="flex h-11 items-center justify-center gap-1.5 rounded-xl border font-semibold">
        View <ExternalLink className="size-4" />
      </a>
      <button
        disabled={pending}
        onClick={() => {
          if (!confirm(api ? `End the ${m.label} listing now?` : `Did you end the ${m.label} listing?`)) return
          run(() => endListing(listing.id), api ? "Listing ended" : "Marked delisted")
        }}
        className="flex h-11 items-center justify-center gap-1.5 rounded-xl border font-semibold text-destructive disabled:opacity-60"
      >
        {pending ? <Loader2 className="size-4 animate-spin" /> : null} {api ? "End listing" : "I ended it"}
      </button>
      {!api && (
        <button
          disabled={pending}
          onClick={() => run(() => forgetListing(listing.id), "Removed")}
          className="col-span-2 text-xs font-semibold text-muted-foreground"
        >
          Not actually listed? Remove
        </button>
      )}
    </div>
  )
}

/** One live listing's own price (row 335): eBay is revised, other sites get an "Update" to-do. */
function ListingPrice({ listing, m }: { listing: Listing; m: Marketplace }) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(centsToInput(listing.price_cents))
  const [pending, run] = useRun()
  if (!editing)
    return (
      <p className="col-span-2 flex items-center justify-between gap-2 text-sm">
        <span>Price on {m.short}: <b className="font-mono">{listing.price_cents ? formatCents(listing.price_cents) : "not set"}</b></span>
        <button type="button" onClick={() => { setValue(centsToInput(listing.price_cents)); setEditing(true) }} className="text-xs font-semibold text-muted-foreground underline">
          Change
        </button>
      </p>
    )
  const cents = toCents(value)
  return (
    <div className="col-span-2 flex flex-col gap-1">
      <FieldLabel htmlFor={`price-${listing.id}`} className="mb-0">New price on {m.short}</FieldLabel>
      <div className="flex gap-2">
        <MoneyInput id={`price-${listing.id}`} value={value} onChange={setValue} className="flex-1" />
        <button
          type="button" disabled={pending || !cents || cents === listing.price_cents}
          onClick={() => run(() => setListingPrice(listing.id, cents), m.mode === "api" ? `${m.short} price changed` : `Saved. Now update it on ${m.short}`, () => setEditing(false))}
          className="flex h-12 shrink-0 items-center gap-1.5 rounded-2xl bg-ink px-4 font-bold text-white disabled:opacity-40"
        >
          {pending && <Loader2 className="size-4 animate-spin" />} Save
        </button>
      </div>
      <p className="text-xs text-muted-foreground">
        Only {m.short} changes. {m.mode === "api" ? "eBay is updated now." : `FlipLedger can't reach ${m.short}, so you'll get a reminder to change it there.`}
      </p>
    </div>
  )
}

/** Edit once, update everywhere: what still has to reach this site. */
function SyncNotice({ listing, m, url, title, photoUrls }: { listing: Listing; m: Marketplace; url: string; title: string; photoUrls: string[] }) {
  const [pending, run] = useRun()
  const ext = useExtension()
  // The extension can open this listing's edit page and fill the changes (0.9.0+).
  const canFill = m.mode !== "api" && ext.supports(m.id) && extensionCanEdit() && !!listing.external_url
  if (listing.sync_status === "synced") return null
  const c = listing.pending_changes ?? {}
  const what = [
    c.priceCents !== undefined && `price to ${formatCents(c.priceCents)}`,
    c.title !== undefined && "title",
    c.description !== undefined && "description",
    c.quantity !== undefined && `quantity to ${c.quantity}`,
    !!c.photoPaths?.length && "photos",
  ].filter(Boolean)
  return (
    <div className="col-span-2 flex flex-col gap-2 rounded-xl border border-brand/40 bg-brand-soft p-3 text-sm">
      {listing.sync_status === "failed" ? (
        <p className="text-loss">Couldn&apos;t update {m.short}: {listing.sync_error ?? "unknown error"}</p>
      ) : (
        <p>
          Update {m.short}: change the {what.length ? what.join(", ") : "listing"}.
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        {listing.sync_status === "failed" ? (
          <button
            disabled={pending}
            onClick={() => run(() => retryListingSync(listing.id), `${m.short} updated`)}
            className="h-10 rounded-lg bg-ink font-semibold text-white disabled:opacity-60"
          >
            Retry
          </button>
        ) : canFill ? (
          <button
            type="button"
            onClick={() =>
              editWithExtension(m.id, {
                listingId: listing.id,
                itemId: listing.item_id,
                url: listing.external_url!,
                title,
                changes: listing.pending_changes ?? {},
                // New photos ride along (signed links); extension 0.11.0+ adds them to the edit form.
                photoUrls: listing.pending_changes?.photoPaths?.length ? photoUrls : undefined,
              })
            }
            className="flex h-10 items-center justify-center gap-1 rounded-lg border bg-card font-semibold"
          >
            <Wand2 className="size-3.5" /> Update {m.short}
          </button>
        ) : (
          <a href={url} target="_blank" rel="noopener noreferrer" className="flex h-10 items-center justify-center gap-1 rounded-lg border bg-card font-semibold">
            Open {m.short} <ExternalLink className="size-3.5" />
          </a>
        )}
        <button
          disabled={pending}
          onClick={() => run(() => markListingSynced(listing.id), "Marked updated")}
          className="h-10 rounded-lg border bg-card font-semibold disabled:opacity-60"
        >
          {listing.sync_status === "failed" ? "I fixed it" : "Done"}
        </button>
      </div>
    </div>
  )
}

// ---------- Assisted marketplaces (no API): photo + copy kit, then the user confirms ----------

const missingFor = (item: Item, draft: Draft) =>
  missingDetails({ photos: item.photo_urls.length, title: draft.title, description: draft.description, price: draft.price, condition: draft.condition })

function StillNeeded({ missing }: { missing: string[] }) {
  return <p className="text-sm text-loss">Still needed in Listing details: {missing.join(", ")}</p>
}

function AssistedRow({
  item, m, listing, draft, saveDraft, hints, phone,
}: {
  item: Item
  m: Marketplace
  listing?: Listing
  draft: Draft
  saveDraft: () => Promise<boolean>
  hints: AiHints | null
  /** On phones the panel decides which site is open, so "I listed it" can go on to the next one. */
  phone: { visible: boolean; open: boolean; setOpen: (open: boolean) => void; onListed: () => void } | null
}) {
  const needsAttention = listing?.status === "delist_pending"
  const [openHere, setOpenHere] = useState(needsAttention)
  const open = phone ? phone.open : openHere
  const setOpen = phone ? phone.setOpen : setOpenHere
  const live = listing && ["active", "delist_pending", "error"].includes(listing.status)
  const missing = item.status === "inventory" ? missingFor(item, draft) : undefined
  // This site's own price, if the seller set one (row 335); else the list price.
  const [own, setOwn] = useState(() => centsToInput(item.site_prices?.[m.id] ?? null))
  const price = own.trim() ? own : draft.price
  const kit = { item, m, draft: { ...draft, price }, saveDraft, hints }
  return (
    <RowShell m={m} status={statusChip(listing, missing)} open={open} onToggle={() => setOpen(!open)} follow={phone?.visible}>
      {!listing && missing && missing.length > 0 && <StillNeeded missing={missing} />}
      {live ? <LiveActions listing={listing} m={m} title={item.title ?? ""} photoUrls={item.photo_urls} /> : item.status !== "inventory" ? null : (
        <>
          <SitePrice item={item} m={m} value={own} onChange={setOwn} listPrice={draft.price} />
          <PackageLine item={item} />
          {phone ? <PhoneKit {...kit} onListed={phone.onListed} /> : <ListingKit {...kit} />}
        </>
      )}
    </RowShell>
  )
}

/**
 * "Price on Posh": this site's own price before it's listed (row 335). Empty follows the list price.
 * Saved when the box loses focus; shows what's left after the site's fee.
 */
function SitePrice({
  item, m, value, onChange, listPrice,
}: { item: Item; m: Marketplace; value: string; onChange: (v: string) => void; listPrice: string }) {
  const rates = useFeeRates()
  const [saved, setSaved] = useState(item.site_prices?.[m.id] ?? null)
  const cents = value.trim() ? toCents(value) : null
  const effective = cents ?? (listPrice ? toCents(listPrice) : 0)
  const siteFee = feeFor(m.feePreset, effective, rates)
  const fee = calcSale({ costCents: 0, salePriceCents: effective, quantity: 1, feePct: siteFee.pct, feeFixedCents: siteFee.fixedCents }).fees

  async function save() {
    const next = cents === toCents(listPrice) ? null : cents
    if (next === saved) return
    const res = await setSitePrice(item.id, m.id, next)
    if (!res.ok) return void toast.error(res.error)
    setSaved(next)
    if (next == null) onChange("")
    toast.success(next == null ? `${m.short} uses your list price` : `${m.short} price saved`)
  }

  return (
    <div>
      <FieldLabel htmlFor={`site-price-${m.id}`}>Price on {m.short}</FieldLabel>
      <div className="flex gap-2">
        <div className="flex-1" onBlur={save}>
          <MoneyInput id={`site-price-${m.id}`} value={value} onChange={onChange} placeholder={listPrice ? (toCents(listPrice) / 100).toFixed(2) : "0.00"} />
        </div>
        {value.trim() && (
          <button
            type="button"
            // Keeps focus in the box, so its save-on-blur doesn't race this clear.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => { onChange(""); void setSitePrice(item.id, m.id, null).then((r) => r.ok && setSaved(null)) }}
            className="h-12 shrink-0 rounded-2xl border px-3 text-sm font-semibold"
          >
            Use list price
          </button>
        )}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {value.trim() ? `Only on ${m.short}. ` : `Empty = your list price${listPrice ? ` (${formatCents(toCents(listPrice))})` : ""}. `}
        {effective > 0 &&
          (m.id === "facebook"
            ? "No fee for local pickup; shipped orders pay 10%."
            : fee > 0
              ? `After ${m.short}'s fee (about ${formatCents(fee)}) you'd get ${formatCents(effective - fee)}.`
              : `${m.short} takes no selling fee.`)}
      </p>
    </div>
  )
}

/** The packed parcel from the item's last eBay listing (row 334), for sites that ask for it. */
function PackageLine({ item }: { item: Item }) {
  const text = packageText(item)
  if (!text) return null
  return (
    <p className="flex items-center justify-between gap-2 rounded-xl bg-muted/60 px-3 py-2 text-sm">
      <span><span className="text-muted-foreground">Packed:</span> <b>{text}</b></span>
      <button type="button" onClick={() => copy(text, "package size")} className="flex shrink-0 items-center gap-1 text-xs font-semibold text-muted-foreground">
        <Copy className="size-3.5" /> Copy
      </button>
    </p>
  )
}

function ListingKit({ item, m, draft, saveDraft, hints }: { item: Item; m: Marketplace; draft: Draft; saveDraft: () => Promise<boolean>; hints: AiHints | null }) {
  const [url, setUrl] = useState("")
  const [pending, run] = useRun()
  const photos = item.photo_urls.slice(0, m.photoLimit)
  const { files, save } = useListingPhotos(photos, draft.title)
  const ext = useExtension()
  const canAutofill = ext.supports(m.id)

  async function autofill() {
    if (!draft.title.trim()) return void toast.error("Add a title first")
    if (!(await saveDraft())) return
    listWithExtension(m.id, {
      itemId: item.id,
      title: draft.title.trim(),
      description: draft.description,
      priceCents: draft.price ? toCents(draft.price) : null,
      condition: draft.condition || null,
      brand: draft.brand,
      size: draft.size,
      photoUrls: photos,
      // The AI's category for this site replaces the extension's guess from the title.
      categoryPaths: hints ? { mercari: hints.mercariCategory, poshmark: hints.poshmarkCategory } : undefined,
      facebookTitle: hints?.facebookTitle || undefined,
    })
    toast.message(`Opening ${m.label}. Check the listing there, then click Publish.`)
  }

  const btn = "flex h-11 items-center justify-center gap-1.5 rounded-xl border bg-card px-2 text-sm font-semibold"
  return (
    <>
      {canAutofill ? (
        <>
          <button type="button" onClick={autofill} className="flex h-12 items-center justify-center gap-2 rounded-xl bg-ink font-bold text-white">
            <Wand2 className="size-4" /> Auto-fill on {m.short}
          </button>
          <p className="text-xs text-muted-foreground">
            Auto-fill opens {m.label} in a new tab and fills in your photos and details there, with a category when it can tell from the title. You check it and click Publish on {m.label}; FlipLedger then marks it listed here. Or do it by hand below.
          </p>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          {m.label} has no public listing API, so you post it and FlipLedger keeps track. When the item sells anywhere, you&apos;ll get a reminder to take this one down.
          {m.extension && " On a computer, the FlipLedger Chrome extension can fill it in for you."}
        </p>
      )}
      {m.extension && <ExtensionHelp ext={ext} />}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={save} disabled={!files?.length} className={cn(btn, "col-span-2 disabled:opacity-50")}>
          {files === null && photos.length ? <Loader2 className="size-4 animate-spin" /> : <Images className="size-4" />}
          {photos.length ? `Save / share ${photos.length} photo${photos.length === 1 ? "" : "s"}` : "No photos yet"}
          {item.photo_urls.length > m.photoLimit && <span className="text-muted-foreground">(max {m.photoLimit})</span>}
        </button>
        <button type="button" onClick={() => copy(draft.title, "title")} className={btn}><Copy className="size-4" /> Title</button>
        <button type="button" onClick={() => copy(listingText(draft), "description")} className={btn}><Copy className="size-4" /> Description</button>
        <button type="button" onClick={() => copy(draft.price ? (toCents(draft.price) / 100).toFixed(2) : "", "price")} className={btn}>
          <Copy className="size-4" /> Price
        </button>
        <a href={m.sellUrl} target="_blank" rel="noopener noreferrer" className={cn(btn, "bg-ink text-white")}>
          Open {m.short} <ExternalLink className="size-4" />
        </a>
      </div>
      <div className="flex gap-2">
        <TextInput
          type="url" inputMode="url" placeholder={`${m.short} listing link${m.saleCheck ? " (lets the extension spot the sale)" : " (optional)"}`}
          value={url} onChange={(e) => setUrl(e.target.value)} className="h-11"
        />
        <button
          disabled={pending}
          onClick={() =>
            run(async () => {
              if (!(await saveDraft())) return { ok: false, error: "Couldn't save details" }
              return markAssistedListed(item.id, { marketplace: m.id, url, priceCents: draft.price ? toCents(draft.price) : null })
            }, `Tracking it on ${m.short}`)
          }
          className="h-11 shrink-0 rounded-xl bg-profit px-4 font-bold text-white disabled:opacity-60"
        >
          I listed it
        </button>
      </div>
    </>
  )
}

// ---------- eBay (API): we publish and end listings for the user ----------

function EbayRow({
  item, listing, status, draft, saveDraft, hints,
}: {
  item: Item
  listing?: Listing
  status: EbayStatus | null
  draft: Draft
  saveDraft: () => Promise<boolean>
  hints: AiHints | null
}) {
  const m = MARKETPLACES[0]
  const live = listing && ["active", "error"].includes(listing.status)
  const [open, setOpen] = useState(listing?.status === "error")

  let body: React.ReactNode
  if (live)
    body = (
      <>
        <LiveActions listing={listing} m={m} title={item.title ?? ""} photoUrls={item.photo_urls} />
        {listing.status === "active" && status?.connected && <EbayPromoteLive listing={listing} status={status} />}
      </>
    )
  else if (item.status !== "inventory") body = null
  else if (!status) body = <p className="text-sm text-muted-foreground">Checking your eBay connection…</p>
  else if (!status.configured) body = <p className="text-sm text-muted-foreground">eBay listing isn&apos;t switched on for this app yet (API keys pending).</p>
  else if (!status.connected)
    body = (
      <>
        <p className="text-sm text-muted-foreground">Connect eBay to list this item, or to link it if you already listed it there.</p>
        <Link replace href="/settings#marketplaces" className="flex h-11 items-center justify-center rounded-xl bg-blue-600 font-bold text-white">
          Connect eBay in Settings
        </Link>
      </>
    )
  else
    body = (
      <>
        {/* Linking needs only the connection, so it's offered before the seller's policies are set up. */}
        <EbayLink itemId={item.id} username={status.username} />
        {status.gaps.length ? (
          <p className="text-sm">
            To list new items from FlipLedger, add {status.gaps.join(", ")} in{" "}
            <Link replace href="/settings#marketplaces" className="font-semibold text-profit underline">Settings</Link>.
          </p>
        ) : (
          <EbayPublish item={item} draft={draft} saveDraft={saveDraft} status={status} hints={hints} />
        )}
      </>
    )

  // Readiness only once eBay itself is set up; until then the row says what eBay needs.
  const missing = item.status === "inventory" && status?.connected && !status.gaps.length ? missingFor(item, draft) : undefined
  return (
    <RowShell m={m} status={statusChip(listing, missing)} open={open} onToggle={() => setOpen((o) => !o)}>
      {body}
    </RowShell>
  )
}

const RECONNECT_TO_PROMOTE = "To promote listings, reconnect eBay in Settings. FlipLedger needs eBay's OK to manage your ads."

/** Promoted Listings switch and ad rate, shared by "List on eBay" and live listings. */
function PromoteFields({
  on, setOn, rate, setRate, canPromote,
}: {
  on: boolean
  setOn: (v: boolean) => void
  rate: string
  setRate: (v: string) => void
  canPromote: boolean
}) {
  return (
    <div className="rounded-xl border p-3">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">Promote on eBay</p>
          <p className="text-xs text-muted-foreground">Promoted Listings: you pay the ad rate only when it sells through the ad.</p>
        </div>
        <Toggle checked={on && canPromote} onChange={setOn} label="Promote on eBay" />
      </div>
      {!canPromote && on && (
        <p className="mt-2 text-xs">
          {RECONNECT_TO_PROMOTE}{" "}
          <Link replace href="/settings#marketplaces" className="font-semibold text-profit underline">Settings</Link>
        </p>
      )}
      {on && canPromote && (
        <div className="mt-3 flex items-center gap-2">
          <label htmlFor="ad-rate" className="text-sm font-semibold">Ad rate</label>
          <div className="relative w-24">
            <TextInput
              id="ad-rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)}
              className="h-10 pr-7 text-right"
            />
            <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-muted-foreground">%</span>
          </div>
          <span className="text-xs text-muted-foreground">{AD_RATE_MIN}–{AD_RATE_MAX}%</span>
        </div>
      )}
    </div>
  )
}

const parseRate = (s: string) => normalizeAdRate(Number(s.replace(",", ".")))

/** On a live eBay listing: shows the ad rate, or lets the seller promote it now. */
function EbayPromoteLive({ listing, status }: { listing: Listing; status: EbayStatus }) {
  const [editing, setEditing] = useState(false)
  const [rate, setRate] = useState(String(listing.ad_rate ?? status.promote.rate))
  const [pending, run] = useRun()
  const promoted = listing.ad_rate != null

  if (promoted && !editing)
    return (
      <p className="flex items-center justify-between gap-2 text-sm">
        <span><span className="font-semibold text-profit">Promoted</span> at {Number(listing.ad_rate)}% ad rate</span>
        <button type="button" onClick={() => setEditing(true)} className="text-xs font-semibold text-muted-foreground underline">Change</button>
      </p>
    )
  if (!status.canPromote)
    return <p className="text-xs text-muted-foreground">Not promoted. {RECONNECT_TO_PROMOTE}</p>

  const r = parseRate(rate)
  return (
    <div className="flex items-center gap-2">
      <div className="relative w-24">
        <TextInput inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} className="h-11 pr-7 text-right" aria-label="Ad rate" />
        <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-muted-foreground">%</span>
      </div>
      <button
        type="button" disabled={pending || r == null}
        onClick={() => r != null && run(() => promoteEbayListing(listing.id, r), `Promoted at ${r}%`, () => setEditing(false))}
        className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-600 font-semibold text-white disabled:opacity-50"
      >
        {pending && <Loader2 className="size-4 animate-spin" />} {promoted ? "Update ad rate" : "Promote on eBay"}
      </button>
    </div>
  )
}

function EbayPublish({
  item, draft, saveDraft, status, hints,
}: { item: Item; draft: Draft; saveDraft: () => Promise<boolean>; status: EbayStatus; hints: AiHints | null }) {
  const sandbox = status.sandbox
  const [promote, setPromote] = useState(status.promote.enabled)
  const [adRate, setAdRate] = useState(String(status.promote.rate))
  const [q, setQ] = useState(draft.title)
  const [cats, setCats] = useState<CategorySuggestion[] | null>(null)
  const [cat, setCat] = useState<CategorySuggestion | null>(null)
  const [aspects, setAspects] = useState<Aspect[] | null>(null)
  const [conditions, setConditions] = useState<ConditionOption[]>([])
  const [conditionRequired, setConditionRequired] = useState(true)
  const [conditionId, setConditionId] = useState("")
  const [values, setValues] = useState<Record<string, string>>({})
  const [price, setPrice] = useState(() => (item.site_prices?.ebay != null ? centsToInput(item.site_prices.ebay) : draft.price))
  // The parcel from the item's last eBay listing, if any (row 334).
  const savedOz = item.package_weight_oz == null ? null : Number(item.package_weight_oz)
  const [lb, setLb] = useState(savedOz && savedOz >= 16 ? String(Math.floor(savedOz / 16)) : "")
  const [oz, setOz] = useState(savedOz ? String(Math.round((savedOz % 16) * 10) / 10 || "") : "")
  const [box, setBox] = useState<[string, string, string]>(() =>
    [item.package_length_in, item.package_width_in, item.package_height_in].map((n) => (n == null ? "" : String(Number(n)))) as [string, string, string],
  )
  const dims = packedDims(...box)
  // From the seller's shipping policy, or from eBay refusing the listing over its weight (25020).
  const [weightRequired, setWeightRequired] = useState(false)
  const [busy, startBusy] = useTransition()
  const weightOz = packedWeightOz(lb, oz)

  function findCategories() {
    startBusy(async () => {
      const res = await ebayCategories(q)
      if (!res.ok) return void toast.error(res.error)
      setCats(res.data)
      if (!res.data.length) toast.message("No categories found. Try fewer words")
    })
  }

  function pickCategory(c: CategorySuggestion) {
    setCat(c)
    setAspects(null)
    setConditions([])
    setConditionId("")
    startBusy(async () => {
      const res = await ebayCategoryDetails(c.id)
      if (!res.ok) {
        setCat(null)
        return void toast.error(res.error)
      }
      const { aspects: list, conditions: allowed, conditionRequired: req } = res.data
      setAspects(list)
      setConditions(allowed)
      setConditionRequired(req)
      setWeightRequired((was) => was || res.data.weightRequired)
      setConditionId(defaultConditionId(draft.condition || null, allowed.map((o) => o.id)) ?? "")
      setValues((v) => ({
        ...Object.fromEntries(list.map((a) => [a.name, a.name === "Brand" ? draft.brand : a.name === "Size" ? draft.size : ""])),
        // The AI's item specifics, where eBay takes them; what the seller typed still wins.
        ...Object.fromEntries(Object.entries(prefillAspects(list, hints?.specifics ?? [])).filter(([k]) => !(k === "Brand" && draft.brand) && !(k === "Size" && draft.size))),
        ...Object.fromEntries(Object.entries(v).filter(([, x]) => x)),
      }))
    })
  }

  // With an AI category, ask eBay's Taxonomy suggestions once and pick the top match; the seller can change it.
  const autoCat = useRef<string | null>(null)
  useEffect(() => {
    if (cat || !hints?.category || !draft.title.trim()) return
    const query = ebayCategoryQuery(hints.category, draft.title)
    if (autoCat.current === query) return
    autoCat.current = query
    startBusy(async () => {
      const res = await ebayCategories(query)
      if (!res.ok || !res.data.length) return
      setCats(res.data)
      pickCategory(res.data[0])
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hints?.category])

  const promoting = promote && status.canPromote

  // Everything eBay will reject the listing without. The button stays disabled until it's empty.
  const missing = [
    !cat && "Category",
    cat && aspects && conditionRequired && conditions.length > 0 && !conditionId && "Condition",
    ...(aspects?.filter((a) => a.required && !values[a.name]?.trim()).map((a) => a.name) ?? []),
    toCents(price) < 99 && "Price (at least $0.99)",
    Number.isNaN(weightOz) ? "Packed weight (check the numbers)" : weightRequired && weightOz == null && "Packed weight",
    dims === "invalid" && "Box size (all three sides, in inches)",
    promoting && parseRate(adRate) == null && `Ad rate (${AD_RATE_MIN}–${AD_RATE_MAX}%)`,
  ].filter((x): x is string => !!x)

  function publish() {
    if (!cat || !aspects || missing.length) return
    startBusy(async () => {
      if (!(await saveDraft())) return
      const res = await publishEbay(item.id, {
        categoryId: cat.id,
        conditionId: conditionId || undefined,
        priceCents: toCents(price),
        aspects: Object.fromEntries(
          Object.entries(values).map(([k, v]) => [k, v.split(",").map((x) => x.trim()).filter(Boolean)]),
        ),
        adRate: promoting ? parseRate(adRate) : null,
        weightOz,
        dims: dims === "invalid" ? null : dims,
      })
      if (!res.ok) {
        if (res.weightRefused) setWeightRequired(true)
        return void toast.error(res.error, res.weightRefused ? { duration: 10_000 } : undefined)
      }
      const listed = sandbox ? "Listed on eBay (sandbox)" : "Listed on eBay!"
      if (res.data.promoteError) toast.warning(`${listed} It isn't promoted yet. ${res.data.promoteError}`, { duration: 10_000 })
      else toast.success(promoting ? `${listed} Promoted at ${parseRate(adRate)}%.` : listed)
    })
  }

  if (!item.photo_paths.length) return <p className="text-sm text-muted-foreground">Add at least one photo (Edit item) before listing on eBay.</p>
  if (!draft.title.trim()) return <p className="text-sm text-muted-foreground">Add a title above first.</p>

  return (
    <>
      {sandbox && <p className="rounded-xl bg-brand-soft px-3 py-2 text-xs font-semibold text-brand">Sandbox mode: test listings only.</p>}
      <div>
        <FieldLabel>Category<span className="text-loss"> *</span></FieldLabel>
        {cat ? (
          <button type="button" onClick={() => { setCat(null); setAspects(null); setConditions([]); setConditionId("") }} className="w-full rounded-xl border bg-muted/60 px-3 py-2 text-left text-sm">
            <span className="font-semibold">{cat.name}</span>
            <span className="block truncate text-xs text-muted-foreground">{cat.path} · change</span>
          </button>
        ) : (
          <>
            <div className="flex gap-2">
              <TextInput value={q} onChange={(e) => setQ(e.target.value)} className="h-11" placeholder="Describe the item" />
              <button type="button" onClick={findCategories} disabled={busy} className="grid size-11 shrink-0 place-items-center rounded-xl bg-ink text-white disabled:opacity-60" aria-label="Find categories">
                {busy ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
              </button>
            </div>
            {cats && (
              <div className="mt-2 flex flex-col gap-1">
                {cats.map((c) => (
                  <button key={c.id} type="button" onClick={() => pickCategory(c)} className="rounded-xl border px-3 py-2 text-left text-sm hover:bg-muted">
                    <span className="font-semibold">{c.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{c.path}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {cat && !aspects && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading what eBay needs for this category…</p>}
      {aspects && conditions.length > 0 && (
        <div>
          <FieldLabel htmlFor="ebay-cond">Condition on eBay{conditionRequired && <span className="text-loss"> *</span>}</FieldLabel>
          <NativeSelect id="ebay-cond" value={conditionId} onChange={(e) => setConditionId(e.target.value)}>
            <option value="">Choose…</option>
            {conditions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </NativeSelect>
          <p className="mt-1 text-xs text-muted-foreground">These are the conditions eBay allows in this category.</p>
        </div>
      )}
      {aspects && aspects.length > 0 && (
        <div className="flex flex-col gap-2">
          <FieldLabel className="mb-0">Item specifics</FieldLabel>
          {aspects.map((a) => (
            <div key={a.name}>
              <label className="mb-1 block text-xs font-semibold text-muted-foreground">
                {a.name}{a.required && <span className="text-loss"> *</span>}{a.multi && " (comma separated)"}
              </label>
              {!a.freeText && a.values.length && !a.multi ? (
                <NativeSelect value={values[a.name] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [a.name]: e.target.value }))}>
                  <option value="">Choose…</option>
                  {a.values.map((x) => <option key={x}>{x}</option>)}
                </NativeSelect>
              ) : (
                <>
                  <TextInput
                    list={`asp-${a.name}`} value={values[a.name] ?? ""}
                    onChange={(e) => setValues((v) => ({ ...v, [a.name]: e.target.value }))}
                  />
                  <datalist id={`asp-${a.name}`}>{a.values.slice(0, 50).map((x) => <option key={x} value={x} />)}</datalist>
                </>
              )}
            </div>
          ))}
        </div>
      )}

      <div
        onBlur={() => {
          // Kept as eBay's own price until it's listed (row 335); the list price stays as it is.
          const cents = toCents(price)
          if (cents && cents !== (item.site_prices?.ebay ?? null) && !(item.site_prices?.ebay == null && cents === toCents(draft.price)))
            void setSitePrice(item.id, "ebay", cents)
        }}
      >
        <FieldLabel>eBay price<span className="text-loss"> *</span></FieldLabel>
        <MoneyInput value={price} onChange={setPrice} />
        <p className="mt-1 text-xs text-muted-foreground">Only on eBay. Your list price and the other sites don&apos;t change.</p>
      </div>
      {aspects && (
        <div className="flex flex-col gap-2">
          {/* Stacked, not side by side: three boxes in half the sheet left no room for "12.5" (row 334, Dec 21). */}
          <div className="grid gap-2">
            <div>
              <FieldLabel htmlFor="ebay-weight">Packed weight{weightRequired && <span className="text-loss"> *</span>}</FieldLabel>
              <WeightInput id="ebay-weight" lb={lb} oz={oz} onLb={setLb} onOz={setOz} />
            </div>
            <div>
              <FieldLabel htmlFor="ebay-box">Box size (inches)</FieldLabel>
              <DimsInput id="ebay-box" value={box} onChange={setBox} />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {weightRequired
              ? "Item, box and packing together. Your eBay shipping policy charges by weight, so eBay needs the weight; the box size helps it price shipping."
              : "Optional. Item, box and packing together. eBay only needs them when your shipping price depends on weight and size."}
          </p>
        </div>
      )}
      <PromoteFields on={promote} setOn={setPromote} rate={adRate} setRate={setAdRate} canPromote={status.canPromote} />
      {cat && aspects && missing.length > 0 && (
        <p className="text-sm text-loss">Still needed: {missing.join(", ")}</p>
      )}
      <button
        type="button" onClick={publish} disabled={busy || !cat || !aspects || missing.length > 0}
        className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-blue-600 font-bold text-white disabled:opacity-50"
      >
        {busy && <Loader2 className="size-4 animate-spin" />} List on eBay · {item.quantity} unit{item.quantity === 1 ? "" : "s"}
      </button>
    </>
  )
}
