// Whop's return link can be loaded twice for one sign-in. On an Android phone that also has the
// FlipLedger web app installed, Chrome starts loading the link in the sign-in window and then hands
// the same link to the web app, which loads it again. Whop's code works once, so the second load
// failed with "invalid_grant" and that failure is what the app showed (Dec 29 2026). So the first
// load's outcome is kept for two minutes and a repeat of the same link gets the same outcome.
import "server-only"
import { createHash } from "node:crypto"
import { decrypt, encrypt } from "@/lib/crypto"
import { createAdminClient } from "@/lib/supabase/admin"

const PREFIX = "whop-code:"
const KEEP_MS = 2 * 60_000
const WAIT_MS = 15_000
const POLL_MS = 250

export type OnceStore = {
  /** True when this call is the first for `key`; false when another one already claimed it. */
  claim(key: string): Promise<boolean>
  save(key: string, value: string): Promise<void>
  /** The saved value, or null while the first load is still working. */
  read(key: string): Promise<string | null>
}

type Outcome<T> = { ok: T } | { error: string }

/** The same link was already used, and that attempt failed (its own request logged why). */
export class RepeatedCallbackError extends Error {
  constructor(readonly code: string) {
    super(`Repeat of a Whop callback that failed: ${code}`)
    this.name = "RepeatedCallbackError"
  }
}

/** Rows live in comp_cache: service role only, so members can't read them. Values are encrypted. */
const dbStore: OnceStore = {
  async claim(key) {
    const db = createAdminClient().from("comp_cache")
    const old = new Date(Date.now() - KEEP_MS).toISOString()
    await db.delete().like("key", `${PREFIX}%`).lt("fetched_at", old)
    const { error } = await createAdminClient().from("comp_cache").insert({ key, payload: {} })
    if (error?.code === "23505") return false
    if (error) throw error
    return true
  },
  async save(key, value) {
    const { error } = await createAdminClient().from("comp_cache").update({ payload: { value } }).eq("key", key)
    if (error) throw error
  },
  async read(key) {
    const { data, error } = await createAdminClient().from("comp_cache").select("payload").eq("key", key).maybeSingle()
    if (error) throw error
    return (data?.payload as { value?: string } | undefined)?.value ?? null
  },
}

/**
 * Runs `work` for the first load of a Whop callback; a repeat waits for that outcome and returns it.
 * The key includes the PKCE verifier (from the httpOnly cookie), so the link alone gets nothing.
 */
export async function oncePerCode<T>(
  code: string,
  verifier: string,
  work: () => Promise<T>,
  errorCode: (e: unknown) => string,
  store: OnceStore = dbStore,
  waitMs = WAIT_MS,
): Promise<T> {
  const key = PREFIX + createHash("sha256").update(`${verifier}.${code}`).digest("base64url")
  let first = true
  try {
    first = await store.claim(key)
  } catch (e) {
    console.error("[whop sign-in] couldn't check for a repeat", e) // sign in anyway, as before
    return work()
  }

  if (first) {
    const save = (o: Outcome<T>) =>
      store.save(key, encrypt(JSON.stringify(o))).catch((e) => console.error("[whop sign-in] couldn't save the outcome", e))
    try {
      const ok = await work()
      await save({ ok })
      return ok
    } catch (e) {
      await save({ error: errorCode(e) })
      throw e
    }
  }

  for (const until = Date.now() + waitMs; ; ) {
    const saved = await store.read(key)
    if (saved) {
      const outcome = JSON.parse(decrypt(saved)) as Outcome<T>
      console.log("[whop sign-in] repeated callback", { ok: "ok" in outcome })
      if ("ok" in outcome) return outcome.ok
      throw new RepeatedCallbackError(outcome.error)
    }
    if (Date.now() >= until) throw new RepeatedCallbackError("whop")
    await new Promise((r) => setTimeout(r, POLL_MS))
  }
}
