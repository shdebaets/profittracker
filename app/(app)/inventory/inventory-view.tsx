"use client"

import { Boxes, CheckSquare, CircleDollarSign, Clock, Cloud, Download, Layers, Package, RefreshCw, RotateCcw, Search, Share2, ShoppingBag, Sparkles } from "lucide-react"
import Link from "next/link"
import { OverpricedCheck } from "@/components/overpriced-check"
import { RepricePanel } from "@/components/reprice-panel"
import { UndoReprice } from "@/components/undo-reprice"
import { REPRICE_MAX, toRepriceItem, type LastReprice } from "@/lib/reprice"
import { daysSitting } from "@/lib/stale"
import { useSearchParams } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { PageTitle } from "@/components/app-header"
import { DelistAlerts } from "@/components/crosslist/delist-alerts"
import { useEntry, useSyncItems } from "@/components/entry/entry-provider"
import { ItemCard } from "@/components/item-card"
import { dollars, exportCsv } from "@/lib/csv"
import { daysUntil, inRange, isCustom, periodLabel, RANGE_LABELS, toDateInput, type Period, type Range } from "@/lib/dates"
import { PeriodPicker } from "@/components/period-picker"
import { formatCents } from "@/lib/money"
import { itemSale, salePresetLabel, storeRefundCents, summarize } from "@/lib/profit"
import type { Item } from "@/lib/types"
import { cn } from "@/lib/utils"

const PAGE = 100
type Tab = "all" | "sales" | "stock"
const TIME: { value: Range; label: string }[] = [
  { value: "today", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "all", label: "All" },
]

const itemDate = (i: Item) => (i.status === "sold" ? i.sold_at : i.status === "returned" ? (i.returned_at ?? i.purchased_at) : i.purchased_at)
const isReturnEligible = (i: Item) =>
  i.status === "inventory" && !!i.return_deadline && daysUntil(i.return_deadline) >= 0
export type Chip = "all" | "returns" | "returned" | "unlisted" | "cost" | "stale" | "sync"
const isUnlisted = (i: Item) => i.status === "inventory" && !i.listings.some((l) => l.status === "active")
/** A live listing still waiting for a change (edit once, update everywhere), or one that failed. */
const needsUpdate = (i: Item) =>
  i.status === "inventory" && i.listings.some((l) => l.status === "active" && (l.sync_status === "pending" || l.sync_status === "failed"))

