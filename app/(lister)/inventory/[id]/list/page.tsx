import { notFound } from "next/navigation"
import { z } from "zod"
import { CrosslistUpsell } from "@/components/crosslist/crosslist-upsell"
import { ListerView } from "@/components/crosslist/lister-view"
import { getItem } from "@/lib/data"
import { isMember } from "@/lib/supabase/server"

export const metadata = { title: "List it everywhere · FlipLedger" }

export default async function ListPage({ params }: PageProps<"/inventory/[id]/list">) {
  const { id } = await params
  if (!z.uuid().safeParse(id).success) notFound()
  const [item, member] = await Promise.all([getItem(id), isMember()])
  if (!item) notFound()
  return member ? <ListerView key={item.id} item={item} /> : <CrosslistUpsell />
}
