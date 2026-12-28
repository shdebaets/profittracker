"use client"

import { usePathname } from "next/navigation"
import { PageTitle } from "@/components/app-header"

// Shown the moment a tab or link is tapped, while the server loads the page (tracker row 288).
// Without this file Next can't prefetch our pages and the old page sits there, frozen, until the
// new one arrives. Keep the titles the same as the pages' own so nothing jumps.
const TITLES: Record<string, [title: string, subtitle: string]> = {
  "/": ["Performance Overview", "Resell revenue, profits & inventory"],
  "/comp": ["Scan to Comp", "Know what it sells for before you buy"],
  "/calculator": ["Profit Calculator", "Know your margin before you buy or list"],
  "/inventory": ["Sales & Inventory", "Loading your items…"],
  "/settings": ["Settings", "Account, tax rates & preferences"],
  "/settings/delete-account": ["Delete account", "This can't be undone"],
  "/settings/fix-sales": ["Fix past sales", "Fill in missing label costs and fees"],
  "/taxes": ["Taxes", "1099-K check, Schedule C and quarterly estimates"],
  "/lots": ["Lots", "What each lot cost and what it's brought back"],
}

const block = "animate-pulse rounded-3xl border bg-card shadow-sm motion-reduce:animate-none"

export default function Loading() {
  const [title, subtitle] = TITLES[usePathname()] ?? []
  return (
    <div data-loading aria-busy="true" className="flex flex-col gap-5">
      <span role="status" className="sr-only">Loading</span>
      {title ? (
        <PageTitle title={title} subtitle={subtitle} />
      ) : (
        <div className="h-14 w-2/3 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" />
      )}
      <div className="h-11 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" />
      <div className={`h-40 ${block}`} />
      <div className={`h-24 ${block}`} />
      <div className={`h-24 ${block}`} />
      <div className={`h-24 ${block}`} />
    </div>
  )
}
