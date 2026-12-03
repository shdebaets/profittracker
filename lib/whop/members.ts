// Membership for background jobs, which have no signed-in user (the daily cron).
// Same rule as the app (lib/whop/access.ts): FlipLedger is paid, so jobs that add to someone's
// numbers only run for members (tracker row 171, Dec 2026).
import "server-only"
import type { SupabaseClient } from "@supabase/supabase-js"
import { hasCrosslistAccess } from "./access"

/**
 * One answer per user per run. A check that throws counts as "not a member" for this run only:
 * the job skips them and catches up next time. Pure apart from `check`, so it is unit-tested.
 */
export function memberLookup(check: (userId: string) => Promise<boolean>) {
  const seen = new Map<string, Promise<boolean>>()
  return (userId: string): Promise<boolean> => {
    let answer = seen.get(userId)
    if (!answer) {
      answer = check(userId).catch((e) => {
        console.error("[members] check failed; skipping this run", userId, e)
        return false
      })
      seen.set(userId, answer)
    }
    return answer
  }
}

/** The lookup the cron uses: the user's email (for the free list), then the app's own access check. */
export function cronMemberLookup(admin: SupabaseClient) {
  return memberLookup(async (userId) => {
    const { data } = await admin.auth.admin.getUserById(userId)
    return hasCrosslistAccess(userId, data.user?.email ?? "")
  })
}

/** The members among `userIds`, checked one at a time so a big run doesn't flood Whop. */
export async function onlyMembers(userIds: string[], isMember: (userId: string) => Promise<boolean>): Promise<string[]> {
  const members: string[] = []
  for (const id of new Set(userIds)) if (await isMember(id)) members.push(id)
  return members
}
