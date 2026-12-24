import { describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }))
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }))

import { magicLinkToken } from "./signin"

const link = (type: string) => ({
  data: { user: { id: "u1" }, properties: { verification_type: type, hashed_token: `hash-${type}` } },
  error: null,
})

function fakeAdmin(types: string[]) {
  const generateLink = vi.fn()
  for (const t of types) generateLink.mockResolvedValueOnce(link(t))
  const updateUserById = vi.fn().mockResolvedValue({ data: {}, error: null })
  return { admin: { auth: { admin: { generateLink, updateUserById } } } as never, generateLink, updateUserById }
}

describe("magicLinkToken (row 365)", () => {
  it("returns the token straight away for a confirmed user", async () => {
    const f = fakeAdmin(["magiclink"])
    const gen = await magicLinkToken(f.admin, "a@b.test")
    expect(gen.properties.hashed_token).toBe("hash-magiclink")
    expect(f.updateUserById).not.toHaveBeenCalled()
  })

  it("confirms a new user's email and asks again when Supabase hands out a signup token", async () => {
    const f = fakeAdmin(["signup", "magiclink"])
    const gen = await magicLinkToken(f.admin, "new@b.test")
    expect(f.updateUserById).toHaveBeenCalledWith("u1", { email_confirm: true })
    expect(f.generateLink).toHaveBeenCalledTimes(2)
    expect(gen.properties.hashed_token).toBe("hash-magiclink")
  })

  it("throws rather than hand back a token that can't be redeemed", async () => {
    const f = fakeAdmin(["signup", "signup"])
    await expect(magicLinkToken(f.admin, "x@b.test")).rejects.toThrow(/signup token/)
  })
})
