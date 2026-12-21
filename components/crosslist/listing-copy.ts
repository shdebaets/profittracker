"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"
import { installPlatform } from "@/lib/install"
import { ITEM_CONDITIONS, type ItemCondition } from "@/lib/marketplaces/registry"
import { isPhoneApp, shareInPhoneApp } from "@/lib/phone-app"
import { dimsText, weightText } from "@/lib/marketplaces/ebay/mapping"
import type { Item } from "@/lib/types"

// What a seller needs to post an item by hand: the text to paste and the photos. Shared by the
// computer layout (crosslist-panel.tsx) and the phone one (phone-kit.tsx).

export type Draft = {
  title: string
  description: string
  condition: ItemCondition | ""
  brand: string
  size: string
  price: string
}

/** The full text a seller pastes into a marketplace's description box. */
export function listingText(d: Draft) {
  const facts = [
    d.condition && `Condition: ${ITEM_CONDITIONS.find((c) => c.value === d.condition)?.label}`,
    d.brand && `Brand: ${d.brand}`,
    d.size && `Size: ${d.size}`,
  ].filter(Boolean)
  return [d.description.trim(), facts.join("\n")].filter(Boolean).join("\n\n")
}

/** "2 lb 4 oz · 12 × 9 × 4 in" from the item's saved parcel (row 334), or "" when there's none. */
export function packageText(i: Pick<Item, "package_weight_oz" | "package_length_in" | "package_width_in" | "package_height_in">): string {
  const oz = i.package_weight_oz == null ? null : Number(i.package_weight_oz)
  const sides = [i.package_length_in, i.package_width_in, i.package_height_in].map((n) => (n == null ? null : Number(n)))
  return [
    oz ? weightText(oz) : "",
    sides.every((n) => n) ? dimsText({ lengthIn: sides[0]!, widthIn: sides[1]!, heightIn: sides[2]! }) : "",
  ].filter(Boolean).join(" · ")
}

/** Copies, and says so. False when there was nothing to copy or the browser refused. */
export async function copy(text: string, what: string): Promise<boolean> {
  if (!text) {
    toast.error(`No ${what} to copy yet`)
    return false
  }
  const ok = await navigator.clipboard.writeText(text).then(() => true, () => legacyCopy(text))
  if (ok) toast.success(`${what[0].toUpperCase()}${what.slice(1)} copied`)
  else toast.error("Couldn't copy. Long-press the field instead")
  return ok
}

/** Fallback for browsers/webviews that block the async Clipboard API. */
function legacyCopy(text: string) {
  const ta = document.createElement("textarea")
  ta.value = text
  ta.setAttribute("readonly", "")
  ta.style.cssText = "position:fixed;top:0;left:0;opacity:0"
  // Inside the open sheet, so the dialog's focus trap doesn't block selecting it.
  ;(document.activeElement?.closest("[role=dialog]") ?? document.body).appendChild(ta)
  ta.select()
  ta.setSelectionRange(0, text.length)
  try {
    return document.execCommand("copy")
  } catch {
    return false
  } finally {
    ta.remove()
  }
}

/**
 * The item's photos as files. `files` is null while they load, empty when none could be read.
 * They're fetched up front so the share sheet opens straight from the tap (iOS requires that).
 */
export function useListingPhotos(photos: string[], title: string) {
  const [loaded, setLoaded] = useState<{ key: string; files: File[] } | null>(null)
  const key = photos.join("|")
  // Null again while a changed set of photos loads, so nobody saves the old ones.
  const files = loaded?.key === key ? loaded.files : null
  useEffect(() => {
    let cancelled = false
    Promise.all(
      photos.map(async (u, i) => {
        const b = await (await fetch(u)).blob()
        return new File([b], `photo-${i + 1}.jpg`, { type: b.type || "image/jpeg" })
      }),
    ).then((f) => !cancelled && setLoaded({ key, files: f }), () => !cancelled && setLoaded({ key, files: [] }))
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  /** Share sheet where it can save to the camera roll, downloads elsewhere. False if the seller closed it. */
  async function save(): Promise<boolean> {
    if (!files?.length) return false
    try {
      if (await shareInPhoneApp(files, title)) return true
      // Android's share sheet has no "save to phone", so the browser downloads them instead.
      const android = installPlatform(navigator.userAgent, navigator.maxTouchPoints) === "android"
      if (!android && navigator.canShare?.({ files })) {
        await navigator.share({ files, title })
        return true
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return false
    }
    for (const f of files) {
      const a = document.createElement("a")
      a.href = URL.createObjectURL(f)
      a.download = `${(title || "item").slice(0, 40)}-${f.name}`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
    }
    return true
  }
  return { files, save }
}

/** Where `save` puts photos on this phone, as an instruction. */
export function photoHint() {
  if (isPhoneApp()) return "Pick where to save them in the menu that opens."
  return installPlatform(navigator.userAgent, navigator.maxTouchPoints) === "android"
    ? "They go to your Downloads, and show up in your gallery."
    : "Tap Save Images in the menu that opens."
}
