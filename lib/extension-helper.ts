"use client"

// The Chrome Web Store build (0.6.1) was made before the app moved to profit.emoneydeals.com, so
// Chrome only runs it on the old address, and the old address redirects here (tracker row 147).
// This opens a small window on the old address, where that build does run, and passes messages
// between it and this page. /api paths on the old address don't redirect (lib/canonical-host.ts).
// Everything that uses the extension still talks to window.postMessage; see sendToExtension.
import { runsOnThisSite } from "@/lib/extension-status"
import { EXTENSION_HELPER_ORIGIN } from "@/lib/marketplaces/registry"

const APP_SOURCE = "flipledger-app"
const EXT_SOURCE = "flipledger-ext"
const ATTR = "data-flipledger-ext"

let helper: Window | null = null
let ready: { version: string; marketplaces: unknown } | null = null
let closedTimer: ReturnType<typeof setInterval> | undefined
let listening = false

const tellPage = (msg: object) => window.postMessage({ source: EXT_SOURCE, ...msg }, location.origin)

function forget() {
  clearInterval(closedTimer)
  helper = null
  if (!ready) return
  ready = null
  document.documentElement.removeAttribute(ATTR)
  tellPage({ type: "GONE" })
}

/** Hear from the helper window. Also picks it up again after this page reloads: the window keeps saying hello. */
export function listenForHelper() {
  if (listening) return
  listening = true
  window.addEventListener("message", (e) => {
    if (e.origin !== EXTENSION_HELPER_ORIGIN || e.data?.source !== EXT_SOURCE || !e.source) return
    const msg = e.data
    if (msg.type !== "READY") {
      if (e.source === helper) tellPage(msg)
      return
    }
    // A newer extension runs on this page by itself; it needs a reload, not the helper.
    if (ready || typeof msg.version !== "string" || runsOnThisSite(msg.version)) return
    if (document.documentElement.hasAttribute(ATTR)) return
    helper = e.source as Window
    ready = { version: msg.version, marketplaces: msg.marketplaces }
    document.documentElement.setAttribute(ATTR, msg.version)
    tellPage({ type: "READY", ...ready, helper: true })
    clearInterval(closedTimer)
    closedTimer = setInterval(() => helper?.closed !== false && forget(), 500)
  })
}

/** Send to the extension: straight to its script on this page, or through the helper window. */
export function sendToExtension(msg: { type: string } & Record<string, unknown>) {
  if (ready && helper && !helper.closed) {
    if (msg.type === "PING") tellPage({ type: "READY", ...ready, helper: true })
    else helper.postMessage({ source: APP_SOURCE, ...msg }, EXTENSION_HELPER_ORIGIN)
    return
  }
  window.postMessage({ source: APP_SOURCE, ...msg }, location.origin)
}

export type ConnectResult = "connected" | "reload" | "blocked" | "missing"

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Look for the extension again: on this page, then through the helper window. Call it from a click (it may open a window). */
export async function connectExtension(): Promise<ConnectResult> {
  listenForHelper()
  const root = document.documentElement
  let stale = false
  const onStale = (e: MessageEvent) => {
    if (e.source === window && e.data?.source === EXT_SOURCE && e.data.type === "STALE") stale = true
  }
  window.addEventListener("message", onStale)
  sendToExtension({ type: "PING" })
  await wait(300)
  window.removeEventListener("message", onStale)
  if (stale) return "reload"
  if (root.hasAttribute(ATTR)) return "connected"

  const win = window.open(`${EXTENSION_HELPER_ORIGIN}/api/extension-connect`, "flipledger-extension", "popup,width=420,height=300")
  if (!win) return "blocked"
  let newer = false
  const onMsg = (e: MessageEvent) => {
    if (e.origin === EXTENSION_HELPER_ORIGIN && e.source === win && e.data?.type === "READY") newer = runsOnThisSite(String(e.data.version))
  }
  window.addEventListener("message", onMsg)
  try {
    for (let i = 0; i < 40 && !win.closed; i++) {
      await wait(200)
      if (root.hasAttribute(ATTR)) return "connected"
      if (newer) break
    }
  } finally {
    window.removeEventListener("message", onMsg)
  }
  win.close()
  return newer ? "reload" : "missing"
}
