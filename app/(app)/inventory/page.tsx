import { getItems, getLastReprice, getSettings } from "@/lib/data"
import { requireUser } from "@/lib/supabase/server"
import { InventoryView, type Chip } from "./inventory-view"

const CHIPS: Chip[] = ["returns", "returned", "unlisted", "cost", "stale", "sync"]

export default async function InventoryPage({ searchParams }: PageProps<"/inventory">) {
  const [items, params, { email }, settings, lastReprice] = await Promise.all([getItems(), searchParams, requireUser(), getSettings(), getLastReprice()])
  const filter = typeof params.filter === "string" ? params.filter : ""
  return (
    <InventoryView
      items={items}
      email={email}
      initialChip={CHIPS.includes(filter as Chip) ? (filter as Chip) : "all"}
      staleDays={settings.stale_days}
      lastReprice={lastReprice}
    />
  )
}
