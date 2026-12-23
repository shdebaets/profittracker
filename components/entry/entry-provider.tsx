"use client"

import { DollarSign, Loader2, Package, PackagePlus, Pencil, Share2, Sparkles, X } from "lucide-react"
import { usePathname } from "next/navigation"
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import { loadItem } from "@/app/(app)/actions/items"
import { BottomSheet } from "@/components/bottom-sheet"
import { CrosslistPanel } from "@/components/crosslist/crosslist-panel"
import { CrosslistUpsell } from "@/components/crosslist/crosslist-upsell"
import { isPhone } from "@/lib/extension-status"
import type { Item } from "@/lib/types"
import { cn } from "@/lib/utils"
import { EntryForm, type EntryMode, type Prefill } from "./entry-form"
import { HaulForm } from "./haul-form"
import { ItemDetail } from "./item-detail"
import { useAllPhotos } from "./use-all-photos"
import { clearSheetStore, readSheetStore, writeSheetStore } from "./sheet-storage"

type SheetState =
  | { kind: "none" }
  | { kind: "create"; mode: EntryMode; prefill?: Prefill }
  | { kind: "haul" }
  | { kind: "item"; item: Item }
  | { kind: "sell"; item: Item }
  | { kind: "edit"; item: Item }
  | { kind: "crosslist"; item: Item }

type ItemSheet = Extract<SheetState, { item: Item }>
/** What survives a reload: item sheets keep only the id and refetch the item. */
type StoredSheet =
  | Exclude<SheetState, { kind: "none" } | ItemSheet>
  | { kind: ItemSheet["kind"]; itemId: string }

function toStored(s: Exclude<SheetState, { kind: "none" }>): StoredSheet {
  return "item" in s ? { kind: s.kind, itemId: s.item.id } : s
}

type Ctx = {
  openEntry: (mode?: EntryMode, prefill?: Prefill) => void
  openHaul: () => void
  openItem: (item: Item) => void
  /** Pages hand over their latest items so an open sheet re-renders after a save. */
  syncItems: (items: Item[]) => void
}

const EntryContext = createContext<Ctx | null>(null)

export function useEntry() {
  const ctx = useContext(EntryContext)
  if (!ctx) throw new Error("useEntry must be used inside EntryProvider")
  return ctx
}

/** Keep any open item sheet in step with fresh server data. */
export function useSyncItems(items: Item[]) {
  const { syncItems } = useEntry()
  useEffect(() => syncItems(items), [items, syncItems])
}

