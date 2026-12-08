// Tracker row 232 (UncFlips, Dec 2026): each marketplace row says "Ready to list" or how many
// fields are left. These are the shared details every site needs; eBay's own extras (category,
// item specifics) are checked in its form.
import { toCents } from "@/lib/money"

export type ReadinessInput = {
  photos: number
  title: string
  description: string
  price: string
  condition: string
}

/** The listing details still missing, in the order the form shows them. Empty = ready to list. */
export function missingDetails(d: ReadinessInput): string[] {
  const missing: string[] = []
  if (d.photos < 1) missing.push("Photo")
  if (!d.title.trim()) missing.push("Title")
  if (!d.description.trim()) missing.push("Description")
  if (!d.condition) missing.push("Condition")
  if (toCents(d.price) <= 0) missing.push("Price")
  return missing
}
