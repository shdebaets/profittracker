import { PageTitle } from "@/components/app-header"
import { CrosslistUpsell } from "@/components/crosslist/crosslist-upsell"
import { getConnections } from "@/lib/data"
import { isMember } from "@/lib/supabase/server"
import { FixSalesForm } from "./fix-sales-form"

// Settings → Fix past sales (tracker row 368).
export default async function FixSalesPage() {
  const [member, connections] = await Promise.all([isMember(), getConnections()])
  return (
    <>
      <PageTitle title="Fix past sales" subtitle="Fill in missing label costs and fees" />
      {member ? <FixSalesForm ebayConnected={connections.some((c) => c.marketplace === "ebay")} /> : <CrosslistUpsell />}
    </>
  )
}
