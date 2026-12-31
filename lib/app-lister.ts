"use client"

// Lists on Poshmark or Mercari from the phone app: opens the site's sell page in a window inside
// FlipLedger, signed in as the member, and runs the Chrome extension's fill-in code there. This file
// plays the part of the extension's background worker. The member always checks and publishes;
// nothing here clicks Publish, and FlipLedger never sees the marketplace password.
import { APP_LISTER_SITES, listingLink, type AppListerSite } from "@/lib/crosslist/app-lister-sites"
import type { ExtListing } from "@/lib/extension"
import { inAppBrowser, type Handle } from "@/lib/native-ebay"

export type AppListResult =
  | { ok: true; url: string }
  /** `filled`: the form was filled in before the window closed, so it may have been published. */
  | { ok: false; error?: string; filled: boolean }

async function toDataUrl(url: string): Promise<string | null> {
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    const blob = await res.blob()
    return await new Promise<string>((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => resolve(String(r.result))
      r.onerror = () => reject(r.error)
      r.readAsDataURL(blob)
    })
  } catch {
    return null // the form then shows fewer photos, and the member adds the rest
  }
}

export async function listInApp(site: AppListerSite, listing: ExtListing): Promise<AppListResult> {
  const iab = inAppBrowser()
  if (!iab) return { ok: false, filled: false, error: "Open this in the FlipLedger app." }
  const { createUrl, name } = APP_LISTER_SITES[site]
  const script = await fetch(`/api/app-lister/${site}`)
  if (!script.ok || script.redirected) return { ok: false, filled: false, error: "Couldn't start. Check your connection and try again." }
  const bundle = await script.text()
  const token = crypto.randomUUID().replaceAll("-", "")
  const photos = Promise.all(listing.photoUrls.map(toDataUrl)).then((all) => all.filter((p) => p !== null))

  let id: string | null = null
  let filled = false
  let settled = false
  const handles: Handle[] = []

  return new Promise<AppListResult>((resolve) => {
    const finish = (r: AppListResult, closeIn = 0) => {
      if (settled) return
      settled = true
      handles.forEach((h) => void h.remove())
      setTimeout(() => {
        if (id) void iab.close({ id }).catch(() => {})
        resolve(r)
      }, closeIn)
    }
    const mine = (e: { id?: string }) => !!id && (!e.id || e.id === id)
    const run = (code: string) => (id ? iab.executeScript({ id, code }).catch(() => {}) : undefined)
    const inject = () => void run(`${bundle}(${JSON.stringify(token)})`)

    async function answer(msg: { type?: string; withPhotos?: boolean; patch?: { state?: string }; url?: unknown; reason?: unknown }) {
      if (msg.type === "GET_JOB") {
        const job = { kind: "list", marketplace: site, title: listing.title, listing: { ...listing, photoUrls: [] }, autoPublish: false, state: filled ? "filled" : "opened" }
        return { job, photos: msg.withPhotos ? await photos : undefined }
      }
      if (msg.type === "UPDATE" && msg.patch?.state === "filled") filled = true
      if (msg.type === "DONE") {
        const url = listingLink(site, msg.url)
        // A moment to read "Done" before the window goes away.
        if (url) finish({ ok: true, url }, 1200)
        else finish({ ok: false, filled: true })
      }
      if (msg.type === "CANCEL") finish({ ok: false, filled: false, error: typeof msg.reason === "string" ? msg.reason.slice(0, 200) : undefined })
      return { ok: true }
    }

    void (async () => {
      try {
        handles.push(
          await iab.addListener("browserPageLoaded", (e) => void (mine(e) && inject())),
          await iab.addListener("messageFromWebview", async (e) => {
            const d = e.detail
            if (!mine(e) || d?.fl !== "lister" || d.token !== token || typeof d.id !== "number") return
            const reply = await answer((d.msg ?? {}) as Parameters<typeof answer>[0])
            void run(`window.__fl_${token}?.(${d.id}, ${JSON.stringify(reply)})`)
          }),
          await iab.addListener("closeEvent", (e) => void (mine(e) && finish({ ok: false, filled }))),
        )
        // Android draws its navigation bar over the window, on top of the panel's buttons. iPhone doesn't.
        const enabledSafeBottomMargin = /Android/.test(navigator.userAgent)
        id = (await iab.openWebView({ url: createUrl, title: name, preventDeeplink: true, enabledSafeBottomMargin })).id
        inject() // in case the page loaded before we knew the window's id; it only starts once a page
      } catch {
        finish({ ok: false, filled, error: `Couldn't open ${name}. Try again.` })
      }
    })()
  })
}
