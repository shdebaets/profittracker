"use client"

// Assisted marketplaces (no API): photo + copy kit, then the user confirms.
import { Copy, ExternalLink, Images, Loader2, Wand2 } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { markAssistedListed, setSitePrice } from "@/app/(app)/actions/crosslist"
import { useFeeRates } from "@/components/fee-rates"
import { calcSale, feeFor } from "@/lib/profit"
import { FieldLabel, MoneyInput, TextInput } from "@/components/fields"
import type { Marketplace, MarketplaceId } from "@/lib/marketplaces/registry"
import { ExtensionHelp } from "@/components/crosslist/extension-help"
import { copy, listingText, packageText, useListingPhotos, type Draft } from "@/components/crosslist/listing-copy"
import { LiveActions, RowShell, statusChip, useRun } from "@/components/crosslist/listing-status"
import { PhoneKit } from "@/components/crosslist/phone-kit"
import { listWithExtension, useExtension, type ExtListing } from "@/lib/extension"
import { centsToInput, formatCents, toCents } from "@/lib/money"
import { aiCategoryFor, missingFor as siteReadiness } from "@/lib/crosslist/readiness"
import { categoryLevels, readSiteFields } from "@/lib/crosslist/site-fields"
import { SiteFieldsBox } from "@/components/crosslist/site-fields-box"
import type { AiHints } from "@/lib/ai/hints"
import type { Item, Listing } from "@/lib/types"
import { cn } from "@/lib/utils"

/** What this site still needs (row 232): the shared details, then its own fields. */
export const missingFor = (site: MarketplaceId, item: Item, draft: Draft, hints: AiHints | null) =>
  siteReadiness(site, {
    photos: item.photo_urls.length, title: draft.title, description: draft.description, price: draft.price, condition: draft.condition,
    fields: readSiteFields(item.site_fields)[site], aiCategory: aiCategoryFor(site, hints),
  })

const SITE_ONLY = new Set(["Category", "Original price", "Shipping"])

export function StillNeeded({ missing }: { missing: string[] }) {
  const shared = missing.filter((x) => !SITE_ONLY.has(x))
  const own = missing.filter((x) => SITE_ONLY.has(x))
  return (
    <>
      {shared.length > 0 && <p className="text-sm text-loss">Still needed in Listing details: {shared.join(", ")}</p>}
      {own.length > 0 && <p className="text-sm text-loss">Still needed below: {own.join(", ")}</p>}
    </>
  )
}

export function AssistedRow({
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
  const missing = item.status === "inventory" ? missingFor(m.id, item, draft, hints) : undefined
  // This site's own price, if the seller set one (row 335); else the list price.
  const [own, setOwn] = useState(() => centsToInput(item.site_prices?.[m.id] ?? null))
  return (
    <RowShell m={m} status={statusChip(listing, missing)} open={open} onToggle={() => setOpen(!open)} follow={phone?.visible}>
      <AssistedBody item={item} m={m} listing={listing} draft={draft} saveDraft={saveDraft} hints={hints} own={own} setOwn={setOwn} missing={missing} onListed={phone?.onListed} phone={!!phone} />
    </RowShell>
  )
}

/** What a site without an API shows: live-listing actions, or its price and the kit to list it. */
export function AssistedBody({
  item, m, listing, draft, saveDraft, hints, own, setOwn, missing, phone = false, onListed, onAutofill,
}: {
  item: Item
  m: Marketplace
  listing?: Listing
  draft: Draft
  saveDraft: () => Promise<boolean>
  hints: AiHints | null
  /** This site's own price box (empty = the list price). */
  own: string
  setOwn: (v: string) => void
  missing?: string[]
  phone?: boolean
  onListed?: () => void
  /** The desktop lister runs Auto-fill itself (background tab and live status). */
  onAutofill?: () => void
}) {
  const live = listing && ["active", "delist_pending", "error"].includes(listing.status)
  const price = own.trim() ? own : draft.price
  const kit = { item, m, draft: { ...draft, price }, saveDraft, hints }
  return (
    <>
      {!listing && missing && missing.length > 0 && <StillNeeded missing={missing} />}
      {live ? <LiveActions listing={listing} m={m} title={item.title ?? ""} photoUrls={item.photo_urls} /> : item.status !== "inventory" ? null : (
        <>
          <SitePrice item={item} m={m} value={own} onChange={setOwn} listPrice={draft.price} />
          <SiteFieldsBox item={item} m={m} hints={hints} />
          <PackageLine item={item} />
          {phone ? <PhoneKit {...kit} fillWith={() => extListingFor(item, m, kit.draft, hints)} onListed={onListed ?? (() => {})} /> : <ListingKit {...kit} onAutofill={onAutofill} />}
        </>
      )}
    </>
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

/** What the extension gets to fill a site's form: the shared details plus this site's own fields. */
export function extListingFor(item: Item, m: Marketplace, draft: Draft, hints: AiHints | null): ExtListing {
  const all = readSiteFields(item.site_fields)
  const saved = (id: MarketplaceId) => categoryLevels(all[id]?.category)
  // The seller's saved category first, else the AI's, else the extension guesses from the title.
  const path = (id: MarketplaceId, ai: string[] = []) => (saved(id).length ? saved(id) : ai)
  const categoryPaths = {
    mercari: path("mercari", hints?.mercariCategory),
    poshmark: path("poshmark", hints?.poshmarkCategory),
    facebook: path("facebook"),
  }
  return {
    itemId: item.id,
    title: draft.title.trim(),
    description: draft.description,
    priceCents: draft.price ? toCents(draft.price) : null,
    condition: draft.condition || null,
    brand: draft.brand,
    size: draft.size,
    photoUrls: item.photo_urls.slice(0, m.photoLimit),
    categoryPaths: Object.values(categoryPaths).some((p) => p.length) ? categoryPaths : undefined,
    facebookTitle: hints?.facebookTitle || undefined,
    // Extension 0.14.0+: Poshmark's original price, Mercari's shipping and the packed weight for its label.
    originalPriceCents: all.poshmark?.originalPriceCents,
    mercariShipping: all.mercari?.shipping,
    packageWeightOz: item.package_weight_oz == null ? undefined : Number(item.package_weight_oz),
  }
}

function ListingKit({
  item, m, draft, saveDraft, hints, onAutofill,
}: { item: Item; m: Marketplace; draft: Draft; saveDraft: () => Promise<boolean>; hints: AiHints | null; onAutofill?: () => void }) {
  const [url, setUrl] = useState("")
  const [pending, run] = useRun()
  const photos = item.photo_urls.slice(0, m.photoLimit)
  const { files, save } = useListingPhotos(photos, draft.title)
  const ext = useExtension()
  const canAutofill = ext.supports(m.id)

  async function autofill() {
    if (onAutofill) return onAutofill()
    if (!draft.title.trim()) return void toast.error("Add a title first")
    if (!(await saveDraft())) return
    listWithExtension(m.id, extListingFor(item, m, draft, hints))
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
