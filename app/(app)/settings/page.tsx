import { Cloud } from "lucide-react"
import Link from "next/link"
import { PageTitle } from "@/components/app-header"
import { getConnections, getSettings } from "@/lib/data"
import { ebayConfig } from "@/lib/marketplaces/ebay/client"
import { offerReport } from "@/lib/offers-settle"
import { createAdminClient } from "@/lib/supabase/admin"
import { isMember, requireUser } from "@/lib/supabase/server"
import { CrosslistUpsell } from "@/components/crosslist/crosslist-upsell"
import { BacklogImport } from "@/components/backlog/backlog-import"
import { InstallAppCard } from "@/components/install-app-card"
import { saleWebhookUrl } from "@/lib/discord/sale-post"
import { DiscordSales } from "./discord-sales"
import { EbayFeeRate } from "./ebay-fee-rate"
import { MarketplacesSettings } from "./marketplaces"
import { SettingsForm } from "./settings-form"
import { SmartOffers, type OfferLog, type OfferRuleRow } from "./smart-offers"

export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  const [{ email, userId }, settings, connections, params, crosslist] = await Promise.all([
    requireUser(), getSettings(), getConnections(), searchParams, isMember(),
  ])
  const supabase = (await requireUser()).supabase
  // whop_links is service-role only; scoped to this user.
  const { data: whop } = await createAdminClient()
    .from("whop_links")
    .select("whop_username")
    .eq("user_id", userId)
    .maybeSingle<{ whop_username: string | null }>()
  // Read on its own so the rest of Settings still loads on a database without migration 0047.
  const discordOn = !!saleWebhookUrl()
  const { data: discord } = discordOn
    ? await supabase.from("settings").select("discord_sales, discord_sales_profit").maybeSingle<{ discord_sales: boolean; discord_sales_profit: boolean }>()
    : { data: null }
  const cfg = ebayConfig()
  const ebayConnected = connections.some((c) => c.marketplace === "ebay")
  const [{ data: offerRule }, { data: offerLog }, { data: offerTotals }] = crosslist
    ? await Promise.all([
        supabase.from("smart_offer_rules").select("*").maybeSingle<OfferRuleRow>(),
        supabase.from("smart_offers").select("*").order("sent_at", { ascending: false }).limit(50),
        supabase.from("smart_offers").select("error, outcome, sale_cents").limit(10000),
      ])
    : [{ data: null }, { data: null }, { data: null }]
  return (
    <>
      <PageTitle title="Settings" subtitle="Account, tax rates & preferences" />
      <InstallAppCard where="settings" />
      <p className="flex items-center gap-2 rounded-2xl border border-profit/30 bg-profit-soft px-4 py-3 text-sm">
        <Cloud className="size-4 shrink-0 text-profit" />
        <span className="truncate">
          {whop?.whop_username ? <>Signed in with Whop as <b>@{whop.whop_username}</b></> : <>Synced as <b>{email}</b> across devices</>}
        </span>
        <span className="ml-auto size-2 shrink-0 rounded-full bg-profit" />
      </p>
      <Link href="/crosslister" className="rounded-3xl border bg-card p-5 text-sm">
        <span className="font-semibold">Membership</span>
        <span className="mt-1 block text-muted-foreground">
          {crosslist ? (
            <>
              Active. <span className="app:hidden">Manage it or your billing </span>→
            </>
          ) : (
            <>
              View-only right now. <span className="app:hidden">How to get access </span>→
            </>
          )}
        </span>
      </Link>
      <SettingsForm settings={settings} />
      <EbayFeeRate pct={settings.ebay_fee_pct} member={crosslist} />
      {discordOn && <DiscordSales on={!!discord?.discord_sales} showProfit={!!discord?.discord_sales_profit} />}
      {crosslist && (
        <Link href="/settings/fix-sales" className="rounded-3xl border bg-card p-5 text-sm">
          <span className="font-semibold">Fix past sales</span>
          <span className="mt-1 block text-muted-foreground">Fill in label costs and fees that are missing or wrong on sales you already have →</span>
        </Link>
      )}
      {crosslist && <BacklogImport mileageRateCents={settings.mileage_rate_cents} />}
      {crosslist ? (
        <MarketplacesSettings
          ebay={connections.find((c) => c.marketplace === "ebay") ?? null}
          configured={cfg.configured}
          sandbox={cfg.sandbox}
          policiesUrl={cfg.businessPoliciesUrl}
          connectStatus={typeof params.ebay === "string" ? params.ebay : undefined}
        />
      ) : (
        <CrosslistUpsell />
      )}
      {crosslist && <SmartOffers rule={offerRule} log={(offerLog ?? []) as OfferLog[]} report={offerReport(offerTotals ?? [])} ebayConnected={ebayConnected} />}
      <form action="/auth/signout" method="post">
        <button className="h-12 w-full rounded-2xl border bg-card font-semibold text-destructive">Sign out</button>
      </form>
      {/* Apple and Google both require account deletion, and Apple a privacy policy, inside the app. */}
      <div className="flex justify-center gap-6 text-sm font-semibold text-muted-foreground underline">
        <Link href="/privacy" className="flex h-11 items-center">Privacy policy</Link>
        <Link href="/support" className="flex h-11 items-center">Support</Link>
        <Link href="/settings/delete-account" className="flex h-11 items-center">Delete account</Link>
      </div>
    </>
  )
}
