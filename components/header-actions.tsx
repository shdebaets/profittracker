"use client"

import { PackagePlus, ScanBarcode, Search, Settings, Truck } from "lucide-react"
import Link from "next/link"
import { useEntry } from "@/components/entry/entry-provider"

const btn = "grid size-10 sm:size-11 place-items-center rounded-2xl border bg-card shadow-sm transition hover:bg-muted active:scale-95"

export function HeaderActions() {
  const { openEntry } = useEntry()
  return (
    <div className="flex gap-1.5 sm:gap-2">
      {/* Phones reach Comp from the bottom bar; five header icons don't fit beside the wordmark at 375px. */}
      <Link href="/comp" aria-label="Scan to comp" className={btn.replace("grid ", "hidden sm:grid ")}>
        <ScanBarcode className="size-5 text-brand" />
      </Link>
      <Link href="/inventory?search=1" aria-label="Search items" className={btn}>
        <Search className="size-5 text-brand" />
      </Link>
      <button onClick={() => openEntry("inventory")} aria-label="Add inventory" className={btn}>
        <PackagePlus className="size-5 text-brand" />
      </button>
      <Link href="/orders" aria-label="Orders" className={btn}>
        <Truck className="size-5 text-brand" />
      </Link>
      <Link href="/settings" aria-label="Settings" className={btn}>
        <Settings className="size-5" />
      </Link>
    </div>
  )
}
