"use client"

import { Link2 } from "lucide-react"
import { useRouter } from "next/navigation"
import { useState } from "react"
import { toast } from "sonner"
import { finishAppEbayConnect, startAppEbayConnect } from "@/app/(app)/actions/crosslist"
import { GENERIC_ERROR } from "@/lib/errors"
import { hasAuthWindow, openAuthWindow } from "@/lib/phone-app"
import { cn } from "@/lib/utils"

/** Connect or reconnect eBay. In the phone app, eBay's sign-in runs in the secure sign-in window. */
export function EbayConnectLink({ label, configured = true, className }: { label: string; configured?: boolean; className?: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)

  async function connectFromApp() {
    setBusy(true)
    try {
      const start = await startAppEbayConnect()
      if (!start.ok) return void toast.error(start.error)
      const back = await openAuthWindow(start.data.url)
      if (!back) return
      const code = back.get("code")
      const state = back.get("state")
      const status = code && state ? await finishAppEbayConnect({ code, state }) : "declined"
      // Same landing as the web callback: Settings shows the message and offers past sales.
      router.push(`/settings?ebay=${status}`)
    } catch (e) {
      console.error("[app eBay connect]", e)
      toast.error(GENERIC_ERROR)
    } finally {
      setBusy(false)
    }
  }

  return (
    <a
      href={configured ? "/api/marketplaces/ebay/connect" : undefined}
      aria-disabled={!configured || busy}
      onClick={(e) => {
        if (!configured) {
          e.preventDefault()
          toast.error("eBay API keys aren't set up for this app yet")
        } else if (hasAuthWindow()) {
          e.preventDefault()
          if (!busy) void connectFromApp()
        }
      }}
      className={cn(
        "flex h-11 items-center justify-center gap-1.5 rounded-xl bg-blue-600 font-bold text-white aria-disabled:opacity-50",
        className,
      )}
    >
      <Link2 className="size-4" /> {label}
    </a>
  )
}
