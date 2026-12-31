"use client"

// The listing details every site shares (title, description, condition, price, brand, size),
// with the unsaved draft kept per tab and "Write it from photos".
import { Loader2, Sparkles } from "lucide-react"
import { useEffect, useState, useTransition } from "react"
import { toast } from "sonner"
import { aiDraftListing } from "@/app/(app)/actions/ai"
import { saveListingDetails } from "@/app/(app)/actions/crosslist"
import { readSheetStore, writeSheetStore } from "@/components/entry/sheet-storage"
import { FieldLabel, MoneyInput, NativeSelect, TextInput } from "@/components/fields"
import type { Draft } from "@/components/crosslist/listing-copy"
import { ITEM_CONDITIONS, type ItemCondition } from "@/lib/marketplaces/registry"
import { centsToInput, toCents } from "@/lib/money"
import { aiHintsFrom, draftSize, readHints, type AiHints } from "@/lib/ai/hints"
import type { Item } from "@/lib/types"

const draftFrom = (i: Item): Draft => ({
  title: i.title ?? "",
  description: i.description ?? "",
  condition: i.condition ?? "",
  brand: i.brand ?? "",
  size: i.size ?? "",
  price: centsToInput(i.list_price_cents),
})

export type ListingDraft = ReturnType<typeof useListingDraft>

/** The draft listing details for one item, and saving them. */
export function useListingDraft(item: Item) {
  // Unsaved edits are kept per tab so a minimised sheet comes back intact after a reload.
  const [draft, setDraft] = useState<Draft>(() => {
    const kept = readSheetStore<{ itemId: string; draft: Draft }>("crosslist-draft")
    return kept?.itemId === item.id ? kept.draft : draftFrom(item)
  })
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
        size: draftSize(d) || cur.size,
        price: d.suggested_price_usd != null ? d.suggested_price_usd.toFixed(2) : cur.price,
      }))
      setAi(aiHintsFrom(d))
      toast.success("Drafted from your photos. Check it, then save.")
    })
  }

  useEffect(() => {
    writeSheetStore("crosslist-draft", dirty ? { itemId: item.id, draft } : null)
  }, [dirty, draft, item.id])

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

  return { draft, set, dirty, saveDraft, ai, aiPending, writeWithAi }
}

/** The "Listing details" card. `wide` puts the boxes side by side on the desktop lister. */
export function UniversalForm({ form, wide = false }: { form: ListingDraft; wide?: boolean }) {
  const { draft, set, dirty, saveDraft, ai, aiPending, writeWithAi } = form
  const [pending, startTransition] = useTransition()
  return (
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
      <div className={wide ? "grid grid-cols-2 gap-3" : "contents"}>
        <div className={wide ? "flex flex-col gap-3" : "contents"}>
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
        </div>
        <div className="grid grid-cols-2 content-start gap-2">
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
            {ai?.sizeNote && !draft.size.trim() && (
              <p className="mt-1 text-xs text-muted-foreground">
                {ai.sizeNote === "unread" ? "The AI couldn't read a size in the photos. Check the tag." : "No size needed for this item."}
              </p>
            )}
          </div>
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
  )
}
