"use client"

// eBay (API): we publish and end listings for the user.
import { Loader2, Search } from "lucide-react"
import Link from "next/link"
import { useEffect, useRef, useState, useTransition } from "react"
import { toast } from "sonner"
import { ebayCategories, ebayCategoryDetails, promoteEbayListing, publishEbay, setSiteFields, setSitePrice, type EbayStatus } from "@/app/(app)/actions/crosslist"
import { DimsInput, FieldLabel, MoneyInput, NativeSelect, TextInput, Toggle, WeightInput } from "@/components/fields"
import type { Aspect, CategorySuggestion, ConditionOption } from "@/lib/marketplaces/ebay/adapter"
import { AD_RATE_MAX, AD_RATE_MIN, defaultConditionId, normalizeAdRate, packedDims, packedWeightOz } from "@/lib/marketplaces/ebay/mapping"
import { MARKETPLACES } from "@/lib/marketplaces/registry"
import { EbayLink } from "@/components/crosslist/ebay-link"
import type { Draft } from "@/components/crosslist/listing-copy"
import { missingFor } from "@/components/crosslist/assisted-section"
import { LiveActions, RowShell, statusChip, useRun } from "@/components/crosslist/listing-status"
import { centsToInput, toCents } from "@/lib/money"
import { readSiteFields } from "@/lib/crosslist/site-fields"
import { ebayCategoryQuery, prefillAspects, type AiHints } from "@/lib/ai/hints"
import type { Item, Listing } from "@/lib/types"

export function EbayRow({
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
  const [open, setOpen] = useState(listing?.status === "error")
  // Readiness only once eBay itself is set up; until then the row says what eBay needs.
  const missing = item.status === "inventory" && status?.connected && !status.gaps.length ? missingFor("ebay", item, draft, hints) : undefined
  return (
    <RowShell m={m} status={statusChip(listing, missing)} open={open} onToggle={() => setOpen((o) => !o)}>
      <EbayBody item={item} listing={listing} status={status} draft={draft} saveDraft={saveDraft} hints={hints} />
    </RowShell>
  )
}

/** eBay's section: live-listing actions, or connect / link / list on eBay. */
export function EbayBody({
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
  if (live)
    return (
      <>
        <LiveActions listing={listing} m={m} title={item.title ?? ""} photoUrls={item.photo_urls} />
        {listing.status === "active" && status?.connected && <EbayPromoteLive listing={listing} status={status} />}
      </>
    )
  if (item.status !== "inventory") return null
  if (!status) return <p className="text-sm text-muted-foreground">Checking your eBay connection…</p>
  if (!status.configured) return <p className="text-sm text-muted-foreground">eBay listing isn&apos;t switched on for this app yet (API keys pending).</p>
  if (!status.connected)
    return (
      <>
        <p className="text-sm text-muted-foreground">Connect eBay to list this item, or to link it if you already listed it there.</p>
        <Link replace href="/settings#marketplaces" className="flex h-11 items-center justify-center rounded-xl bg-blue-600 font-bold text-white">
          Connect eBay in Settings
        </Link>
      </>
    )
  return (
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
      // Kept on the item (row 232), so eBay counts as having its category and the form opens on it next time.
      if (savedEbay?.categoryId !== c.id) void setSiteFields(item.id, "ebay", { categoryId: c.id, category: [c.path, c.name].filter(Boolean).join(" › ") })
      setValues((v) => ({
        ...Object.fromEntries(list.map((a) => [a.name, a.name === "Brand" ? draft.brand : a.name === "Size" ? draft.size : ""])),
        // The AI's item specifics, where eBay takes them; what the seller typed still wins.
        ...Object.fromEntries(Object.entries(prefillAspects(list, hints?.specifics ?? [])).filter(([k]) => !(k === "Brand" && draft.brand) && !(k === "Size" && draft.size))),
        ...Object.fromEntries(Object.entries(v).filter(([, x]) => x)),
      }))
    })
  }

  // The category picked last time (site_fields.ebay), opened again with its specifics.
  const savedEbay = readSiteFields(item.site_fields).ebay
  const reopened = useRef(false)
  useEffect(() => {
    if (reopened.current || cat || !savedEbay?.categoryId) return
    reopened.current = true
    const parts = (savedEbay.category ?? "").split(" › ")
    pickCategory({ id: savedEbay.categoryId, name: parts.at(-1) || "Saved category", path: parts.slice(0, -1).join(" › ") })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // With an AI category, ask eBay's Taxonomy suggestions once and pick the top match; the seller can change it.
  const autoCat = useRef<string | null>(null)
  useEffect(() => {
    if (cat || savedEbay?.categoryId || !hints?.category || !draft.title.trim()) return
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
