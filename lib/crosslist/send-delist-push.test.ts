import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { SupabaseClient } from "@supabase/supabase-js"

vi.mock("server-only", () => ({}))
const pushToUser = vi.fn()
vi.mock("@/lib/push/send", () => ({ pushToUser: (...a: unknown[]) => pushToUser(...a) }))

import { sendDelistPush } from "./send-delist-push"

const admin = {} as SupabaseClient
const none = { ended: [], needsDelist: [], failed: [] }
let info: ReturnType<typeof vi.spyOn>
let error: ReturnType<typeof vi.spyOn>
const logged = () => JSON.parse(String(info.mock.calls[0][0]).replace("[delist push] ", ""))

beforeEach(() => {
  pushToUser.mockReset()
  info = vi.spyOn(console, "info").mockImplementation(() => {})
  error = vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe("sendDelistPush (row 258)", () => {
  it("sends the push and logs how many devices got it, without the title", async () => {
    pushToUser.mockResolvedValue(2)
    await sendDelistPush(admin, "u1", { itemId: "i1", title: "Vintage Lamp", soldOn: "ebay", outcome: { ...none, needsDelist: ["mercari"] } })
    expect(pushToUser).toHaveBeenCalledWith(admin, "u1", expect.objectContaining({ tag: "delist-i1" }))
    expect(logged()).toEqual({ userId: "u1", itemId: "i1", soldOn: "ebay", ended: [], toDelist: ["mercari"], failed: [], pushNeeded: true, devices: 2 })
    expect(String(info.mock.calls[0][0])).not.toContain("Lamp")
  })
  it("logs a sale whose other listings we ended ourselves, without a push", async () => {
    await sendDelistPush(admin, "u1", { itemId: "i1", soldOn: "poshmark", outcome: { ...none, ended: ["ebay"] } })
    expect(pushToUser).not.toHaveBeenCalled()
    expect(logged()).toMatchObject({ ended: ["ebay"], pushNeeded: false, devices: null })
  })
  it("stays silent when the item wasn't listed anywhere else", async () => {
    await sendDelistPush(admin, "u1", { itemId: "i1", soldOn: "ebay", outcome: none })
    expect(pushToUser).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
  })
  it("never throws, so a failed push can't undo the sale", async () => {
    pushToUser.mockRejectedValue(new Error("db down"))
    await sendDelistPush(admin, "u1", { itemId: "i1", soldOn: "ebay", outcome: { ...none, failed: [{ marketplace: "poshmark", error: "x" }] } })
    expect(error).toHaveBeenCalledWith("delist push failed", expect.any(Error))
    expect(logged()).toMatchObject({ failed: ["poshmark"], pushNeeded: true, devices: null })
  })
})