export function EntryProvider({
  defaultReturnDays, crosslist, children,
}: {
  defaultReturnDays: number
  /** Has an active membership; without it the Cross-list sheet shows an upsell. */
  crosslist: boolean
  children: React.ReactNode
}) {
  const [state, setState] = useState<SheetState>({ kind: "none" })
  // Keep the last content mounted while the sheet animates closed.
  const [shown, setShown] = useState<Exclude<SheetState, { kind: "none" }> | null>(null)
  const [formKey, setFormKey] = useState(0)
  const [fresh, setFresh] = useState<Map<string, Item>>(new Map())

  // A sheet tucked away while the user visits another page, kept mounted so drafts survive.
  const [minimized, setMinimized] = useState(false)

  // Set once the user opens or closes a sheet, so a slow restore can't override them.
  const touched = useRef(false)

  const show = useCallback((s: Exclude<SheetState, { kind: "none" }>) => {
    touched.current = true
    clearSheetStore()
    setFormKey((k) => k + 1)
    setShown(s)
    setState(s)
    setMinimized(false)
  }, [])
  const close = useCallback(() => {
    touched.current = true
    clearSheetStore()
    setState({ kind: "none" })
    setMinimized(false)
  }, [])
  // The browser's Back button: close an item's details, tuck a form away so its draft survives.
  const onBack = () => {
    if (state.kind === "item") return close()
    touched.current = true
    setState({ kind: "none" })
    setMinimized(true)
  }
  const resume = () => {
    if (!shown) return
    writeSheetStore("minimized", null)
    setState(shown)
    setMinimized(false)
  }

  // Bring back a sheet that was minimised before a full reload (e.g. the eBay sign-in).
  useEffect(() => {
    const saved = readSheetStore<StoredSheet>("minimized")
    if (!saved) return
    const restore = (s: Exclude<SheetState, { kind: "none" }>) => {
      if (touched.current) return
      setShown(s)
      setMinimized(true)
    }
    if ("itemId" in saved) {
      loadItem(saved.itemId).then(
        (item) => (item ? restore({ kind: saved.kind, item }) : clearSheetStore()),
        () => clearSheetStore(),
      )
    } else {
      restore(saved)
    }
  }, [])

  // The sheet lives in the shared layout, so it would sit on top of the next page after a
  // link inside it (e.g. "Connect eBay in Settings"). Minimise it instead of losing it.
  const pathname = usePathname()
  const [lastPath, setLastPath] = useState(pathname)
  if (pathname !== lastPath) {
    setLastPath(pathname)
    if (state.kind !== "none") {
      setState({ kind: "none" })
      // An item's details hold nothing unsaved, so they just close.
      setMinimized(state.kind !== "item")
    }
  }
  useEffect(() => {
    if (minimized && shown) writeSheetStore("minimized", toStored(shown))
  }, [minimized, shown])

  // Cross-listing on a phone means switching to another app, and the phone may drop this page
  // meanwhile. Remember the sheet, so it can be picked up again after a reload (row 292).
  useEffect(() => {
    if (state.kind !== "crosslist" || !isPhone()) return
    const remember = () => writeSheetStore("minimized", document.visibilityState === "hidden" ? toStored(state) : null)
    document.addEventListener("visibilitychange", remember)
    return () => document.removeEventListener("visibilitychange", remember)
  }, [state])

  const ctx = useMemo<Ctx>(
    () => ({
      openEntry: (mode = "sold", prefill) => show({ kind: "create", mode, prefill }),
      openHaul: () => show({ kind: "haul" }),
      openItem: (item) => show({ kind: "item", item }),
      syncItems: (items) => setFresh(new Map(items.map((i) => [i.id, i]))),
    }),
    [show],
  )

  const latest = shown && "item" in shown ? (fresh.get(shown.item.id) ?? shown.item) : null
  const photos = useAllPhotos(latest, formKey)
  const s = shown && "item" in shown ? { ...shown, item: photos.item ?? shown.item } : shown
  let header: { title: string; description: string; icon: React.ReactNode; iconClass: string } = {
    title: "", description: "", icon: null, iconClass: "",
  }
  let body: React.ReactNode = null

  if (s?.kind === "create") {
    header =
      s.mode === "sold"
        ? { title: "Log Resell Sale", description: "Record a completed sale and lock in your net profit", icon: <DollarSign className="size-5 text-profit" />, iconClass: "bg-profit-soft" }
        : { title: "Add to Inventory", description: "Track unsold stock and what you paid", icon: <PackagePlus className="size-5 text-brand" />, iconClass: "bg-brand-soft" }
    body = (
      <EntryForm
        key={formKey} variant="create" initialMode={s.mode} prefill={s.prefill}
        defaultReturnDays={defaultReturnDays} onDone={close}
        onModeChange={(mode) => setShown({ ...s, mode })}
        onHaul={() => show({ kind: "haul" })}
      />
    )
  } else if (s?.kind === "haul") {
    header = { title: "Log a Haul", description: "One receipt, many items: we split the cost for you", icon: <Sparkles className="size-5 text-brand" />, iconClass: "bg-brand-soft" }
    body = <HaulForm key={formKey} defaultReturnDays={defaultReturnDays} onDone={close} />
  } else if (s?.kind === "item") {
    header = {
      title: s.item.title || `Item #${s.item.seq}`,
      description: `#${s.item.seq} · ${s.item.status === "sold" ? "Sold" : s.item.status === "returned" ? "Returned" : "In inventory"}`,
      ...(s.item.status === "sold"
        ? { icon: <DollarSign className="size-5 text-profit" />, iconClass: "bg-profit-soft" }
        : s.item.status === "inventory"
          ? { icon: <Package className="size-5 text-brand" />, iconClass: "bg-brand-soft" }
          : { icon: <Package className="size-5 text-muted-foreground" />, iconClass: "bg-muted" }),
    }
    body = (
      <ItemDetail
        item={s.item} onDone={close}
        onSell={() => show({ kind: "sell", item: s.item })}
        onEdit={() => show({ kind: "edit", item: s.item })}
        onCrosslist={() => show({ kind: "crosslist", item: s.item })}
        canOpenLister={crosslist}
      />
    )
  } else if (s?.kind === "sell") {
    header = { title: "Mark as Sold", description: "Sell some or all units from this lot", icon: <DollarSign className="size-5 text-profit" />, iconClass: "bg-profit-soft" }
    body = <EntryForm key={formKey} variant="sell" item={s.item} defaultReturnDays={defaultReturnDays} onDone={close} />
  } else if (s?.kind === "crosslist") {
    header = { title: "Cross-list", description: s.item.title || `Item #${s.item.seq}`, icon: <Share2 className="size-5 text-brand" />, iconClass: "bg-brand-soft" }
    body = crosslist ? (
      <CrosslistPanel
        key={formKey} item={s.item} active={state.kind === "crosslist"}
        onBack={() => show({ kind: "item", item: s.item })}
      />
    ) : (
      <CrosslistUpsell inSheet />
    )
  } else if (s?.kind === "edit") {
    header = { title: "Edit Entry", description: `#${s.item.seq}`, icon: <Pencil className="size-5 text-muted-foreground" />, iconClass: "bg-muted" }
    body = <EntryForm key={formKey} variant="edit" item={s.item} defaultReturnDays={defaultReturnDays} onDone={close} />
  }

  // These use every photo, so they wait for the links instead of starting without some.
  if (s && s.kind !== "item" && "item" in s && photos.state !== "ready") {
    body =
      photos.state === "loading" ? (
        <p className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading photos…</p>
      ) : (
        <div className="flex flex-col items-center gap-3 py-12 text-sm text-muted-foreground">
          Couldn&apos;t load this item&apos;s photos.
          <button onClick={photos.retry} className="rounded-xl border bg-card px-4 py-2 font-semibold text-foreground">Try again</button>
        </div>
      )
  }

  return (
    <EntryContext.Provider value={ctx}>
      {children}
      <BottomSheet
        open={state.kind !== "none"}
        onOpenChange={(o) => !o && close()}
        onBack={onBack}
        keepMounted={minimized || state.kind !== "none"}
        {...header}
      >
        {body}
      </BottomSheet>
      {minimized && (
        <div className="fixed inset-x-0 bottom-[calc(6rem+env(safe-area-inset-bottom))] z-40 px-4">
          <div className="mx-auto flex max-w-lg items-center gap-2 rounded-2xl border bg-card p-2 shadow-lg">
            <button onClick={resume} className="flex min-w-0 flex-1 items-center gap-3 text-left">
              <span className={cn("grid size-9 shrink-0 place-items-center rounded-xl", header.iconClass)}>{header.icon}</span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-bold">{header.title}</span>
                <span className="block truncate text-xs text-muted-foreground">{header.description || "Tap to pick up where you left off"}</span>
              </span>
            </button>
            <button onClick={close} aria-label="Discard" className="grid size-9 shrink-0 place-items-center rounded-xl text-muted-foreground">
              <X className="size-4" />
            </button>
          </div>
        </div>
      )}
    </EntryContext.Provider>
  )
}
