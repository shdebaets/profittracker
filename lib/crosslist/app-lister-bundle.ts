// The Chrome extension's own fill-in code (extension/), packed as one function for the phone app's
// marketplace window. `chrome` inside it is a private stand-in that talks to the app instead of the
// extension's background worker. Read at build time by app/api/app-lister/[site]/route.ts.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { APP_LISTER_SITES, type AppListerSite } from "@/lib/crosslist/app-lister-sites"

const read = (file: string) => readFileSync(join(process.cwd(), "extension", file), "utf8")

/** A function expression taking the window's one-time token. lib/app-lister.ts calls it on each page load. */
export function appListerBundle(site: AppListerSite): string {
  const { host, createUrl } = APP_LISTER_SITES[site]
  return `(function (token) {
  // Sign-in can pass through other sites; only ever run on the marketplace itself.
  if (location.hostname !== ${JSON.stringify(host)} && !location.hostname.endsWith(${JSON.stringify(`.${host}`)})) return
  // Not until the app's message bridge is there: the app calls this again when the page has loaded.
  if (window.__flipledgerApp || !window.mobileApp) return
  window.__flipledgerApp = true
  let last = 0
  const waiting = new Map()
  Object.defineProperty(window, "__fl_" + token, { value: (id, answer) => { waiting.get(id)?.(answer); waiting.delete(id) } })
  const chrome = {
    runtime: {
      sendMessage: (msg) => new Promise((resolve) => {
        const id = ++last
        waiting.set(id, resolve)
        const message = { detail: { fl: "lister", token, id, msg } }
        // Android's bridge takes only text until the page has loaded; an object would arrive empty.
        window.mobileApp.postMessage(window.AndroidInterface ? JSON.stringify(message) : message)
      }),
      onMessage: { addListener() {} },
    },
  }
  globalThis.FL_APP = { createUrl: ${JSON.stringify(createUrl)} }
${["shared.js", "dom.js", `site-${site}.js`, "runner.js"].map(read).join("\n;\n")}
})`
}
