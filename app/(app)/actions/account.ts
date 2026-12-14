"use server"

import { z } from "zod"
import { deleteAccountData } from "@/lib/account-delete"
import { createAdminClient } from "@/lib/supabase/admin"
import { requireUser } from "@/lib/supabase/server"
import { fail, type ActionResult } from "./result"

const confirmSchema = z.object({
  confirm: z.string().trim().toUpperCase().pipe(z.literal("DELETE", { error: "Type DELETE to confirm." })),
})

/** Permanently deletes the signed-in member's own account. requireUser, so lapsed members can leave too. */
export async function deleteAccount(input: z.input<typeof confirmSchema>): Promise<ActionResult> {
  try {
    confirmSchema.parse(input)
    const { supabase, userId } = await requireUser()
    const { files } = await deleteAccountData(createAdminClient(), userId)
    console.log("[delete-account]", { userId, files })
    // The login is gone, so this only clears this browser's cookies; whatever it answers, the account is deleted.
    await supabase.auth.signOut({ scope: "local" }).catch(() => {})
    return { ok: true }
  } catch (e) {
    return fail(e)
  }
}
