import { describe, expect, it } from "vitest"
import manifest from "@/extension/manifest.json"
import { browserSupport, MIN_CHROME, runsOnThisSite } from "./extension-status"

const win = (tail: string) => `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ${tail}`

describe("browserSupport", () => {
  it("accepts Chrome and the browsers built on it", () => {
    expect(browserSupport(win("Chrome/140.0.0.0 Safari/537.36"))).toBe("ok")
    expect(browserSupport(win("Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0"))).toBe("ok")
    // A Windows laptop with a touch screen is still a computer.
    expect(browserSupport(win("Chrome/140.0.0.0 Safari/537.36"), 10)).toBe("ok")
  })
  it("spots phones and tablets", () => {
    expect(browserSupport("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/140.0 Mobile/15E148 Safari/604.1", 5)).toBe("phone")
    expect(browserSupport("Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36", 5)).toBe("phone")
    expect(browserSupport("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15", 5)).toBe("phone")
  })
  it("spots Safari, Firefox and a Chrome that's too old", () => {
    expect(browserSupport("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15")).toBe("browser")
    expect(browserSupport("Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0")).toBe("browser")
    expect(browserSupport(win("Chrome/109.0.0.0 Safari/537.36"))).toBe("old-chrome")
  })
  it("matches the extension's own minimum", () => {
    expect(String(MIN_CHROME)).toBe(manifest.minimum_chrome_version)
  })
})

describe("runsOnThisSite", () => {
  it("is false only for versions from before the new address", () => {
    expect(runsOnThisSite("0.6.1")).toBe(false)
    expect(runsOnThisSite("0.6.2")).toBe(true)
    expect(runsOnThisSite("0.13.1")).toBe(true)
    expect(runsOnThisSite("1.0")).toBe(true)
  })
})