export function InventoryView({
  items, email, initialChip = "all", staleDays = 60, lastReprice = null,
}: { items: Item[]; email?: string; initialChip?: Chip; staleDays?: number; lastReprice?: LastReprice | null }) {
  const { openItem, openHaul, openEntry } = useEntry()
  const [tab, setTab] = useState<Tab>("all")
  const [time, setTime] = useState<Period>("all")
  const [query, setQuery] = useState("")
  const [chip, setChip] = useState<Chip>(initialChip)
  // Multi-select for bulk reprice. Only unsold items can be picked.
  const [page, setPage] = useState({ view: "", shown: PAGE })
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const isStale = (i: Item) => i.status === "inventory" && daysSitting(i) >= staleDays
  useSyncItems(items)

  // The header's Search icon (?search=1): bring the box to the top, above the bottom bar, and focus it.
  // The param is then dropped, so tapping Search again works and Back doesn't jump here.
  const searchBox = useRef<HTMLInputElement>(null)
  const wantsSearch = useSearchParams().get("search") === "1"
  useEffect(() => {
    if (!wantsSearch || !searchBox.current) return
    searchBox.current.focus({ preventScroll: true })
    searchBox.current.closest("label")?.scrollIntoView({ block: "start" })
    window.history.replaceState(null, "", "/inventory")
  }, [wantsSearch])

  const sales = items.filter((i) => i.status === "sold")
  const stock = items.filter((i) => i.status === "inventory")
  const stockValue = stock.reduce((a, i) => a + i.cost_cents * i.quantity, 0)
  const stockUnits = stock.reduce((a, i) => a + i.quantity, 0)

  const byTab = tab === "sales" ? sales : tab === "stock" ? stock : items
  const timeCounts = Object.fromEntries(TIME.map((t) => [t.value, byTab.filter((i) => inRange(itemDate(i), t.value)).length]))
  const customCount = isCustom(time) ? byTab.filter((i) => inRange(itemDate(i), time)).length : undefined
  // Sales tab with a time filter on: totals for that range (same math as the dashboard).
  const rangeSales = tab === "sales" && time !== "all" ? summarize(sales, time) : null
  const returnCount = byTab.filter(isReturnEligible).length
  const returnedItems = items.filter((i) => i.status === "returned")
  const refundPending = returnedItems.filter((i) => !i.store_refund_received_at).reduce((a, i) => a + storeRefundCents(i), 0)
  const refundReceived = returnedItems.filter((i) => i.store_refund_received_at).reduce((a, i) => a + storeRefundCents(i), 0)
  const unlistedCount = byTab.filter(isUnlisted).length
  const noCostCount = byTab.filter((i) => i.cost_unknown).length
  const staleCount = byTab.filter(isStale).length
  const syncCount = byTab.filter(needsUpdate).length

  const q = query.trim().toLowerCase()
  const visible = byTab.filter((i) => {
    if (!inRange(itemDate(i), time)) return false
    if (chip === "returns" && !isReturnEligible(i)) return false
    if (chip === "returned" && i.status !== "returned") return false
    if (chip === "unlisted" && !isUnlisted(i)) return false
    if (chip === "cost" && !i.cost_unknown) return false
    if (chip === "stale" && !isStale(i)) return false
    if (chip === "sync" && !needsUpdate(i)) return false
    if (!q) return true
    return (
      (i.title ?? "").toLowerCase().includes(q) ||
      (i.store ?? "").toLowerCase().includes(q) ||
      String(i.seq) === q.replace("#", "") ||
      String(i.quantity) === q ||
      (i.cost_cents / 100).toFixed(2).includes(q)
    )
  })

  // Cards are drawn a page at a time. Counts, search, totals and the CSV always cover everything.
  const view = JSON.stringify([tab, time, chip, q])
  const shown = page.view === view ? page.shown : PAGE

  // One run takes REPRICE_MAX items, so "Select all" stops there.
  const selectable = visible.filter((i) => i.status === "inventory").slice(0, REPRICE_MAX)
  const picked = items.filter((i) => selected.has(i.id) && i.status === "inventory")
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const stopSelecting = () => {
    setSelecting(false)
    setSelected(new Set())
  }

  function onExport() {
    exportCsv(
      `flipledger-items-${toDateInput(new Date())}.csv`,
      items.map((i) => {
        const s = i.status === "sold" ? itemSale(i) : null
        return {
          number: i.seq,
          title: i.title ?? "",
          status: i.status,
          quantity: i.quantity,
          unit_cost: i.cost_unknown ? "" : dollars(i.cost_cents),
          total_cost: i.cost_unknown ? "" : dollars(i.cost_cents * i.quantity),
          cost_missing: i.cost_unknown ? "yes" : "",
          store: i.store ?? "",
          purchased_at: i.purchased_at,
          sold_at: i.sold_at ?? "",
          platform: i.platform ? salePresetLabel(i) : "",
          unit_sale_price: dollars(i.sale_price_cents),
          buyer_shipping: s ? dollars(i.buyer_shipping_cents) : "",
          revenue: s ? dollars(s.revenue) : "",
          fees: s ? dollars(s.fees) : "",
          label_cost: s ? dollars(s.shipping) : "",
          ad_cost: s ? dollars(s.ads) : "",
          net_profit: s ? dollars(s.net) : "",
          return_deadline: i.return_deadline ?? "",
          link: i.link_url ?? "",
          listed_on: i.listings.filter((l) => l.status === "active").map((l) => l.marketplace).join(" "),
        }
      }),
    )
  }

  return (
    <>
      <PageTitle title="Sales & Inventory" subtitle={`${sales.length} sales · ${stock.length} in inventory`}>
        <button
          onClick={onExport} aria-label="Export CSV"
          className="flex shrink-0 items-center gap-1.5 rounded-2xl bg-profit px-3.5 py-3 font-bold text-white"
        >
          <Download className="size-4" /> CSV
        </button>
      </PageTitle>

      <div className="grid grid-cols-2 gap-3">
        <button onClick={openHaul} className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-brand font-bold text-ink shadow-sm">
          <Sparkles className="size-4" /> Log Haul
        </button>
        <button onClick={() => openEntry("inventory")} className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-ink font-bold text-white shadow-sm">
          <Package className="size-4" /> Add Stock
        </button>
        <Link href="/lots" className="col-span-2 flex h-11 items-center justify-center gap-2 rounded-2xl border bg-card text-sm font-semibold">
          <Layers className="size-4 text-brand" /> Lots &amp; ROI
        </Link>
      </div>

      <div className="flex gap-1 rounded-2xl bg-muted p-1">
        {([
          ["all", `All (${items.length})`, Boxes],
          ["sales", `Sales (${sales.length})`, ShoppingBag],
          ["stock", `Stock (${stock.length})`, Package],
        ] as const).map(([v, label, Icon]) => (
          <button
            key={v} onClick={() => setTab(v)}
            className={cn(
              "flex flex-1 items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-semibold transition",
              tab === v ? (v === "stock" ? "bg-brand text-ink shadow-sm" : "bg-card shadow-sm") : "text-muted-foreground",
            )}
          >
            <Icon className="size-4" /> {label}
          </button>
        ))}
      </div>

      {email && (
        <p className="flex items-center gap-2 rounded-2xl border border-profit/30 bg-profit-soft px-4 py-3 text-sm">
          <Cloud className="size-4 shrink-0 text-profit" />
          <span className="min-w-0 truncate">
            Synced with <b className="font-mono">{email}</b> across devices
          </span>
          <span className="ml-auto size-2 shrink-0 rounded-full bg-profit" />
        </p>
      )}

      <DelistAlerts items={items} />

      {tab !== "sales" && (
        <div className="rounded-3xl border bg-card p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-2 text-xs font-bold tracking-wider whitespace-nowrap text-muted-foreground uppercase">
              <Package className="size-4 shrink-0 text-brand" /> Unsold inventory investment
            </p>
            <span className="shrink-0 rounded-full border border-brand/40 bg-brand-soft px-3 py-1 font-mono text-xs font-bold text-brand">
              {stockUnits} unit{stockUnits === 1 ? "" : "s"} in stock
            </span>
          </div>
          <div className="mt-3 flex items-end justify-between gap-3 border-t pt-3">
            <div className="min-w-0">
              <p className="font-mono text-4xl font-extrabold tracking-tight text-brand">{formatCents(stockValue)}</p>
              <p className="text-sm text-muted-foreground">Capital tied up in unsold merchandise</p>
            </div>
            <div className="shrink-0 text-right font-mono text-xs leading-relaxed text-muted-foreground">
              Items: <b className="text-foreground">{stock.length}</b>
              <br />
              Units: <b className="text-foreground">{stockUnits}</b>
            </div>
          </div>
        </div>
      )}

      <div>
        <p className="mb-2 text-xs font-bold tracking-wider text-muted-foreground uppercase">Filter by time</p>
        <PeriodPicker
          value={time}
          onChange={setTime}
          customCount={customCount}
          presets={TIME.map((t) => ({
            value: t.value,
            label: <>{t.label} <span className="font-mono text-xs text-muted-foreground">({timeCounts[t.value]})</span></>,
          }))}
        />
      </div>

      {rangeSales && (
        <div className="rounded-3xl border border-profit/30 bg-profit-soft/60 p-4 shadow-sm">
          <p suppressHydrationWarning className="text-xs font-bold tracking-wider text-muted-foreground uppercase">
            Sales {isCustom(time) ? periodLabel(time) : RANGE_LABELS[time as Range].toLowerCase()}
          </p>
          <div className="mt-2 grid grid-cols-3 gap-2 font-mono">
            <p><span className="block text-lg font-bold">{rangeSales.salesCount}</span><span className="text-xs text-muted-foreground">sales</span></p>
            <p><span className="block text-lg font-bold">{formatCents(rangeSales.revenue)}</span><span className="text-xs text-muted-foreground">revenue</span></p>
            <p><span className={cn("block text-lg font-bold", rangeSales.net < 0 ? "text-loss" : "text-profit")}>{formatCents(rangeSales.net)}</span><span className="text-xs text-muted-foreground">profit</span></p>
          </div>
        </div>
      )}

      <label className="flex h-12 scroll-mt-4 items-center gap-3 rounded-2xl border bg-card px-4">
        <Search className="size-5 text-muted-foreground" />
        <input
          ref={searchBox} value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name, qty, or cost…"
          className="w-full bg-transparent outline-none placeholder:text-muted-foreground/70"
        />
      </label>

      {/* Wraps instead of scrolling sideways: a hidden-scrollbar row cut off the chips after "Not Listed" (row 327). */}
      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => setChip("all")}
          className={cn("shrink-0 rounded-full px-4 py-2 text-sm font-semibold", chip === "all" ? "bg-ink text-white" : "border bg-card")}
        >
          All Items ({byTab.length})
        </button>
        <button
          onClick={() => setChip("returns")}
          className={cn(
            "flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold",
            chip === "returns" ? "bg-blue-600 text-white" : "border border-blue-200 bg-card text-blue-700",
          )}
        >
          <RotateCcw className="size-4" /> Return Eligible ({returnCount})
        </button>
        {tab === "all" && (returnedItems.length > 0 || chip === "returned") && (
          <button
            onClick={() => setChip("returned")}
            className={cn(
              "flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold",
              chip === "returned" ? "bg-ink text-white" : "border bg-card",
            )}
          >
            <RotateCcw className="size-4" /> Returned ({returnedItems.length})
          </button>
        )}
        {tab !== "sales" && (
          <button
            onClick={() => setChip("unlisted")}
            className={cn(
              "flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold",
              chip === "unlisted" ? "bg-brand text-ink" : "border bg-card",
            )}
          >
            <Share2 className="size-4" /> Not Listed ({unlistedCount})
          </button>
        )}
        {(noCostCount > 0 || chip === "cost") && (
          <button
            onClick={() => setChip("cost")}
            className={cn(
              "flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold",
              chip === "cost" ? "bg-brand text-ink" : "border border-brand/40 bg-card text-brand",
            )}
          >
            <CircleDollarSign className="size-4" /> Needs Cost ({noCostCount})
          </button>
        )}
        {tab !== "sales" && (staleCount > 0 || chip === "stale") && (
          <button
            onClick={() => setChip("stale")}
            className={cn(
              "flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold",
              chip === "stale" ? "bg-loss text-white" : "border border-loss/40 bg-card text-loss",
            )}
          >
            <Clock className="size-4" /> {staleDays}+ Days ({staleCount})
          </button>
        )}
        {tab !== "sales" && (syncCount > 0 || chip === "sync") && (
          <button
            onClick={() => setChip("sync")}
            className={cn(
              "flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold",
              chip === "sync" ? "bg-brand text-ink" : "border border-brand/40 bg-card text-brand",
            )}
          >
            <RefreshCw className="size-4" /> Needs Update ({syncCount})
          </button>
        )}
      </div>

      {tab !== "sales" && chip !== "returned" && (
        <div className="flex items-center gap-2">
          {selecting ? (
            <>
              <span className="flex-1 text-sm font-semibold">{picked.length} selected</span>
              <button
                onClick={() => setSelected(picked.length === selectable.length ? new Set() : new Set(selectable.map((i) => i.id)))}
                className="rounded-xl border bg-card px-3 py-2 text-sm font-semibold"
              >
                {picked.length === selectable.length && selectable.length > 0 ? "Clear" : `Select ${selectable.length === REPRICE_MAX ? "first" : "all"} (${selectable.length})`}
              </button>
              <button onClick={stopSelecting} className="rounded-xl bg-ink px-3 py-2 text-sm font-semibold text-white">Done</button>
            </>
          ) : (
            <button
              onClick={() => setSelecting(true)}
              className="ml-auto flex items-center gap-1.5 rounded-xl border bg-card px-3 py-2 text-sm font-semibold"
            >
              <CheckSquare className="size-4 text-brand" /> Select to reprice
            </button>
          )}
        </div>
      )}

      {chip === "returned" && returnedItems.length > 0 && (
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-2xl border bg-card p-3">
            <p className="text-xs font-semibold text-muted-foreground uppercase">Waiting on refunds</p>
            <p className="font-mono text-lg font-bold text-brand">{formatCents(refundPending)}</p>
          </div>
          <div className="rounded-2xl border bg-card p-3">
            <p className="text-xs font-semibold text-muted-foreground uppercase">Refunded</p>
            <p className="font-mono text-lg font-bold text-profit">{formatCents(refundReceived)}</p>
          </div>
        </div>
      )}

      {tab !== "sales" && chip !== "returned" && <OverpricedCheck items={items} />}
      {tab !== "sales" && chip !== "returned" && !selecting && <UndoReprice last={lastReprice} />}

      {selecting && picked.length > 0 ? (
        <RepricePanel
          className="sticky top-2 z-10 shadow-lg"
          items={picked.map(toRepriceItem)}
          label={`Reprice ${picked.length} selected item${picked.length === 1 ? "" : "s"}`}
          onDone={stopSelecting}
        />
      ) : (
        !selecting && chip === "stale" && visible.length > 0 && (
          <RepricePanel
            items={visible.map(toRepriceItem)}
            label={`These ${visible.length} item${visible.length === 1 ? " has" : "s have"} sat ${staleDays}+ days. Drop the price?`}
          />
        )
      )}

      <div className="flex flex-col gap-3">
        {visible.slice(0, shown).map((i) =>
          selecting && i.status === "inventory" ? (
            <ItemCard key={i.id} item={i} selected={selected.has(i.id)} onOpen={() => toggle(i.id)} />
          ) : (
            <ItemCard key={i.id} item={i} onOpen={() => openItem(i)} />
          ),
        )}
        {visible.length > shown && (
          <button onClick={() => setPage({ view, shown: shown + PAGE })} className="flex h-12 items-center justify-center rounded-2xl border bg-card font-semibold">
            Show more ({(visible.length - shown).toLocaleString("en-US")} left)
          </button>
        )}
        {!visible.length && (
          <div className="rounded-3xl border border-dashed bg-card/50 p-8 text-center text-muted-foreground">
            {items.length ? "Nothing matches these filters." : (
              <>
                No items yet. Tap + to add your first one.
                <Link href="/settings#import" className="mt-2 block text-sm font-semibold text-foreground underline">
                  Coming from another tracker? Import your history
                </Link>
              </>
            )}
          </div>
        )}
      </div>
    </>
  )
}
