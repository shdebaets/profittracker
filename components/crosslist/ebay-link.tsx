"use client"

import { ChevronDown, Link2, Loader2 } from "lucide-react"
import { useState, useTransition } from "react"
import { toast } from "sonner"
import { ebayListingsToLink, linkEbayListing, type LinkChoices } from "@/app/(app)/actions/link-ebay"
import { TextInput } from "@/components/fields"
import { GENERIC_ERROR } from "@/lib/errors"
import { formatCents } from "@/lib/money"
import { cn } from "@/lib/utils"

/** Rows shown before "Show more". */
const PAGE = 8

/** Small copy of an eBay photo for the list (the saved link is the 1600 px one). */
const thumb = (url: string) => url.replace(/\/s-l\d+\./, "/s-l140.")

/**
 * "I already listed it" for eBay (tracker row 295): pick one of the seller's live eBay listings, or
 * paste its link or item number. The item then works like an imported listing.
 */
export function EbayLink({ itemId, username }: { itemId: string; username: string | null }) {
  const [open, setOpen] = useState(false)
  const [found, setFound] = useState<LinkChoices | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState("")
  const [text, setText] = useState("")
  const [shown, setShown] = useState(PAGE)
  const [loading, startLoad] = useTransition()
  const [linking, startLink] = useTransition()
  const [busyId, setBusyId] = useState<string | null>(null)

  function load() {
    setError(null)
    startLoad(async () => {
      const res = await ebayListingsToLink(itemId).catch(() => ({ ok: false as const, error: GENERIC_ERROR }))
      if (res.ok) setFound(res.data)
      else setError(res.error)
    })
  }

  function link(listing: string) {
    setBusyId(listing)
    startLink(async () => {
      try {
        let res = await linkEbayListing(itemId, { listing })
        if (res.ok && !res.data.linked) {
          if (!confirm(`This eBay listing is on "${res.data.movesFrom}" in FlipLedger. Move it to this item? Nothing changes on eBay.`)) return
          res = await linkEbayListing(itemId, { listing, move: true })
        }
        if (!res.ok) return void toast.error(res.error)
        if (!res.data.linked) return
        if (res.data.movedFrom)
          toast.success("Moved to this item.", { description: `"${res.data.movedFrom}" is still in your inventory, with no eBay listing. Delete it if it's a double.`, duration: 10_000 })
        else toast.success("Linked to your eBay listing. FlipLedger tracks it from here.")
      } catch {
        toast.error(GENERIC_ERROR)
      } finally {
        setBusyId(null)
      }
    })
  }

  const needle = q.trim().toLowerCase()
  const matches = (found?.choices ?? []).filter((c) => !needle || c.title.toLowerCase().includes(needle) || c.externalId.includes(needle))
  const account = username ? `your eBay account ${username}` : "your connected eBay account"

  return (
    <div className="rounded-xl border">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          if (!open && !found && !loading) load()
          setOpen(!open)
        }}
        className="flex min-h-12 w-full items-center gap-2 px-3 py-2 text-left"
      >
        <Link2 className="size-4 shrink-0 text-blue-600" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold">I already listed it on eBay</span>
          <span className="block text-xs text-muted-foreground">Link your live listing instead of making a second one</span>
        </span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition", open && "rotate-180")} />
      </button>
      {open && (
        <div className="flex flex-col gap-3 border-t p-3">
          {loading && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Reading your eBay listings…</p>}
          {!loading && error && (
            <div role="alert" className="flex flex-col gap-2 text-sm">
              <p className="text-loss">{error}</p>
              <button type="button" onClick={load} className="h-10 rounded-lg border font-semibold">Try again</button>
            </div>
          )}
          {!loading && found && !found.choices.length && (
            <div className="flex flex-col gap-2 text-sm">
              <p>
                {found.live
                  ? `Every live listing on ${account} is already on an item in FlipLedger.`
                  : `No live listings on ${account}.`}
              </p>
              <button type="button" onClick={load} className="h-10 rounded-lg border font-semibold">Check again</button>
            </div>
          )}
          {!loading && !!found?.choices.length && (
            <>
              <p className="text-sm font-semibold">Which one is it?</p>
              {found.choices.length > PAGE && (
                <TextInput
                  value={q} placeholder="Search your eBay listings" aria-label="Search your eBay listings" className="h-11"
                  onChange={(e) => { setQ(e.target.value); setShown(PAGE) }}
                />
              )}
              <ul className="flex flex-col gap-2">
                {matches.slice(0, shown).map((c) => (
                  <li key={c.externalId}>
                    <button
                      type="button" disabled={linking} onClick={() => link(c.externalId)}
                      className={cn("flex w-full items-center gap-3 rounded-xl border p-2 text-left disabled:opacity-60", c.likely && "border-blue-600/50 bg-blue-600/5")}
                    >
                      {c.photoUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={thumb(c.photoUrl)} alt="" loading="lazy" className="size-12 shrink-0 rounded-lg bg-muted object-cover" />
                      ) : (
                        <span className="size-12 shrink-0 rounded-lg bg-muted" />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 text-sm font-semibold">{c.title}</span>
                        <span className="block text-xs text-muted-foreground">
                          {c.priceCents != null && <b className="font-mono text-foreground">{formatCents(c.priceCents)}</b>}
                          {c.likely && " · Looks like this item"}
                          {c.onItem && ` · On "${c.onItem}" in FlipLedger`}
                        </span>
                      </span>
                      <span className="shrink-0 rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white">
                        {linking && busyId === c.externalId ? <Loader2 className="size-4 animate-spin" /> : c.onItem ? "Move" : "Link"}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {!matches.length && <p className="text-sm text-muted-foreground">No live listing matches that.</p>}
              {matches.length > shown && (
                <button type="button" onClick={() => setShown(shown + 20)} className="text-sm font-semibold text-muted-foreground">
                  Show more ({matches.length - shown})
                </button>
              )}
              {found.more && <p className="text-xs text-muted-foreground">You have more listings than fit here. Paste the link below if yours is missing.</p>}
            </>
          )}
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (text.trim()) link(text)
            }}
          >
            <TextInput
              value={text} onChange={(e) => setText(e.target.value)} className="h-11" autoCapitalize="none" autoCorrect="off"
              placeholder="Or paste its eBay link" aria-label="eBay link or item number"
            />
            <button type="submit" disabled={linking || !text.trim()} className="flex h-11 shrink-0 items-center rounded-xl bg-ink px-4 font-bold text-white disabled:opacity-60">
              {linking && busyId === text ? <Loader2 className="size-4 animate-spin" /> : "Link"}
            </button>
          </form>
        </div>
      )}
    </div>
  )
}
