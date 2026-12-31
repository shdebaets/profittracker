import { AppHeader } from "@/components/app-header"
import { BottomNav } from "@/components/bottom-nav"
import { AppListerProvider } from "@/components/crosslist/app-lister-provider"
import { AutoSync } from "@/components/crosslist/auto-sync"
import { ExtensionBridge } from "@/components/crosslist/extension-bridge"
import { EntryProvider } from "@/components/entry/entry-provider"
import { FeeRatesProvider } from "@/components/fee-rates"
import { MembershipBanner } from "@/components/membership-banner"
import { TaxBracketOnboarding } from "@/components/tax-bracket-onboarding"
import { isMember, requireUser } from "@/lib/supabase/server"
import { getSettings } from "@/lib/data"
import { appListerAllowed } from "@/lib/crosslist/app-lister-sites"

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const { supabase, email } = await requireUser()
  const [settings, crosslist, inv, exp] = await Promise.all([
    getSettings(),
    isMember(),
    supabase.from("items").select("id", { count: "exact", head: true }).eq("status", "inventory"),
    supabase.from("expenses").select("id", { count: "exact", head: true }),
  ])

  return (
    <FeeRatesProvider rates={{ ebayPct: settings.ebay_fee_pct }}>
    <AppListerProvider allowed={crosslist && appListerAllowed(email)}>
    <EntryProvider defaultReturnDays={settings.default_return_days} crosslist={crosslist}>
      <div className="mx-auto flex min-h-dvh max-w-lg flex-col gap-5 px-4 pb-32">
        <AppHeader />
        {!crosslist && <MembershipBanner />}
        {children}
      </div>
      {/* Sales sync, auto-delist and the extension need an active membership. */}
      {!settings.tax_bracket_set && <TaxBracketOnboarding />}
      {crosslist && <AutoSync />}
      {crosslist && <ExtensionBridge />}
      <BottomNav inventoryCount={inv.count ?? 0} expenseCount={exp.count ?? 0} />
    </EntryProvider>
    </AppListerProvider>
    </FeeRatesProvider>
  )
}
