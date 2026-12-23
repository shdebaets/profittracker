"use client"

import { Link2, PackagePlus, RotateCcw, Sparkles, TrendingUp, DollarSign, ChevronDown } from "lucide-react"
import { useEffect, useRef, useState, useTransition } from "react"
import { toast } from "sonner"
import { createItem, markSold, updateItem, type ItemInput } from "@/app/(app)/actions/items"
import { discardPhotos } from "@/app/(app)/actions/photos"
import { customFee, FeePresetGrid } from "@/components/fee-preset-grid"
import { FieldLabel, MoneyInput, QtyPicker, Segmented, TextInput, Toggle } from "@/components/fields"
import { ShippingEstimate } from "@/components/shipping-estimate"
import { addDays, dateInputToIso, saleDateProblem, toDateInput } from "@/lib/dates"
import { centsToInput, formatCents, formatPct, toCents } from "@/lib/money"
import { calcSale, feeFor, feeLabel, presetFor } from "@/lib/profit"
import { useFeeRates } from "@/components/fee-rates"
import type { Item, Platform } from "@/lib/types"
import { marketplace, type MarketplaceId } from "@/lib/marketplaces/registry"
import { cn } from "@/lib/utils"
import { PhotoPicker, type Photo } from "./photo-picker"

export type EntryMode = "sold" | "inventory"

export type Prefill = Partial<{
  title: string
  store: string
  cost: string
  price: string
  qty: number
  buyerShip: string
  labelCost: string
  platform: Platform
  customPct: string
  customFixed: string
}>

type Props =
  | { variant: "create"; initialMode?: EntryMode; prefill?: Prefill; defaultReturnDays: number; onDone: () => void; onModeChange?: (m: EntryMode) => void; onHaul?: () => void }
  | { variant: "edit"; item: Item; defaultReturnDays: number; onDone: () => void }
  | { variant: "sell"; item: Item; defaultReturnDays: number; onDone: () => void }

function initialFromItem(item: Item) {
  const isCustom = item.platform === "custom"
  return {
    title: item.title ?? "",
    link: item.link_url ?? "",
    store: item.store ?? "",
    cost: item.cost_unknown ? "" : centsToInput(item.cost_cents),
    price: centsToInput(item.sale_price_cents),
    qty: item.quantity,
    buyerShip: centsToInput(item.buyer_shipping_cents),
    labelCost: centsToInput(item.label_cost_cents),
    adCost: item.ad_cost_cents ? centsToInput(item.ad_cost_cents) : "",
    salesTax: item.sales_tax_cents ? centsToInput(item.sales_tax_cents) : "",
    platform: (item.platform ?? "cash") as Platform,
    customPct: isCustom && Number(item.fee_pct) ? String(+(Number(item.fee_pct) * 100).toFixed(3)) : "",
    customFixed: isCustom && item.fee_fixed_cents ? centsToInput(item.fee_fixed_cents) : "",
    returnable: item.returnable,
    returnDeadline: item.return_deadline ?? "",
    purchasedAt: toDateInput(new Date(item.purchased_at)),
    // Marking stock sold starts on today; editing a sale starts on its saved day.
    soldAt: toDateInput(item.sold_at ? new Date(item.sold_at) : new Date()),
    photos: item.photo_paths.map((path, i) => ({ path, url: item.photo_urls[i] ?? "" })),
  }
}

