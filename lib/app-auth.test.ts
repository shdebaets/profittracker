import { beforeAll, describe, expect, it } from "vitest"
import { appReturnUrl, isAppEbayState, openEbayState, openSignIn, sealEbayState, sealSignIn } from "./app-auth"
import { challengeFor } from "./whop/oauth"

beforeAll(() => {
  process.env.TOKEN_ENCRYPTION_KEY = "test-key"
})

describe("phone app sign-in code", () => {
  const challenge = challengeFor("the-verifier")
  it("opens only with the verifier that started it", () => {
    const code = sealSignIn("hash", challenge)
    expect(openSignIn(code, "the-verifier")).toBe("hash")
    expect(openSignIn(code, "someone-else")).toBeNull()
  })
  it("expires after two minutes and rejects junk", () => {
    const code = sealSignIn("hash", challenge, 0)
    expect(openSignIn(code, "the-verifier", 119_000)).toBe("hash")
    expect(openSignIn(code, "the-verifier", 121_000)).toBeNull()
    expect(openSignIn("nope", "the-verifier")).toBeNull()
  })
  it("never opens as the other kind", () => {
    expect(openEbayState(sealSignIn("hash", challenge))).toBeNull()
    expect(openSignIn(sealEbayState("u1"), "the-verifier")).toBeNull()
  })
})

describe("phone app eBay state", () => {
  it("names the member who started it, for ten minutes", () => {
    const state = sealEbayState("u1", 0)
    expect(isAppEbayState(state)).toBe(true)
    expect(openEbayState(state, 599_000)).toBe("u1")
    expect(openEbayState(state, 601_000)).toBeNull()
  })
  it("leaves web states alone", () => {
    expect(isAppEbayState("pJ3kq_random-state")).toBe(false)
    expect(isAppEbayState(null)).toBe(false)
  })
})

it("builds the app's return address", () => {
  const url = new URL(appReturnUrl("ebay", { code: "v^1.1#i^1", state: "s" }))
  expect(url.protocol).toBe("com.emoneydeals.flipledger:")
  expect(url.searchParams.get("code")).toBe("v^1.1#i^1")
})
