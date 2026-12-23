"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { saveDiscordSales } from "@/app/(app)/actions/discord"
import { Toggle } from "@/components/fields"
import { SALE_POST_DAILY_CAP } from "@/lib/discord/sale-post"

/** Opt-in posts of new sales to the FlipLedger Discord success channel. Only shown when the webhook is set. */
export function DiscordSales({ on: savedOn, showProfit: savedProfit }: { on: boolean; showProfit: boolean }) {
  const [on, setOn] = useState(savedOn)
  const [showProfit, setShowProfit] = useState(savedProfit)
  const [pending, start] = useTransition()

  function save(next: { on: boolean; showProfit: boolean }) {
    const prev = { on, showProfit }
    setOn(next.on)
    setShowProfit(next.on && next.showProfit)
    start(async () => {
      const res = await saveDiscordSales(next)
      if (!res.ok) {
        setOn(prev.on)
        setShowProfit(prev.showProfit)
        return void toast.error(res.error)
      }
      toast.success(
        !next.on ? "Your sales won't be posted to Discord"
          : !prev.on ? "Your new sales will be posted to the FlipLedger Discord"
          : next.showProfit ? "Profit will show in your posts" : "Profit won't show in your posts",
      )
    })
  }

  return (
    <section id="discord-sales" className="flex scroll-mt-4 flex-col gap-3 rounded-3xl border bg-card p-5 shadow-sm" aria-busy={pending}>
      <label className="flex items-center justify-between gap-3 text-sm">
        <span className="font-semibold">Post my sales to the FlipLedger Discord</span>
        <Toggle checked={on} onChange={(v) => save({ on: v, showProfit })} label="Post my sales to the FlipLedger Discord" />
      </label>
      <p className="-mt-1 text-xs text-muted-foreground">
        Each new sale goes to the success channel with its photo, title, where it sold and the price, under your
        leaderboard name (or &quot;A FlipLedger seller&quot;). Sales from before you turn this on aren&apos;t posted, and at
        most {SALE_POST_DAILY_CAP} a day.
      </p>
      {on && (
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>Show profit</span>
          <Toggle checked={showProfit} onChange={(v) => save({ on: true, showProfit: v })} label="Show profit in Discord posts" />
        </label>
      )}
    </section>
  )
}