export function EntryForm(props: Props) {
  const item = props.variant === "create" ? null : props.item
  const init = item
    ? initialFromItem(item)
    : {
        title: props.variant === "create" ? (props.prefill?.title ?? "") : "",
        link: "",
        store: props.variant === "create" ? (props.prefill?.store ?? "") : "",
        cost: props.variant === "create" ? (props.prefill?.cost ?? "") : "",
        price: props.variant === "create" ? (props.prefill?.price ?? "") : "",
        qty: props.variant === "create" ? (props.prefill?.qty ?? 1) : 1,
        buyerShip: props.variant === "create" ? (props.prefill?.buyerShip ?? "") : "",
        labelCost: props.variant === "create" ? (props.prefill?.labelCost ?? "") : "",
        adCost: "",
        salesTax: "",
        platform: (props.variant === "create" ? props.prefill?.platform : undefined) ?? ("cash" as Platform),
        customPct: props.variant === "create" ? (props.prefill?.customPct ?? "") : "",
        customFixed: props.variant === "create" ? (props.prefill?.customFixed ?? "") : "",
        returnable: false, returnDeadline: "", purchasedAt: toDateInput(new Date()), soldAt: toDateInput(new Date()),
        photos: [] as Photo[],
      }

  const [mode, setModeState] = useState<EntryMode>(
    props.variant === "create" ? (props.initialMode ?? "sold") : props.variant === "sell" ? "sold" : (item!.status === "sold" ? "sold" : "inventory"),
  )
  const [title, setTitle] = useState(init.title)
  // Editing stock: the listing description, so a change reaches every live listing too.
  const editsDescription = props.variant === "edit" && props.item.status === "inventory"
  const [description, setDescription] = useState(item?.description ?? "")
  const [link, setLink] = useState(init.link)
  const [showLink, setShowLink] = useState(!!init.link)
  const [store, setStore] = useState(init.store)
  const [cost, setCost] = useState(init.cost)
  const [price, setPrice] = useState(props.variant === "sell" ? "" : init.price)
  const [qty, setQty] = useState(props.variant === "sell" ? 1 : init.qty)
  const [buyerShip, setBuyerShip] = useState(init.buyerShip)
  const [labelCost, setLabelCost] = useState(init.labelCost)
  const [estimating, setEstimating] = useState(false)
  // Ad / promotion cost for the sale (row 355): typed in dollars, or worked out from an ad rate.
  const [adCost, setAdCost] = useState(init.adCost)
  const [adPct, setAdPct] = useState("")
  const [salesTax, setSalesTax] = useState(init.salesTax)
  const [platform, setPlatformState] = useState<Platform>(init.platform)
  const [customPct, setCustomPct] = useState(init.customPct)
  const [customFixed, setCustomFixed] = useState(init.customFixed)
  // Editing a sale keeps the fee it was saved with (rates change; past sales shouldn't) until the
  // seller picks a fee again.
  const [savedFee, setSavedFee] = useState<{ pct: number; fixedCents: number } | null>(
    props.variant === "edit" && item?.status === "sold" ? { pct: Number(item.fee_pct), fixedCents: item.fee_fixed_cents } : null,
  )
  const setPlatform = (p: Platform) => {
    setSavedFee(null)
    setPlatformState(p)
  }
  const [showMore, setShowMore] = useState(!!(init.buyerShip || init.labelCost || init.adCost || init.salesTax || init.platform !== "cash"))
  const [returnable, setReturnable] = useState(init.returnable)
  const [returnDeadline, setReturnDeadline] = useState(init.returnDeadline)
  const [purchasedAt, setPurchasedAt] = useState(init.purchasedAt)
  // The day it sold (tracker row 270): defaults to today, any past day allowed.
  const [soldAt, setSoldAt] = useState(init.soldAt)
  const [photos, setPhotos] = useState<Photo[]>(init.photos)
  // Photos uploaded in this form but not saved yet; discarded if the sheet closes without saving.
  const unsaved = useRef(new Set<string>())
  // Photos still uploading. Saving warns first, since they won't be part of the item.
  const [uploading, setUploading] = useState(0)
  // Set once the form is saved or gone, so an upload finishing afterwards is discarded.
  const closed = useRef(false)
  useEffect(() => {
    closed.current = false
    const pendingUploads = unsaved.current
    return () => {
      closed.current = true
      if (pendingUploads.size) void discardPhotos([...pendingUploads])
    }
  }, [])
  const liveListings = props.variant === "sell" ? props.item.listings.filter((l) => l.status === "active") : []
  const [soldOn, setSoldOnState] = useState<MarketplaceId | null>(null)
  const setSoldOn = (m: MarketplaceId | null) => {
    setSoldOnState(m)
    if (m) {
      setPlatform(marketplace(m).feePreset)
      setShowMore(true)
    }
  }
  const [pending, startTransition] = useTransition()

  const setMode = (m: EntryMode) => {
    setModeState(m)
    if (props.variant === "create") props.onModeChange?.(m)
  }

  const rates = useFeeRates()
  const preset = presetFor(platform, rates)
  const revenueCents = toCents(price) * Math.max(1, qty) + toCents(buyerShip)
  const fee = savedFee ?? (platform === "custom" ? customFee(customPct, customFixed) : feeFor(platform, revenueCents, rates))
  const feePct = fee.pct
  const feeFixed = fee.fixedCents
  const costCents = toCents(cost)
  const sale = calcSale({
    costCents,
    salePriceCents: toCents(price),
    quantity: qty,
    buyerShippingCents: toCents(buyerShip),
    labelCostCents: toCents(labelCost),
    adCostCents: toCents(adCost),
    feePct,
    feeFixedCents: feeFixed,
  })
  const isSale = mode === "sold"
  const selling = props.variant === "sell"

  function toggleReturn(v: boolean) {
    setReturnable(v)
    if (v && !returnDeadline) setReturnDeadline(addDays(props.defaultReturnDays, new Date(dateInputToIso(purchasedAt))))
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    const saleInput = {
      salePriceCents: toCents(price),
      buyerShippingCents: toCents(buyerShip),
      labelCostCents: toCents(labelCost),
      adCostCents: toCents(adCost),
      salesTaxCents: toCents(salesTax),
      feePct,
      feeFixedCents: feeFixed,
      platform,
    }
    if (isSale && !saleInput.salePriceCents) {
      toast.error("Enter the sale price")
      return
    }
    const soldIso = props.variant === "edit" && props.item.sold_at && soldAt === init.soldAt ? props.item.sold_at : dateInputToIso(soldAt)
    if (isSale) {
      const problem = saleDateProblem(soldAt, props.variant === "sell" ? toDateInput(new Date(props.item.purchased_at)) : purchasedAt)
      if (problem) {
        toast.error(problem)
        return
      }
    }
    if (uploading && !confirm(`${uploading === 1 ? "A photo is" : `${uploading} photos are`} still uploading. Save without ${uploading === 1 ? "it" : "them"}?`)) return
    startTransition(async () => {
      let res
      if (props.variant === "sell") {
        res = await markSold(props.item.id, { quantity: qty, soldOn, ...saleInput, soldAt: soldIso })
        const o = res.ok ? res.outcome : undefined
        if (o && o.remaining === 0) {
          const name = (id: MarketplaceId) => marketplace(id).short
          if (o.ended.length) toast.success(`Ended on ${o.ended.map(name).join(", ")}`)
          if (o.needsDelist.length) toast.warning(`Now delist it on ${o.needsDelist.map(name).join(", ")}`, { duration: 8000 })
          for (const f of o.failed) toast.error(`Couldn't end on ${name(f.marketplace)}: ${f.error}`, { duration: 10000 })
        }
      } else {
        const input: ItemInput = {
          mode,
          title: title || undefined,
          linkUrl: link || undefined,
          store: store || undefined,
          costCents,
          quantity: qty,
          returnable,
          returnDeadline: returnable ? returnDeadline || null : null,
          purchasedAt: item && purchasedAt === init.purchasedAt ? item.purchased_at : dateInputToIso(purchasedAt),
          photoPaths: photos.map((p) => p.path),
          description: editsDescription && mode === "inventory" ? description : undefined,
          // A new inventory item can carry the price it should sell for (Scan to Comp's "I bought it").
          ...(!isSale && props.variant === "create" && toCents(price) > 0 ? { listPriceCents: toCents(price) } : {}),
          sale: isSale
            ? {
                ...saleInput,
                // An unchanged day keeps the original sale timestamp when editing.
                soldAt: soldIso,
              }
            : undefined,
        }
        res = props.variant === "edit" ? await updateItem(props.item.id, input) : await createItem(input)
      }
      if (!res.ok) {
        toast.error(res.error)
        return
      }
      unsaved.current.clear()
      closed.current = true
      toast.success(
        props.variant === "edit" ? "Saved" : isSale ? `Cha-ching! ${formatCents(sale.net)} profit logged` : "Added to inventory",
      )
      props.onDone()
    })
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      {props.variant === "create" && (
        <Segmented
          value={mode}
          onChange={setMode}
          options={[
            { value: "sold", label: <span className={cn("flex items-center gap-1.5", mode === "sold" && "text-profit")}><DollarSign className="size-4 shrink-0" /><span className="leading-tight">Record Sale<span className="block text-xs font-medium opacity-70">(Sold)</span></span></span> },
            { value: "inventory", label: <span className={cn("flex items-center gap-1.5", mode === "inventory" && "text-brand")}><PackagePlus className="size-4 shrink-0" /><span className="leading-tight">Add Inventory<span className="block text-xs font-medium opacity-70">(Unsold)</span></span></span> },
          ]}
        />
      )}

      {props.variant === "create" && mode === "inventory" && props.onHaul && (
        <button
          type="button" onClick={props.onHaul}
          className="flex items-center gap-3 rounded-2xl border border-brand/40 bg-brand-soft p-3 text-left"
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand/20"><Sparkles className="size-4 text-brand" /></span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-bold">Got a receipt for a whole sourcing haul?</span>
            <span className="block truncate text-xs text-muted-foreground">Log a Haul to auto-distribute the lump-sum cost</span>
          </span>
          <span className="rounded-xl bg-brand px-3 py-2 text-sm font-bold text-ink">Log Haul</span>
        </button>
      )}

      {selling ? (
        <div className="rounded-2xl border bg-card p-4">
          <p className="font-semibold">{props.item.title || `Item #${props.item.seq}`}</p>
          <p className="text-sm text-muted-foreground">
            {props.item.cost_unknown ? "Cost not entered yet (edit the item to add it)" : `Cost ${formatCents(props.item.cost_cents)} / unit`} · {props.item.quantity} in stock
          </p>
        </div>
      ) : (
        <>
          <div>
            <div className="mb-2 flex items-center justify-between">
              <FieldLabel htmlFor="title" className="mb-0">Item Title / Description <span className="font-normal text-muted-foreground">(Optional)</span></FieldLabel>
              {!showLink && (
                <button type="button" onClick={() => setShowLink(true)} className="flex items-center gap-1 text-sm font-semibold text-profit">
                  <Link2 className="size-4" /> Track by Link
                </button>
              )}
            </div>
            <TextInput id="title" placeholder="e.g. Vintage Nike Tee, Levi's 501" value={title} onChange={(e) => setTitle(e.target.value)} />
            {showLink && (
              <TextInput className="mt-2" type="url" inputMode="url" placeholder="Paste a listing or tracking link" value={link} onChange={(e) => setLink(e.target.value)} />
            )}
          </div>
          <div>
            <FieldLabel>Photos <span className="font-normal text-muted-foreground">(Optional)</span></FieldLabel>
            <PhotoPicker
              value={photos}
              onChange={(next) => {
                // A fresh upload removed before saving can go right away.
                const removed = photos.filter((p) => !next.some((n) => n.path === p.path) && unsaved.current.has(p.path))
                removed.forEach((p) => unsaved.current.delete(p.path))
                if (removed.length) void discardPhotos(removed.map((p) => p.path))
                setPhotos(next)
              }}
              onUploaded={(added) => {
                if (closed.current) {
                  void discardPhotos(added.map((p) => p.path))
                  return
                }
                added.forEach((p) => unsaved.current.add(p.path))
                setPhotos((ps) => [...ps, ...added])
              }}
              onUploadingChange={setUploading}
            />
          </div>
          {editsDescription && mode === "inventory" && (
            <div>
              <FieldLabel htmlFor="description">Listing Description <span className="font-normal text-muted-foreground">(Optional)</span></FieldLabel>
              <textarea
                id="description" rows={3} value={description} onChange={(e) => setDescription(e.target.value)}
                placeholder="Measurements, flaws, details buyers ask about"
                className="w-full rounded-2xl border bg-muted/60 px-4 py-3 text-base outline-none focus:border-brand focus:bg-card focus:ring-2 focus:ring-brand/20"
              />
              {item!.listings.some((l) => l.status === "active") && (
                <p className="mt-1 text-xs text-muted-foreground">Changes go to your live listings too.</p>
              )}
            </div>
          )}
          <div>
            <FieldLabel htmlFor="cost">Purchase Cost (COG) {qty > 1 && <span className="font-normal text-muted-foreground">per unit</span>}</FieldLabel>
            <MoneyInput id="cost" big value={cost} onChange={setCost} />
            {item?.cost_unknown && !cost && (
              <p className="mt-1 text-xs text-brand">Imported from a marketplace. Enter what you paid so profit is right.</p>
            )}
          </div>
        </>
      )}

      {isSale ? (
        <div>
          <FieldLabel htmlFor="price">Sale Price (Revenue) {qty > 1 && <span className="font-normal text-muted-foreground">per unit</span>}</FieldLabel>
          <MoneyInput id="price" big value={price} onChange={setPrice} autoFocus={selling} />
          <div className="mt-3 flex items-center justify-between gap-3">
            <FieldLabel htmlFor="sold-date" className="mb-0">Date Sold</FieldLabel>
            <TextInput
              id="sold-date" type="date" className="h-11 w-auto px-3 text-[15px]" max={toDateInput(new Date())}
              value={soldAt} onChange={(e) => setSoldAt(e.target.value)}
            />
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-brand/40 bg-brand-soft p-4">
          <p className="font-bold text-brand">Inventory Item</p>
          <p className="text-sm text-muted-foreground">Sale price will be recorded when this item is marked as sold.</p>
          {props.variant === "create" && props.prefill?.price && (
            <div className="mt-3">
              <FieldLabel htmlFor="list-price">Expected sale price</FieldLabel>
              <MoneyInput id="list-price" value={price} onChange={setPrice} />
            </div>
          )}
        </div>
      )}

      {selling && liveListings.length > 0 && (
        <div>
          <FieldLabel>Where did it sell?</FieldLabel>
          <div className="flex flex-wrap gap-2">
            {liveListings.map((l) => (
              <button
                key={l.id} type="button" onClick={() => setSoldOn(l.marketplace)}
                className={cn(
                  "rounded-full px-4 py-2 text-sm font-semibold",
                  soldOn === l.marketplace ? marketplace(l.marketplace).badge : "border bg-card",
                )}
              >
                {marketplace(l.marketplace).label}
              </button>
            ))}
            <button
              type="button" onClick={() => setSoldOn(null)}
              className={cn("rounded-full px-4 py-2 text-sm font-semibold", soldOn === null ? "bg-ink text-white" : "border bg-card")}
            >
              Somewhere else
            </button>
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {qty < props.item.quantity
              ? "Units left stay listed."
              : "We'll take it down on your other marketplaces."}
          </p>
        </div>
      )}

      <QtyPicker
        value={qty}
        onChange={setQty}
        max={selling ? props.item.quantity : undefined}
        label={selling ? "Units sold" : "Quantity"}
      />

      {isSale && (
        <>
          <button
            type="button" onClick={() => setShowMore((v) => !v)}
            className="flex items-center justify-between rounded-2xl border bg-card px-4 py-3 text-sm font-semibold"
          >
            Fees & Shipping
            <span className="flex items-center gap-2 text-muted-foreground">
              {preset.label.split(" ")[0]}
              <ChevronDown className={cn("size-4 transition", showMore && "rotate-180")} />
            </span>
          </button>
          {showMore && (
            <>
              {soldOn === "facebook" && (
                <Segmented
                  value={platform === "facebook" ? "shipped" : "local"}
                  onChange={(v) => setPlatform(v === "shipped" ? "facebook" : "cash")}
                  options={[{ value: "local", label: "FB local pickup" }, { value: "shipped", label: "FB shipped" }]}
                />
              )}
              <FeePresetGrid
                platform={platform} onPlatform={setPlatform}
                customPct={customPct} onCustomPct={(v) => { setSavedFee(null); setCustomPct(v) }}
                customFixed={customFixed} onCustomFixed={(v) => { setSavedFee(null); setCustomFixed(v) }}
                fee={fee}
              />
              {savedFee && (
                <p className="-mt-1 text-xs text-muted-foreground">
                  This sale keeps the fee it was saved with ({feeLabel(savedFee)}). Tap a fee above to change it.
                </p>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <FieldLabel>Buyer paid shipping</FieldLabel>
                  <MoneyInput value={buyerShip} onChange={setBuyerShip} placeholder="0" />
                </div>
                <div>
                  <FieldLabel>Your label cost</FieldLabel>
                  <MoneyInput value={labelCost} onChange={setLabelCost} placeholder="0" />
                </div>
              </div>
              <button type="button" onClick={() => setEstimating((v) => !v)} className="-mt-1 self-start text-sm font-semibold text-brand">
                {estimating ? "Hide the estimate" : "Don't know the label cost? Estimate it"}
              </button>
              {estimating && (
                <div className="rounded-2xl border bg-muted/30 p-3">
                  <ShippingEstimate
                    title={title}
                    onUse={(cents) => {
                      setLabelCost(centsToInput(cents))
                      setEstimating(false)
                    }}
                  />
                </div>
              )}
              <div>
                <FieldLabel htmlFor="adCost">Ad / promotion cost <span className="font-normal text-muted-foreground">(Optional)</span></FieldLabel>
                <div className="grid grid-cols-2 gap-3">
                  <MoneyInput id="adCost" value={adCost} onChange={(v) => { setAdCost(v); setAdPct("") }} placeholder="0" />
                  <div className="relative">
                    <TextInput
                      inputMode="decimal" placeholder="or ad rate" aria-label="Ad rate in percent of the sale"
                      className="pr-8" value={adPct}
                      onChange={(e) => {
                        const v = e.target.value.replace(/[^0-9.]/g, "")
                        setAdPct(v)
                        const pct = Number(v)
                        if (v && Number.isFinite(pct) && pct <= 100) setAdCost(centsToInput(Math.round((revenueCents * pct) / 100)))
                      }}
                    />
                    <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-muted-foreground">%</span>
                  </div>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">What you paid to promote this sale, like eBay Promoted Listings or a Posh/Mercari promote. It comes off your profit.</p>
              </div>
              <div>
                <FieldLabel>Sales tax the marketplace collected <span className="font-normal text-muted-foreground">(Optional)</span></FieldLabel>
                <MoneyInput value={salesTax} onChange={setSalesTax} placeholder="0" />
                <p className="mt-1 text-xs text-muted-foreground">Not your income, but it shows up on your 1099-K. eBay sales fill this in for you.</p>
              </div>
            </>
          )}
        </>
      )}

      {!selling && (
        <div>
          <FieldLabel htmlFor="store">Bought At <span className="font-normal text-muted-foreground">(Optional)</span></FieldLabel>
          <div className="grid grid-cols-2 gap-2">
            <TextInput id="store" placeholder="Store name" value={store} onChange={(e) => setStore(e.target.value)} />
            <TextInput type="date" aria-label="Purchase date" className="px-3 text-[15px]" value={purchasedAt} onChange={(e) => setPurchasedAt(e.target.value)} />
          </div>
          <p className="mt-1 text-xs text-muted-foreground">The date is the day you bought it. It starts on today; tap it to pick an earlier day.</p>
        </div>
      )}

      {isSale && (
        <div className="flex items-center gap-3 rounded-2xl border border-profit/30 bg-profit-soft p-4">
          <TrendingUp className="size-6 shrink-0 text-profit" />
          <div className="min-w-0 flex-1">
            <p className="font-bold text-profit">Estimated Net Profit</p>
            <p className="font-mono text-xs text-muted-foreground">
              {formatCents(sale.revenue)} rev − {formatCents(sale.cog)} cost
              {sale.fees ? ` − ${formatCents(sale.fees)} fees` : ""}
              {sale.shipping ? ` − ${formatCents(sale.shipping)} ship` : ""}
              {sale.ads ? ` − ${formatCents(sale.ads)} ads` : ""}
            </p>
          </div>
          <div className="text-right">
            <p className={cn("font-mono text-xl font-bold", sale.net < 0 ? "text-loss" : "text-profit")}>{formatCents(sale.net)}</p>
            <p className="font-mono text-xs text-muted-foreground">{formatPct(sale.margin)} margin</p>
          </div>
        </div>
      )}

      {!selling && !(props.variant === "edit" && isSale) && (
        <div className="rounded-2xl border bg-card p-4">
          <div className="flex items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted"><RotateCcw className="size-5 text-muted-foreground" /></span>
            <div className="flex-1">
              <p className="font-semibold">Qualifies for Returns</p>
              <p className="text-sm text-muted-foreground">Counts down return window deadline</p>
            </div>
            <Toggle checked={returnable} onChange={toggleReturn} label="Qualifies for returns" />
          </div>
          {returnable && (
            <div className="mt-3 flex items-center justify-between gap-3">
              <span className="text-sm text-muted-foreground">Return by</span>
              <TextInput type="date" className="w-auto" value={returnDeadline} onChange={(e) => setReturnDeadline(e.target.value)} />
            </div>
          )}
        </div>
      )}

      <button
        type="submit" disabled={pending}
        className={cn(
          "flex h-14 items-center justify-center gap-2 rounded-2xl text-lg font-bold shadow-lg transition active:scale-[0.99] disabled:opacity-60",
          isSale ? "bg-profit text-white shadow-profit/25" : "bg-brand text-ink shadow-brand/25",
        )}
      >
        {isSale ? <Sparkles className="size-5" /> : <PackagePlus className="size-5" />}
        {pending
          ? "Saving…"
          : uploading
            ? "Uploading photos…"
            : props.variant === "edit"
              ? "Save changes"
              : selling
                ? "Mark Sold & Cha-Ching!"
                : isSale
                  ? "Log Sale & Cha-Ching!"
                  : "Save to Inventory"}
      </button>
    </form>
  )
}
