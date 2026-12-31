import { beforeEach, describe, expect, it, vi } from "vitest"
import { RepeatedCallbackError, oncePerCode, type OnceStore } from "./once"

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => { throw new Error("not in tests") } }))

function memory() {
  const rows = new Map<string, string | null>()
  const store: OnceStore = {
    claim: async (k) => (rows.has(k) ? false : (rows.set(k, null), true)),
    save: async (k, v) => void rows.set(k, v),
    read: async (k) => rows.get(k) ?? null,
  }
  return { rows, store }
}
const errorCode = (e: unknown) => (e as { code?: string }).code ?? "whop"

describe("oncePerCode", () => {
  beforeEach(() => {
    vi.stubEnv("TOKEN_ENCRYPTION_KEY", "test-key")
    vi.spyOn(console, "log").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  it("gives a repeat of the same link the first outcome without using the code again", async () => {
    const { store, rows } = memory()
    const work = vi.fn(async () => ({ sub: "user_1" }))
    const run = () => oncePerCode("code", "verifier", work, errorCode, store)
    expect(await run()).toEqual({ sub: "user_1" })
    expect(await run()).toEqual({ sub: "user_1" })
    expect(work).toHaveBeenCalledTimes(1)
    expect([...rows.entries()].join()).not.toMatch(/user_1|verifier/)
  })

  it("makes a repeat that arrives early wait for the first", async () => {
    const { store } = memory()
    const work = vi.fn(() => new Promise<string>((r) => setTimeout(() => r("done"), 50)))
    const run = () => oncePerCode("code", "verifier", work, errorCode, store)
    expect(await Promise.all([run(), run()])).toEqual(["done", "done"])
    expect(work).toHaveBeenCalledTimes(1)
  })

  it("repeats the first failure's code", async () => {
    const { store } = memory()
    const fail = () => oncePerCode("code", "verifier", async () => { throw Object.assign(new Error("x"), { code: "whop-email" }) }, errorCode, store)
    await expect(fail()).rejects.toThrow("x")
    await expect(fail()).rejects.toMatchObject({ code: "whop-email" })
    await expect(fail()).rejects.toBeInstanceOf(RepeatedCallbackError)
  })

  it("doesn't share an outcome with another browser's verifier", async () => {
    const { store } = memory()
    await oncePerCode("code", "mine", async () => "mine", errorCode, store)
    expect(await oncePerCode("code", "theirs", async () => "theirs", errorCode, store)).toBe("theirs")
  })

  it("gives up when the first load never finishes", async () => {
    const { store } = memory()
    void oncePerCode("code", "verifier", () => new Promise(() => {}), errorCode, store)
    await expect(oncePerCode("code", "verifier", async () => 1, errorCode, store, 0)).rejects.toMatchObject({ code: "whop" })
  })

  it("still signs in when the store is down", async () => {
    const { store } = memory()
    store.claim = async () => { throw new Error("down") }
    expect(await oncePerCode("code", "verifier", async () => "in", errorCode, store)).toBe("in")
  })
})
