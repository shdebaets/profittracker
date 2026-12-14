// Why FlipLedger can't reach its Chrome extension (tracker row 147). Pure, so the rules are unit tested.
import { installPlatform } from "@/lib/install"

/** Oldest Chrome the extension runs in (`minimum_chrome_version` in extension/manifest.json). */
export const MIN_CHROME = 116

export type BrowserSupport = "ok" | "phone" | "browser" | "old-chrome"

/** Whether this device can run the extension at all. Edge, Brave and Opera count: they install from the Chrome Web Store. */
export function browserSupport(ua: string, maxTouchPoints = 0): BrowserSupport {
  if (installPlatform(ua, maxTouchPoints) !== "desktop" || /\bMobile\b/.test(ua)) return "phone"
  const chrome = /\bChrom(?:e|ium)\/(\d+)/.exec(ua)
  if (!chrome) return "browser"
  return Number(chrome[1]) < MIN_CHROME ? "old-chrome" : "ok"
}

/** This device is a phone or tablet. Browser only. */
export const isPhone = () => browserSupport(navigator.userAgent, navigator.maxTouchPoints) === "phone"

/** The extension has run on profit.emoneydeals.com since 0.6.2. Older ones only run on the old address. */
export function runsOnThisSite(version: string) {
  const [major = 0, minor = 0, patch = 0] = version.split(".").map(Number)
  return major > 0 || minor > 6 || (minor === 6 && patch >= 2)
}
