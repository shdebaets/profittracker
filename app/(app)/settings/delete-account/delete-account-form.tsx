"use client"

import Link from "next/link"
import { useState, useTransition } from "react"
import { toast } from "sonner"
import { deleteAccount } from "@/app/(app)/actions/account"
import { TextInput } from "@/components/fields"
import { clearThisDevice } from "@/lib/clear-device"

const count = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`

export function DeleteAccountForm({
  items, expenses, liveListings, renewing,
}: { items: number; expenses: number; liveListings: number; renewing: boolean }) {
  const [typed, setTyped] = useState("")
  const [pending, start] = useTransition()
  const ready = typed.trim().toUpperCase() === "DELETE"

  const submit = () =>
    start(async () => {
      const res = await deleteAccount({ confirm: typed }).catch(() => null)
      if (!res) return void toast.error("Can't reach FlipLedger. Check your internet connection and try again.")
      if (!res.ok) return void toast.error(res.error)
      await clearThisDevice()
      // A full page load, so nothing of the old account stays in memory.
      window.location.replace("/login?deleted=1")
    })

  return (
    <>
      <section className="rounded-3xl border border-destructive/40 bg-card p-5 text-sm">
        <p className="font-semibold">We permanently delete:</p>
        <ul className="mt-2 flex list-disc flex-col gap-1 pl-5">
          <li>
            Your {count(items, "item and sale", "items and sales")}, with their photos, lots and receipts.
          </li>
          <li>Your {count(expenses, "expense and mileage entry", "expenses and mileage entries")}, subscriptions and tax records.</li>
          <li>Your eBay connection, listing records, orders, tracked products, settings and leaderboard badges.</li>
          <li>Your FlipLedger login.</li>
        </ul>
        <p className="mt-3 text-muted-foreground">We can&apos;t bring any of it back.</p>
      </section>

      <section className="rounded-3xl border bg-card p-5 text-sm">
        <p className="font-semibold">This doesn&apos;t change:</p>
        <ul className="mt-2 flex list-disc flex-col gap-1 pl-5">
          <li>
            <b>Your Whop membership.</b>{" "}
            {renewing ? (
              <>
                It keeps renewing until you cancel it.{" "}
                <Link href="/crosslister/cancel" className="font-semibold underline app:hidden">Cancel it first</Link>
                <span className="hidden app:inline">Cancel it first on the FlipLedger website.</span>
              </>
            ) : (
              "If you have one that renews, cancel it separately."
            )}
          </li>
          <li>
            <b>Your listings on other sites.</b>{" "}
            {liveListings > 0
              ? `${count(liveListings, "listing is", "listings are")} still live. End them on eBay and the other sites yourself if you don't want them to sell.`
              : "Anything you listed on eBay or another site stays there."}
          </li>
        </ul>
      </section>

      <section className="rounded-3xl border bg-card p-5 text-sm">
        <p className="font-semibold">Save your records first</p>
        <p className="mt-1 text-muted-foreground">
          You may need them for your taxes. Download them from{" "}
          <Link href="/inventory" className="font-semibold text-foreground underline">Sales &amp; Inventory</Link>,{" "}
          <Link href="/expenses" className="font-semibold text-foreground underline">Expenses</Link> and{" "}
          <Link href="/taxes" className="font-semibold text-foreground underline">Taxes</Link>.
        </p>
      </section>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (ready && !pending) submit()
        }}
        className="flex flex-col gap-3 rounded-3xl border bg-card p-5"
      >
        <label htmlFor="confirm-delete" className="text-sm font-semibold">Type DELETE to confirm</label>
        <TextInput
          id="confirm-delete"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          disabled={pending}
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
        />
        <button disabled={!ready || pending} className="h-12 rounded-2xl bg-destructive font-bold text-white disabled:opacity-50">
          {pending ? "Deleting your account…" : "Delete my account"}
        </button>
        <Link href="/settings" className="flex h-11 items-center justify-center text-sm font-semibold text-muted-foreground">
          Keep my account
        </Link>
      </form>
    </>
  )
}
