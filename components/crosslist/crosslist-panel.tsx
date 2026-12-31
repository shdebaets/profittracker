"use client"

// The item sheet's cross-list view: listing details on top, then one expanding row per marketplace.
// Its pieces live in universal-form, ebay-section, assisted-section and listing-status, which the
// desktop lister (/inventory/[id]/list) reuses.
import { ArrowLeft, Unplug } from "lucide-react"
import { useEffect, useState, useSyncExternalStore, useTransition } from "react"
import { toast } from "sonner"
import { delistEverywhere, getEbayStatus, type EbayStatus } from "@/app/(app)/actions/crosslist"
import { readSheetStore, writeSheetStore } from "@/components/entry/sheet-storage"
import { MARKETPLACES, type Marketplace, type MarketplaceId } from "@/lib/marketplaces/registry"
import { useAppLister } from "@/components/crosslist/app-lister-provider"
import { AssistedRow } from "@/components/crosslist/assisted-section"
import { EbayRow } from "@/components/crosslist/ebay-section"
import { UniversalForm, useListingDraft } from "@/components/crosslist/universal-form"
import type { Item } from "@/lib/types"
import { isPhone } from "@/lib/extension-status"
import { isOnSite, nextSite } from "@/lib/crosslist/phone-steps"

const noSubscribe = () => () => {}
const ASSISTED = MARKETPLACES.filter((m) => m.mode === "assisted").map((m) => m.id)

export function CrosslistPanel({ item, active, onBack }: { item: Item; active: boolean; onBack: () => void }) {
  const form = useListingDraft(item)
  const { draft, saveDraft, ai } = form
  const [ebay, setEbay] = useState<EbayStatus | null>(null)
  const [pending, startTransition] = useTransition()

  // Re-check when the sheet is resumed: the user may have just fixed eBay setup in Settings.
  useEffect(() => {
    if (active) getEbayStatus().then(setEbay, () => setEbay(null))
  }, [active])

  const listingFor = (m: Marketplace) => item.listings.find((l) => l.marketplace === m.id)
  const anyLive = item.listings.some((l) => l.status === "active")

  // Phones get one step-by-step site at a time, kept through a reload (row 292).
  const phone = useSyncExternalStore(noSubscribe, isPhone, () => false)
  const [site, setSite] = useState<MarketplaceId | null>(() => {
    const kept = readSheetStore<{ itemId: string; site: MarketplaceId }>("crosslist-site")
    if (kept?.itemId === item.id) return kept.site
    return (item.listings.find((l) => l.status === "delist_pending")?.marketplace as MarketplaceId) ?? null
  })
  const appLister = useAppLister()
  function openSite(id: MarketplaceId | null) {
    setSite(id)
    writeSheetStore("crosslist-site", id && { itemId: item.id, site: id })
  }
  const onSites = MARKETPLACES.filter((m) => isOnSite(item.listings, m.id)).length

  return (
    <div className="flex flex-col gap-4">
      <UniversalForm form={form} />

      <div className="-mb-2 flex items-baseline justify-between gap-2">
        <p className="text-xs font-bold tracking-wider text-muted-foreground uppercase">Marketplaces</p>
        {phone && item.status === "inventory" && <p className="text-xs font-semibold text-muted-foreground">On {onSites} of {MARKETPLACES.length} sites</p>}
      </div>
      {phone && item.status === "inventory" && (
        <p className="text-sm text-muted-foreground">
          {appLister
            ? "eBay lists straight from here. FlipLedger fills in Poshmark and Mercari for you to publish. For the other sites, it gets the photos and text ready and you post it."
            : "eBay lists straight from here. For the other sites, FlipLedger gets the photos and text ready and you post it."}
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
          Only on a computer: filling in {appLister ? "Facebook" : "Mercari, Poshmark and Facebook"} for you, and taking {appLister ? "Mercari, Poshmark and Facebook" : "those"} listings down for you. Both need the FlipLedger extension in Chrome.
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
