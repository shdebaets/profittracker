"use client"

import { useRouter } from "next/navigation"
import { useEffect } from "react"
import { toast } from "sonner"
import { applyExtensionSaleChecks, extensionDelistQueue, extensionWatchList, syncSales } from "@/app/(app)/actions/crosslist"
import { autoDelistEnabled, checkSalesWithExtension, delistWithExtension, extensionCanAutoDelist } from "@/lib/extension"
import { nextSaleChecks } from "@/lib/crosslist/sale-check-batch"
import { endedListingsMessage } from "@/lib/marketplaces/ebay/history"
import { marketplace } from "@/lib/marketplaces/registry"

const STALE_MS = 5 * 60_000
let lastExtensionCheck = 0

// Where this browser's extension got to in the list of listings to check.
const CURSOR_KEY = "flipledger-sale-check-after"
const readCursor = () => {
  try {
    return localStorage.getItem(CURSOR_KEY)
  } catch {
    return null
  }
}
const saveCursor = (id: string) => {
  try {
    localStorage.setItem(CURSOR_KEY, id)
  } catch {
    // Storage is off: the next run starts from the top again.
  }
}

/**
 * Have the Chrome extension check Mercari listing pages for sales (servers can't read them),
 * and Poshmark too, in case Poshmark ever blocks our server.
 * Returns how many listings changed (sales + confirmed delists); 0 without the extension.
 */
export async function checkExtensionSales(): Promise<number> {
  lastExtensionCheck = Date.now()
  const watch = await extensionWatchList()
  if (!watch.ok || !watch.data.length) return 0
  const batch = nextSaleChecks(watch.data, readCursor())
  const checks = await checkSalesWithExtension(batch)
  if (!checks?.length) return 0
  saveCursor(batch.at(-1)!.listingId)
  const res = await applyExtensionSaleChecks(checks)
  if (!res.ok) {
    toast.error(res.error)
    return 0
  }
  for (const m of res.data.sales) toast.success(`New ${marketplace(m).label} sale recorded`)
  return res.data.sales.length + res.data.delisted
}

const AUTO_DELIST_BATCH = 3
const autoDelistTried = new Set<string>()

/**
 * If the seller opted in, have the extension take down waiting listings, a few at a time.
 * Each is tried once per page load: a failure stays on the delist list for the seller.
 */
async function runAutoDelist() {
  if (!autoDelistEnabled() || !extensionCanAutoDelist()) return
  const queue = await extensionDelistQueue()
  if (!queue.ok) return
  for (const { marketplace: m, ...job } of queue.data.filter((j) => !autoDelistTried.has(j.listingId)).slice(0, AUTO_DELIST_BATCH)) {
    autoDelistTried.add(job.listingId)
    delistWithExtension(m, { ...job, auto: true })
  }
}

/**
 * Pull new sales when the app opens or comes back to the foreground (at most every 5 min):
 * eBay and Poshmark on the server (so this works on phones), Mercari through the Chrome extension.
 */
export function AutoSync() {
  const router = useRouter()
  useEffect(() => {
    let running = false
    async function tick() {
      if (running || document.visibilityState !== "visible") return
      running = true
      try {
        const res = await syncSales(STALE_MS)
        if (res.ok) {
          const { sales, poshmark, ebayEnded } = res.data
          if (sales) toast.success(`${sales} new eBay sale${sales === 1 ? "" : "s"} synced`)
          for (const m of poshmark.sales) toast.success(`New ${marketplace(m).label} sale recorded`)
          if (ebayEnded) toast.info(endedListingsMessage(ebayEnded))
          if (sales || poshmark.sales.length || poshmark.delisted || ebayEnded) router.refresh()
        }
        if (Date.now() - lastExtensionCheck > STALE_MS && (await checkExtensionSales())) router.refresh()
        await runAutoDelist()
      } finally {
        running = false
      }
    }
    void tick()
    document.addEventListener("visibilitychange", tick)
    return () => document.removeEventListener("visibilitychange", tick)
  }, [router])
  return null
}
