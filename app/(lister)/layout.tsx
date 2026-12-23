import { AppHeader } from "@/components/app-header"
import { AutoSync } from "@/components/crosslist/auto-sync"
import { ExtensionBridge } from "@/components/crosslist/extension-bridge"
import { EntryProvider } from "@/components/entry/entry-provider"
import { FeeRatesProvider } from "@/components/fee-rates"
import { MembershipBanner } from "@/components/membership-banner"
import { isMember, requireUser } from "@/lib/supabase/server"
import { getSettings } from "@/lib/data"

/**
 * The desktop lister's own layout (row 232): the same providers as (app)/layout.tsx, but wide,
 * because a sidebar of marketplaces next to the form doesn't fit the app's 512px column.
 */
export default async function ListerLayout({ children }: LayoutProps<"/">) {
  await requireUser()
  const [settings, crosslist] = await Promise.all([getSettings(), isMember()])
  return (
    <FeeRatesProvider rates={{ ebayPct: settings.ebay_fee_pct }}>
      <EntryProvider defaultReturnDays={settings.default_return_days} crosslist={crosslist}>
        <div className="mx-auto flex min-h-dvh max-w-6xl flex-col gap-5 px-6 pb-16">
          <AppHeader />
          {!crosslist && <MembershipBanner />}
          {children}
        </div>
        {crosslist && <AutoSync />}
        {crosslist && <ExtensionBridge />}
      </EntryProvider>
    </FeeRatesProvider>
  )
}
