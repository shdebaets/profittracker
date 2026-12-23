"use client"

// Shared pieces of a marketplace's section: the row frame, its status chip and what a live listing offers.
import { Check, ChevronDown, ExternalLink, Loader2, Wand2 } from "lucide-react"
import { useEffect, useRef, useState, useTransition } from "react"
import { toast } from "sonner"
import { markListingSynced, retryListingSync } from "@/app/(app)/actions/edit"
import { endListing, forgetListing, markAssistedListed, setListingPrice } from "@/app/(app)/actions/crosslist"
import { FieldLabel, MoneyInput, TextInput } from "@/components/fields"
import type { Marketplace } from "@/lib/marketplaces/registry"
import { delistWithExtension, editWithExtension, extensionCanEdit, useExtension } from "@/lib/extension"
import { centsToInput, formatCents, toCents } from "@/lib/money"
import type { Listing } from "@/lib/types"
import { cn } from "@/lib/utils"
import { GENERIC_ERROR } from "@/lib/errors"
import { isUnconfirmed } from "@/lib/crosslist/unconfirmed"

export function RowShell({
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

export function Chip({ tone, children }: { tone: "live" | "warn" | "muted" | "ready"; children: React.ReactNode }) {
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
export function statusChip(l?: Listing, missing?: string[]) {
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

export function useRun() {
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

export function LiveActions({ listing, m, title, photoUrls = [] }: { listing: Listing; m: Marketplace; title: string; photoUrls?: string[] }) {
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
