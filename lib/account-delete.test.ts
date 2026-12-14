import type { SupabaseClient } from "@supabase/supabase-js"
import { describe, expect, it } from "vitest"
import { deleteAccountData } from "./account-delete"

function fake(files: string[], opts: { stuck?: boolean; removeError?: Error } = {}) {
  const log: string[] = []
  const admin = {
    storage: {
      from: () => ({
        list: async (prefix: string, { limit }: { limit: number }) => ({
          data: files.filter((f) => f.startsWith(`${prefix}/`)).slice(0, limit).map((f) => ({ name: f.slice(prefix.length + 1) })),
          error: null,
        }),
        remove: async (paths: string[]) => {
          if (opts.removeError) return { data: null, error: opts.removeError }
          if (opts.stuck) return { data: [], error: null }
          log.push(`files:${paths.length}`)
          files = files.filter((f) => !paths.includes(f))
          return { data: paths, error: null }
        },
      }),
    },
    auth: { admin: { deleteUser: async (id: string) => (log.push(`user:${id}`), { error: null }) } },
  } as unknown as SupabaseClient
  return { admin, log, left: () => files }
}

describe("deleteAccountData", () => {
  it("removes every file in pages, only this member's, then the login", async () => {
    const f = fake([...Array.from({ length: 1500 }, (_, i) => `me/${i}.jpg`), "other/1.jpg"])
    expect(await deleteAccountData(f.admin, "me")).toEqual({ files: 1500 })
    expect(f.log).toEqual(["files:1000", "files:500", "user:me"])
    expect(f.left()).toEqual(["other/1.jpg"])
  })

  it("keeps the login when files can't be removed", async () => {
    const failed = fake(["me/1.jpg"], { removeError: new Error("storage down") })
    await expect(deleteAccountData(failed.admin, "me")).rejects.toThrow("storage down")
    expect(failed.log).toEqual([])
    const stuck = fake(["me/1.jpg"], { stuck: true })
    await expect(deleteAccountData(stuck.admin, "me")).rejects.toThrow("Couldn't remove")
    expect(stuck.log).toEqual([])
  })

  it("refuses an empty user id", async () => {
    const f = fake(["me/1.jpg"])
    await expect(deleteAccountData(f.admin, "")).rejects.toThrow()
    expect(f.left()).toEqual(["me/1.jpg"])
  })
})
