"use client"

// One marketplace's own fields (row 232): its category, Poshmark's original price, Mercari's shipping.
// Each box saves when it loses focus (setSiteFields). The extension fills them in on the site.
import { useState } from "react"
import { toast } from "sonner"
import { setSiteFields } from "@/app/(app)/actions/crosslist"
import { FieldLabel, MoneyInput, NativeSelect, TextInput } from "@/components/fields"
import type { Marketplace } from "@/lib/marketplaces/registry"
import { centsToInput, toCents } from "@/lib/money"
import { aiCategoryFor } from "@/lib/crosslist/readiness"
import { readSiteFields, type MercariShipping, type SiteFieldsPatch } from "@/lib/crosslist/site-fields"
import type { AiHints } from "@/lib/ai/hints"
import type { Item } from "@/lib/types"

const EXAMPLE: Partial<Record<string, string>> = {
  mercari: "Men > Tops > Hoodies",
  poshmark: "Men > Shirts > Sweatshirts & Hoodies",
  facebook: "Clothing & Shoes > Men's Clothing",
  depop: "Menswear > Tops > Hoodies",
  vinted: "Men > Clothing > Hoodies",
}

const SHIPPING: { value: string; label: string }[] = [
  { value: "buyer|prepaid", label: "Buyer pays · Mercari prepaid label" },
  { value: "seller|prepaid", label: "You pay (free shipping) · Mercari prepaid label" },
  { value: "buyer|own", label: "Buyer pays · you ship on your own" },
  { value: "seller|own", label: "You pay · you ship on your own" },
]

export function SiteFieldsBox({ item, m, hints }: { item: Item; m: Marketplace; hints: AiHints | null }) {
  const saved = readSiteFields(item.site_fields)[m.id] ?? {}
  const ai = aiCategoryFor(m.id, hints)
  const [category, setCategory] = useState(saved.category ?? "")
  const [original, setOriginal] = useState(centsToInput(saved.originalPriceCents ?? null))
  const [shipping, setShipping] = useState(saved.shipping ? `${saved.shipping.payer}|${saved.shipping.method}` : "")

  async function save(patch: SiteFieldsPatch, what: string) {
    const res = await setSiteFields(item.id, m.id, patch)
    if (!res.ok) toast.error(res.error)
    else toast.success(`${m.short} ${what} saved`)
  }

  return (
    <div className="flex flex-col gap-3">
      <div>
        <FieldLabel htmlFor={`site-cat-${m.id}`}>Category on {m.short}</FieldLabel>
        <TextInput
          id={`site-cat-${m.id}`} value={category} onChange={(e) => setCategory(e.target.value)}
          onBlur={() => category.trim() !== (saved.category ?? "") && save({ category: category.trim() || null }, "category")}
          placeholder={ai.length ? ai.join(" > ") : `e.g. ${EXAMPLE[m.id] ?? "Men > Tops"}`}
        />
        <p className="mt-1 text-xs text-muted-foreground">
          {ai.length && !category.trim()
            ? `Empty uses the one from "Write it from photos" (${ai.join(" > ")}). `
            : `The menu texts on ${m.short}, top level first, with > between them. `}
          {m.extension ? "The extension picks it on the site." : "Copy it when you list."}
        </p>
      </div>
      {m.id === "poshmark" && (
        <div onBlur={() => toCents(original) !== (saved.originalPriceCents ?? 0) && save({ originalPriceCents: toCents(original) || null }, "original price")}>
          <FieldLabel htmlFor="site-original">Original price on Posh</FieldLabel>
          <MoneyInput id="site-original" value={original} onChange={setOriginal} />
          <p className="mt-1 text-xs text-muted-foreground">What it cost new. Poshmark asks for it on every listing.</p>
        </div>
      )}
      {m.id === "mercari" && (
        <div>
          <FieldLabel htmlFor="site-ship">Shipping on Mercari</FieldLabel>
          <NativeSelect
            id="site-ship" value={shipping}
            onChange={(e) => {
              setShipping(e.target.value)
              const [payer, method] = e.target.value.split("|") as [MercariShipping["payer"], MercariShipping["method"]]
              void save({ shipping: e.target.value ? { payer, method } : null }, "shipping")
            }}
          >
            <option value="">Choose…</option>
            {SHIPPING.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </NativeSelect>
          <p className="mt-1 text-xs text-muted-foreground">
            A prepaid label uses the packed weight from your eBay listing when there is one. Shipping on your own: you enter the price on Mercari.
          </p>
        </div>
      )}
    </div>
  )
}
