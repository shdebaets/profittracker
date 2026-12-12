import { PageTitle } from "@/components/app-header"
import { createAdminClient } from "@/lib/supabase/admin"
import { requireUser } from "@/lib/supabase/server"
import { billingState } from "@/lib/whop/billing"
import { DeleteAccountForm } from "./delete-account-form"

export default async function DeleteAccountPage() {
  const { supabase, userId } = await requireUser()
  const [items, expenses, live, { data: link }] = await Promise.all([
    supabase.from("items").select("id", { count: "exact", head: true }),
    supabase.from("expenses").select("id", { count: "exact", head: true }),
    supabase.from("marketplace_listings").select("id", { count: "exact", head: true }).in("status", ["active", "delist_pending"]),
    // whop_links is service-role only; scoped to this user.
    createAdminClient().from("whop_links").select("whop_user_id").eq("user_id", userId).maybeSingle<{ whop_user_id: string }>(),
  ])
  const billing = await billingState(link?.whop_user_id ?? null)
  return (
    <>
      <PageTitle title="Delete account" subtitle="This can't be undone" />
      <DeleteAccountForm
        items={items.count ?? 0}
        expenses={expenses.count ?? 0}
        liveListings={live.count ?? 0}
        renewing={billing.linked && !!billing.plan && !billing.canceling && !billing.paused}
      />
    </>
  )
}
