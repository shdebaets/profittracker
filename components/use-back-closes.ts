"use client"

import { useEffect, useEffectEvent, useRef } from "react"

// The browser's Back button closes an open sheet instead of leaving the page (tracker row 288).
// Opening a sheet adds a history entry for the same URL; Back lands on the page's own entry and we
// close the sheet. Those Back steps never change the page, so they are kept from Next's router
// (stopImmediatePropagation in the capture phase), which would otherwise re-render the page from its cache.
//
// Links inside a sheet must use <Link replace>: the new page then takes the place of the extra entry, so Back
// returns to the page under the sheet.

const FLAG = "flSheet"
/** Only one sheet at a time owns the extra entry. */
let owner: symbol | null = null

const onSheetEntry = () => Boolean((window.history.state as Record<string, unknown> | null)?.[FLAG])

export function useBackCloses(open: boolean, onBack: () => void) {
  const id = useRef<symbol | null>(null)
  /** Page URL when the sheet opened; a different one means a link moved on and the entry isn't ours to undo. */
  const href = useRef<string | null>(null)
  /** Our own history.back() after the sheet was closed on screen: ignore the event it causes. */
  const undoing = useRef(false)
  const back = useEffectEvent(onBack)

  useEffect(() => {
    if (open && !id.current && owner === null) {
      owner = id.current = Symbol()
      href.current = window.location.href
      // After a reload with a sheet open the extra entry is already there.
      if (!onSheetEntry()) window.history.pushState({ [FLAG]: true }, "")
    } else if (!open && id.current) {
      owner = id.current = null
      if (window.location.href === href.current) {
        undoing.current = true
        window.history.back()
      }
      href.current = null
    }
  }, [open])

  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      if (undoing.current) {
        undoing.current = false
        e.stopImmediatePropagation()
      } else if (id.current && window.location.href === href.current && !onSheetEntry()) {
        owner = id.current = href.current = null
        e.stopImmediatePropagation()
        back()
      }
    }
    window.addEventListener("popstate", onPop, true)
    return () => {
      window.removeEventListener("popstate", onPop, true)
      if (id.current && owner === id.current) owner = null
      id.current = null
    }
  }, [])
}
