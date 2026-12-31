import { createContext, runInContext } from "node:vm"
import { describe, expect, it } from "vitest"
import { appListerBundle } from "./app-lister-bundle"
import { APP_LISTER_SITES, appListerAllowed, isAppListerSite, listingLink, type AppListerSite } from "./app-lister-sites"
import { marketplace } from "@/lib/marketplaces/registry"

const POSH = "https://poshmark.com/listing/Nike-Hoodie-65a1b2c3d4e5f6a7b8c9d0e1"

describe("app lister access", () => {
  it("is off unless the email is listed", () => {
    expect(appListerAllowed("a@x.com", "")).toBe(false)
    expect(appListerAllowed("a@x.com", "b@x.com")).toBe(false)
    expect(appListerAllowed("", "b@x.com,")).toBe(false)
    expect(appListerAllowed("A@x.com", " b@x.com, a@X.com ")).toBe(true)
    expect(appListerAllowed("anyone@x.com", "*")).toBe(true)
  })
  it("covers Poshmark and Mercari only", () => {
    expect(["poshmark", "mercari", "facebook", "depop", "vinted", "toString"].filter(isAppListerSite)).toEqual(["poshmark", "mercari"])
    for (const id of Object.keys(APP_LISTER_SITES) as AppListerSite[]) expect(APP_LISTER_SITES[id].createUrl).toBe(marketplace(id).sellUrl)
  })
})

describe("listingLink", () => {
  it("keeps a real listing's link, without its query", () => {
    expect(listingLink("poshmark", `${POSH}?utm=1#x`)).toBe(POSH)
    expect(listingLink("mercari", "https://www.mercari.com/us/item/m12345678901/")).toBe("https://www.mercari.com/us/item/m12345678901/")
  })
  it("refuses anything else the page could send", () => {
    for (const u of [null, 5, "", "javascript:alert(1)", POSH.replace("https", "http"), POSH.replace("poshmark.com", "poshmark.com.evil.com"),
      POSH.replace("poshmark.com", "evilposhmark.com"), "https://poshmark.com/closet/me", "https://poshmark.com@evil.com/listing/a-65a1b2c3d4e5f6a7b8c9d0e1"])
      expect(listingLink("poshmark", u)).toBeNull()
    expect(listingLink("mercari", POSH)).toBeNull()
  })
})

describe("the script for the app's window", () => {
  /** Runs it as a page at `hostname` would, and returns the messages the app gets. */
  type Sent = { detail: { token: string; msg: { type: string } } }
  function run(site: AppListerSite, hostname: string, times = 1, bridge: "ios" | "android" | "none" = "ios") {
    const sent: (Sent | string)[] = []
    const page: Record<string, unknown> = {
      location: { hostname, pathname: "/create-listing" }, document: {}, setInterval: () => 0,
      ...(bridge !== "none" && { mobileApp: { postMessage: (m: Sent | string) => void sent.push(m) } }),
      ...(bridge === "android" && { AndroidInterface: {} }),
    }
    page.window = page
    const ctx = createContext(page)
    for (let i = 0; i < times; i++) runInContext(`${appListerBundle(site)}("tok")`, ctx)
    return { sent: sent as Sent[], raw: sent, page, ctx, chrome: page.chrome }
  }
  it("starts only on the marketplace's own site", () => {
    expect(run("poshmark", "poshmark.com").sent.map((m) => [m.detail.token, m.detail.msg.type])).toEqual([["tok", "GET_JOB"]])
    expect(run("mercari", "www.mercari.com").sent).toHaveLength(1)
    for (const [site, host] of [["poshmark", "accounts.google.com"], ["poshmark", "evilposhmark.com"], ["mercari", "poshmark.com"]] as const)
      expect(run(site, host).sent).toEqual([])
  })
  it("starts once a page, and keeps its stand-in for chrome to itself", () => {
    const r = run("poshmark", "poshmark.com", 3)
    expect(r.sent).toHaveLength(1)
    expect(r.chrome).toBeUndefined()
  })
  it("sends text on Android, whose bridge drops objects until the page has loaded", () => {
    const [m] = run("mercari", "www.mercari.com", 1, "android").raw
    expect(typeof m).toBe("string")
    expect(JSON.parse(m as string).detail.msg.type).toBe("GET_JOB")
  })
  it("waits for the app's bridge, then starts when it's called again", () => {
    const r = run("poshmark", "poshmark.com", 1, "none")
    expect(r.page.__flipledgerApp).toBeUndefined()
    r.page.mobileApp = { postMessage: (m: Sent) => void r.raw.push(m) }
    runInContext(`${appListerBundle("poshmark")}("tok")`, r.ctx)
    expect(r.sent).toHaveLength(1)
  })
  it("never uses what a page's content policy can refuse", () => {
    for (const site of ["poshmark", "mercari"] as const) expect(appListerBundle(site)).not.toMatch(/\.innerHTML\s*=|fetch\(dataUrl\)/)
  })
})
