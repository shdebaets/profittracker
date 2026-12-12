// Deletes a FlipLedger account for good (Settings → Delete account; Apple and Google both require it in the app).
// Every table with a member's data has `on delete cascade` to auth.users, so deleting the login clears them all.
// Stored photos and receipts aren't tied to the login, so they go first: if that fails the account is still
// there and the member can try again, instead of leaving files nobody can reach.
import "server-only"
import type { SupabaseClient } from "@supabase/supabase-js"
import { PHOTO_BUCKET } from "./photos"

const PAGE = 1000

/** Photos and receipts both live flat in `item-photos/{user_id}/`. Returns how many files were removed. */
export async function removeAllFiles(admin: SupabaseClient, userId: string): Promise<number> {
  const bucket = admin.storage.from(PHOTO_BUCKET)
  let removed = 0
  for (;;) {
    const { data, error } = await bucket.list(userId, { limit: PAGE })
    if (error) throw error
    if (!data.length) return removed
    const { data: gone, error: removeError } = await bucket.remove(data.map((f) => `${userId}/${f.name}`))
    if (removeError) throw removeError
    // Nothing went although files are listed: stop instead of looping forever.
    if (!gone?.length) throw new Error(`Couldn't remove ${data.length} stored files`)
    removed += gone.length
  }
}

export async function deleteAccountData(admin: SupabaseClient, userId: string): Promise<{ files: number }> {
  if (!userId) throw new Error("deleteAccountData needs a user id") // an empty prefix would list the whole bucket
  const files = await removeAllFiles(admin, userId)
  const { error } = await admin.auth.admin.deleteUser(userId)
  if (error) throw error
  return { files }
}
