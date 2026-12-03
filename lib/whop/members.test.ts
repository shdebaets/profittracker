import { describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
vi.mock("./access", () => ({ hasCrosslistAccess: vi.fn() }))

import { memberLookup, onlyMembers } from "./members"

describe("memberLookup", () => {
  it("asks once per user per run", async () => {
    const check = vi.fn(async (id: string) => id === "paid")
    const isMember = memberLookup(check)
    expect(await isMember("paid")).toBe(true)
    expect(await isMember("paid")).toBe(true)
    expect(await isMember("unpaid")).toBe(false)
    expect(check).toHaveBeenCalledTimes(2)
  })
  it("treats a failed check as not a member, without throwing", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    const isMember = memberLookup(async () => {
      throw new Error("auth down")
    })
    expect(await isMember("a")).toBe(false)
    err.mockRestore()
  })
})

describe("onlyMembers", () => {
  it("keeps members, drops everyone else, and ignores repeats", async () => {
    const isMember = memberLookup(async (id) => id.startsWith("paid"))
    expect(await onlyMembers(["paid1", "unpaid", "paid2", "paid1"], isMember)).toEqual(["paid1", "paid2"])
  })
  it("returns nobody when there is nobody", async () => {
    expect(await onlyMembers([], async () => true)).toEqual([])
  })
})
