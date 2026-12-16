"use client"

import { useEffect } from "react"
import { toast } from "sonner"
import { endListing, markAssistedListed } from "@/app/(app)/actions/crosslist"
import { markListingSynced } from "@/app/(app)/actions/edit"
import { logAssistedOffer } from "@/app/(app)/actions/offers"
import { listedResult } from "@/lib/crosslist/unconfirmed"
import { onExtensionResult, pendingJobs } from "@/lib/extension"
import { marketplace } from "@/lib/marketplaces/registry"

/** Saves what the Chrome extension reports back (listing published, edited, ended, offer sent). */
export function ExtensionBridge() {
  useEffect(
    () =>
      onExtensionResult(async (r) => {
        if (r.type === "ERROR") return void toast.error(r.error)
        const name = marketplace(r.marketplace).short
        if (r.type === "LISTED") {
          const job = pendingJobs.get(r.jobId)
          pendingJobs.delete(r.jobId)
          // Row 307: only a found listing link proves it went up. Older extensions (0.13.2 and before)
          // also report "listed" with no link, e.g. when the tab reached Facebook's "Your listings".
          const found = listedResult(r.url)
          if (!found.save) {
            toast.error(
              `Couldn't confirm it's up on ${name}, so it's not marked listed. If you published it, open the listing, copy its link into Cross-list and tap "I listed it".`,
              { duration: 12000 },
            )
            return
          }
          const res = await markAssistedListed(r.itemId, {
            marketplace: r.marketplace,
            url: found.url,
            priceCents: job?.priceCents ?? null,
          })
          if (res.ok) toast.success(`Listed on ${name}`)
          else toast.error(res.error)
        } else if (r.type === "EDITED") {
          const res = await markListingSynced(r.listingId)
          if (res.ok) toast.success(`Updated on ${name}`)
          else toast.error(res.error)
        } else if (r.type === "OFFERED") {
          // Logged here, on any page, so it counts even if the seller left Settings meanwhile.
          const res = await logAssistedOffer({ listingId: r.listingId, offerCents: r.offerCents })
          if (res.ok) toast.success(`Offer logged on ${name}`)
          else toast.error(res.error)
        } else {
          const res = await endListing(r.listingId, { manual: true })
          if (res.ok) toast.success(`Ended on ${name}`)
          else toast.error(res.error)
        }
      }),
    [],
  )
  return null
}
