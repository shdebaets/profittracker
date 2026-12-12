"use client"

import { AlertTriangle, ExternalLink, History, Link2, Loader2, RefreshCw, Sparkles } from "lucide-react"
import { useRouter } from "next/navigation"
import { useEffect, useState, useSyncExternalStore, useTransition } from "react"
import { toast } from "sonner"
import {
  createEbayPolicies, disconnectEbay, importEbayHistory, previewEbayHistory, refreshEbayPolicies, saveEbaySettings, syncSales,
  type EbayHistoryPreview,
} from "@/app/(app)/actions/crosslist"
import { checkExtensionSales } from "@/components/crosslist/auto-sync"
import { ImportListings } from "@/components/crosslist/import-listings"
import { ImportSales } from "@/components/crosslist/import-sales"
import { FieldLabel, MoneyInput, NativeSelect, Segmented, TextInput, Toggle } from "@/components/fields"
import { formatDate, relativeTime } from "@/lib/dates"
import { endedListingsMessage, noNewSalesMessage } from "@/lib/marketplaces/ebay/history"
import { ExtensionHelp } from "@/components/crosslist/extension-help"
import { autoDelistEnabled, autoPublishEnabled, setAutoDelist, setAutoPublish, useExtension } from "@/lib/extension"
import {
  AD_RATE_DEFAULT, AD_RATE_MAX, AD_RATE_MIN, canPromote, missingPolicies, normalizeAdRate, setupGaps,
} from "@/lib/marketplaces/ebay/mapping"
import { toCents } from "@/lib/money"
import { EXTENSION_STORE_URL, MARKETPLACES } from "@/lib/marketplaces/registry"
import type { EbayPolicy, MarketplaceConnection } from "@/lib/types"
import { cn } from "@/lib/utils"
import { GENERIC_ERROR } from "@/lib/errors"

const CONNECT_MESSAGES: Record<string, [ok: boolean, msg: string]> = {
  connected: [true, "eBay connected"],
  declined: [false, "eBay connection was cancelled"],
  state_mismatch: [false, "eBay sign-in expired. Try connecting again"],
  error: [false, "Couldn't connect eBay. Try again"],
  not_configured: [false, "eBay API keys aren't set up for this app yet"],
}

export function MarketplacesSettings({
  ebay, configured, sandbox, policiesUrl, connectStatus,
}: {
  ebay: MarketplaceConnection | null
  configured: boolean
  sandbox: boolean
  /** eBay's business policies page (sandbox or production). */
  policiesUrl: string
  connectStatus?: string
}) {
  const router = useRouter()
  useEffect(() => {
    const m = connectStatus && CONNECT_MESSAGES[connectStatus]
    if (!m) return
    if (m[0]) toast.success(m[1])
    else toast.error(m[1])
    router.replace("/settings#marketplaces", { scroll: false })
  }, [connectStatus, router])

  return (
    <section id="marketplaces" className="flex scroll-mt-4 flex-col gap-4 rounded-3xl border bg-card p-5 shadow-sm">
      <div>
        <p className="font-semibold">Marketplaces</p>
        <p className="text-sm text-muted-foreground">
          Cross-list from any item. When it sells on one marketplace, FlipLedger takes it down on the others.
        </p>
      </div>

      <div className="rounded-2xl border p-4">
        <div className="flex items-center gap-3">
          <span className="grid h-7 min-w-14 place-items-center rounded-lg bg-blue-600 px-2 text-xs font-bold text-white">eBay</span>
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold">
              {ebay ? (ebay.external_username ?? "Connected") : "Not connected"}
              {sandbox && <span className="ml-2 rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-bold text-brand uppercase">Sandbox</span>}
            </p>
            <p className="text-xs text-muted-foreground">
              {ebay
                ? ebay.reconnect_needed_at
                  ? "Connection expired. Sales aren't syncing"
                  : ebay.last_synced_at
                  ? `Sales synced ${relativeTime(ebay.last_synced_at)}`
                  : "Sales not synced yet"
                : "Lists and ends listings automatically, and imports sales"}
            </p>
          </div>
        </div>
        {!ebay && (
          <a
            href={configured ? "/api/marketplaces/ebay/connect" : undefined}
            aria-disabled={!configured}
            onClick={(e) => {
              if (!configured) {
                e.preventDefault()
                toast.error(CONNECT_MESSAGES.not_configured[1])
              }
            }}
            className={cn("mt-3 flex h-11 items-center justify-center gap-1.5 rounded-xl bg-blue-600 font-bold text-white", !configured && "opacity-50")}
          >
            <Link2 className="size-4" /> Connect eBay
          </a>
        )}
        {ebay?.reconnect_needed_at && <EbayReconnect configured={configured} since={ebay.reconnect_needed_at} />}
        {ebay && !ebay.reconnect_needed_at && (
          <EbayHistoryImport autoPreview={connectStatus === "connected" && !ebay.last_synced_at} />
        )}
        {ebay && (
          // Remount when policies change so the dropdowns pick up ones we just created.
          <EbaySetup
            key={[ebay.settings?.fulfillmentPolicyId, ebay.settings?.paymentPolicyId, ebay.settings?.returnPolicyId].join()}
            ebay={ebay}
            policiesUrl={policiesUrl}
          />
        )}
      </div>

      <div>
        <p className="mb-2 text-sm font-semibold">Filled in by the FlipLedger Chrome extension</p>
        <div className="flex flex-wrap gap-1.5">
          {MARKETPLACES.filter((m) => m.extension).map((m) => (
            <span key={m.id} className={cn("rounded-lg px-2 py-1 text-xs font-bold", m.badge)}>{m.label}</span>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          On a computer, the extension opens the site and fills in your photos and details; you check it and click Publish. On your phone, use the copy kit. Poshmark sales are spotted automatically on any device. Mercari sales are spotted while FlipLedger is open on a computer with the extension. Both need the listing&apos;s link saved.
        </p>
        <ExtensionInstall />
      </div>

      <ExtensionToggle
        read={autoPublishEnabled} write={setAutoPublish}
        title="Publish automatically on this computer"
        detail="After Auto-fill, the extension clicks Publish for you, 5 seconds after it finishes (with a Stop button), but only if it filled everything and the site's Publish button is ready. Otherwise it leaves the listing for you. Check the category it picked on your first few. These sites ban automation, so this could put your accounts at risk."
      />
      <ExtensionToggle
        read={autoDelistEnabled} write={setAutoDelist}
        title="Delist automatically on this computer"
        detail="When an item sells, the extension removes its Facebook, Poshmark and Mercari listings in background tabs while FlipLedger is open here. It needs each listing's link saved. These sites ban automation, so this could put your accounts at risk. Anything it can't remove stays on your delist list."
      />

      <ImportListings ebay={ebay ? (ebay.reconnect_needed_at ? "reconnect" : "connected") : null} />
      <ImportSales />

      <div>
        <p className="mb-2 text-sm font-semibold">Copy kit</p>
        <div className="flex flex-wrap gap-1.5">
          {MARKETPLACES.filter((m) => m.mode === "assisted" && !m.extension).map((m) => (
            <span key={m.id} className={cn("rounded-lg px-2 py-1 text-xs font-bold", m.badge)}>{m.label}</span>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          FlipLedger gives you the photos and text to paste, tracks where each item is listed, and tells you what to delist when it sells.
        </p>
      </div>
    </section>
  )
}

/** Store link, or a note that this computer already has the extension. */
function ExtensionInstall() {
  const ext = useExtension()
  const guide = <a href="/extension" target="_blank" className="text-sm font-semibold underline">How to use it</a>
  if (ext.info) {
    return (
      <div className="mt-2 flex flex-col gap-1">
        <p className="flex flex-wrap items-center gap-x-3 text-xs font-semibold text-muted-foreground">
          Installed on this computer (version {ext.info.version}). {guide}
        </p>
        <ExtensionHelp ext={ext} />
      </div>
    )
  }
  return (
    <div className="mt-2 flex flex-col gap-3">
      <ExtensionHelp ext={ext} />
      <div className="flex flex-wrap items-center gap-3">
        <a href={EXTENSION_STORE_URL} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center gap-1.5 rounded-xl border bg-card px-3 text-sm font-semibold">
          <ExternalLink className="size-4" /> Add to Chrome
        </a>
        {guide}
      </div>
    </div>
  )
}

const toggleListeners = new Set<() => void>()
function subscribeToggles(listener: () => void) {
  toggleListeners.add(listener)
  return () => void toggleListeners.delete(listener)
}

/** A per-computer extension switch (kept in this browser's storage). */
function ExtensionToggle({ read, write, title, detail }: { read: () => boolean; write: (on: boolean) => void; title: string; detail: string }) {
  const on = useSyncExternalStore(subscribeToggles, read, () => false)
  return (
    <label className="flex items-start gap-3 rounded-2xl border p-3">
      <input
        type="checkbox" checked={on} className="mt-1 size-4"
        onChange={(e) => {
          write(e.target.checked)
          toggleListeners.forEach((l) => l())
        }}
      />
      <span>
        <span className="block text-sm font-semibold">{title}</span>
        <span className="mt-0.5 block text-xs text-muted-foreground">{detail}</span>
      </span>
    </label>
  )
}

function PolicySelect({ label, list, value, onChange }: { label: string; list: EbayPolicy[]; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <FieldLabel className="mb-1 text-xs">{label}</FieldLabel>
      <NativeSelect value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{list.length ? "Choose…" : "None on eBay yet"}</option>
        {list.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </NativeSelect>
    </div>
  )
}

function EbaySetup({ ebay, policiesUrl }: { ebay: MarketplaceConnection; policiesUrl: string }) {
  const router = useRouter()
  const s = ebay.settings ?? {}
  const [f, setF] = useState(s.fulfillmentPolicyId ?? "")
  const [p, setP] = useState(s.paymentPolicyId ?? "")
  const [r, setR] = useState(s.returnPolicyId ?? "")
  const [zip, setZip] = useState(s.postalCode ?? "")
  const [pending, start] = useTransition()
  const gaps = setupGaps(s)
  const policies = s.policies ?? { fulfillment: [], payment: [], return: [] }

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, msg: string) =>
    start(async () => {
      const res = await fn()
      if (res.ok) toast.success(msg)
      else toast.error(res.error ?? GENERIC_ERROR)
    })

  return (
    <div className="mt-4 flex flex-col gap-3 border-t pt-4">
      {s.setupError && <p className="rounded-xl bg-loss/10 px-3 py-2 text-sm text-loss">{s.setupError}</p>}
      {gaps.length > 0 ? (
        <p className="text-sm">To list on eBay, add {gaps.join(", ")}.</p>
      ) : (
        <p className="text-sm text-profit">Ready to list on eBay.</p>
      )}
      {missingPolicies(s).length > 0 && <PolicyStarter settings={s} />}
      <PolicySelect label="Shipping policy" list={policies.fulfillment} value={f} onChange={setF} />
      <PolicySelect label="Payment policy" list={policies.payment} value={p} onChange={setP} />
      <PolicySelect label="Return policy" list={policies.return} value={r} onChange={setR} />
      <div>
        <FieldLabel className="mb-1 text-xs">Ship-from ZIP code</FieldLabel>
        <TextInput inputMode="numeric" value={zip} onChange={(e) => setZip(e.target.value)} placeholder="e.g. 30301" className="h-11" />
      </div>
      <p className="text-xs text-muted-foreground">
        Policies live on your eBay account, so you can edit them or add more anytime.{" "}
        <a href={policiesUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-semibold text-blue-600">
          Manage on eBay <ExternalLink className="size-3" />
        </a>
        , then tap Refresh policies.
      </p>
      <div className="grid grid-cols-2 gap-2">
        <button
          disabled={pending}
          onClick={() =>
            run(
              () => saveEbaySettings({
                fulfillmentPolicyId: f || undefined,
                paymentPolicyId: p || undefined,
                returnPolicyId: r || undefined,
                postalCode: zip.trim() || undefined,
              }),
              "eBay settings saved",
            )
          }
          className="col-span-2 flex h-11 items-center justify-center gap-2 rounded-xl bg-brand font-bold text-ink disabled:opacity-60"
        >
          {pending && <Loader2 className="size-4 animate-spin" />} Save eBay settings
        </button>
        <button
          disabled={pending}
          onClick={() => run(refreshEbayPolicies, "Policies refreshed")}
          className="flex h-11 items-center justify-center gap-1.5 rounded-xl border text-sm font-semibold"
        >
          <RefreshCw className="size-4" /> Refresh policies
        </button>
        <button
          disabled={pending}
          onClick={() =>
            start(async () => {
              const res = await syncSales()
              if (res.ok) {
                const n = res.data.sales + res.data.poshmark.sales.length
                const eb = res.data.ebay
                if (n) toast.success(`${n} new sale${n === 1 ? "" : "s"} synced`)
                else toast.info(noNewSalesMessage(eb, res.data.poshmark.checked ?? 0, formatDate), { duration: 12_000 })
                if (res.data.ebayEnded) toast.info(endedListingsMessage(res.data.ebayEnded), { duration: 12_000 })
              } else {
                toast.error(res.error)
                router.refresh() // an expired eBay link now shows on the card
              }
              await checkExtensionSales()
            })
          }
          className="flex h-11 items-center justify-center gap-1.5 rounded-xl border text-sm font-semibold"
        >
          <RefreshCw className="size-4" /> Sync sales now
        </button>
        <button
          disabled={pending}
          onClick={() => {
            if (confirm("Disconnect eBay? Live eBay listings stay up but FlipLedger won't end them or sync their sales.")) {
              run(disconnectEbay, "eBay disconnected")
            }
          }}
          className="col-span-2 text-sm font-semibold text-destructive"
        >
          Disconnect eBay
        </button>
      </div>
      <PromoteDefault ebay={ebay} />
    </div>
  )
}

/** Default Promoted Listings setting for new eBay listings, or a reconnect prompt for old connections. */
function PromoteDefault({ ebay }: { ebay: MarketplaceConnection }) {
  const saved = ebay.settings?.promote ?? { enabled: false, rate: AD_RATE_DEFAULT }
  const [on, setOn] = useState(saved.enabled)
  const [rate, setRate] = useState(String(saved.rate))
  const [pending, start] = useTransition()
  const allowed = canPromote(ebay.scopes)

  const save = (enabled: boolean, rateText: string) =>
    start(async () => {
      const r = normalizeAdRate(Number(rateText.replace(",", ".")))
      if (r == null) return void toast.error(`Enter an ad rate from ${AD_RATE_MIN}% to ${AD_RATE_MAX}%`)
      const res = await saveEbaySettings({ promote: { enabled, rate: r } })
      if (res.ok) toast.success(enabled ? `New eBay listings will be promoted at ${r}%` : "New eBay listings won't be promoted")
      else toast.error(res.error ?? GENERIC_ERROR)
    })

  return (
    <div className="flex flex-col gap-3 rounded-2xl border p-3">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">Promote new eBay listings</p>
          <p className="text-xs text-muted-foreground">
            Adds each new listing to Promoted Listings (pay per sale) at your ad rate. You can switch it off for any listing, and profit counts the ad fee.
          </p>
        </div>
        {allowed && (
          <Toggle
            checked={on} label="Promote new eBay listings"
            onChange={(v) => {
              setOn(v)
              save(v, rate)
            }}
          />
        )}
      </div>
      {!allowed ? (
        <>
          <p className="text-xs">Reconnect eBay once so FlipLedger can manage your ads. Your settings stay as they are.</p>
          <a href="/api/marketplaces/ebay/connect" className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-blue-600 font-bold text-white">
            <Link2 className="size-4" /> Reconnect eBay
          </a>
        </>
      ) : (
        on && (
          <div className="flex items-center gap-2">
            <label htmlFor="default-ad-rate" className="text-sm font-semibold">Ad rate</label>
            <div className="relative w-24">
              <TextInput
                id="default-ad-rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)}
                className="h-10 pr-7 text-right"
              />
              <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-muted-foreground">%</span>
            </div>
            <button
              type="button" disabled={pending} onClick={() => save(true, rate)}
              className="flex h-10 flex-1 items-center justify-center gap-2 rounded-xl border text-sm font-semibold disabled:opacity-60"
            >
              {pending && <Loader2 className="size-4 animate-spin" />} Save rate
            </button>
          </div>
        )
      )}
    </div>
  )
}

/** Creates simple shipping/payment/return policies on eBay for whatever the seller hasn't picked. */
function PolicyStarter({ settings }: { settings: MarketplaceConnection["settings"] }) {
  const missing = missingPolicies(settings)
  const [shipping, setShipping] = useState<"buyer" | "free">("buyer")
  const [cost, setCost] = useState("8.99")
  const [handling, setHandling] = useState<"1" | "2" | "3">("1")
  const [returns, setReturns] = useState<"30" | "none">("30")
  const [pending, start] = useTransition()

  const create = () =>
    start(async () => {
      const costCents = toCents(cost)
      if (shipping === "buyer" && !costCents) return void toast.error("Enter what buyers pay for shipping")
      const res = await createEbayPolicies({
        shipping: { free: shipping === "free", costCents, handlingDays: Number(handling) as 1 | 2 | 3 },
        returns: { accepted: returns === "30" },
      })
      if (res.ok) toast.success("Policies created on eBay")
      else toast.error(res.error ?? GENERIC_ERROR)
    })

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-blue-600/30 bg-blue-600/5 p-3">
      <div>
        <p className="flex items-center gap-1.5 text-sm font-semibold"><Sparkles className="size-4 text-blue-600" /> Set up policies for me</p>
        <p className="text-xs text-muted-foreground">
          Don&apos;t have policies yet? Pick a few basics and FlipLedger creates them on your eBay account.
        </p>
      </div>
      {missing.includes("fulfillment") && (
        <>
          <div>
            <FieldLabel className="mb-1 text-xs">Shipping (USPS Ground Advantage)</FieldLabel>
            <Segmented
              value={shipping}
              onChange={setShipping}
              options={[{ value: "buyer", label: "Buyer pays" }, { value: "free", label: "Free shipping" }]}
            />
          </div>
          {shipping === "buyer" && (
            <div>
              <FieldLabel htmlFor="ship-cost" className="mb-1 text-xs">Shipping charge</FieldLabel>
              <MoneyInput id="ship-cost" value={cost} onChange={setCost} />
            </div>
          )}
          <div>
            <FieldLabel className="mb-1 text-xs">Ships within</FieldLabel>
            <Segmented
              value={handling}
              onChange={setHandling}
              options={[{ value: "1", label: "1 day" }, { value: "2", label: "2 days" }, { value: "3", label: "3 days" }]}
            />
          </div>
        </>
      )}
      {missing.includes("return") && (
        <div>
          <FieldLabel className="mb-1 text-xs">Returns</FieldLabel>
          <Segmented
            value={returns}
            onChange={setReturns}
            options={[{ value: "30", label: "30 days, buyer pays" }, { value: "none", label: "No returns" }]}
          />
        </div>
      )}
      <button
        type="button"
        disabled={pending}
        onClick={create}
        className="flex h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 font-bold text-white disabled:opacity-60"
      >
        {pending && <Loader2 className="size-4 animate-spin" />} Create on eBay
      </button>
    </div>
  )
}

/** Row 81: eBay refused a token refresh, so nothing syncs until the seller reconnects. */
function EbayReconnect({ configured, since }: { configured: boolean; since: string }) {
  return (
    <div className="mt-3 flex flex-col gap-3 rounded-xl border border-loss/40 bg-loss/10 p-3 text-sm">
      <p className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-loss" />
        <span>
          <b>Your eBay connection expired</b> ({formatDate(since)}). FlipLedger can&apos;t bring in your eBay sales or end
          listings until you reconnect. Your data is safe.
        </span>
      </p>
      <a
        href={configured ? "/api/marketplaces/ebay/connect" : undefined}
        className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-blue-600 font-bold text-white"
      >
        <Link2 className="size-4" /> Reconnect eBay
      </a>
    </div>
  )
}

/**
 * Row 81: the regular sync only reads eBay orders made after the seller connected, so older
 * sales never came in. This reads the last ~90 days (eBay's limit), shows what it found, and
 * records the new ones marked Add cost. Opens by itself right after connecting eBay.
 */
function EbayHistoryImport({ autoPreview }: { autoPreview: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [preview, setPreview] = useState<EbayHistoryPreview | null>(null)

  async function find() {
    setBusy("Reading your eBay sales from the last 90 days…")
    const res = await previewEbayHistory()
    setBusy(null)
    if (!res.ok) {
      toast.error(res.error)
      return router.refresh()
    }
    setPreview(res.data)
  }

  useEffect(() => {
    if (!autoPreview) return
    // Right after connecting: look once, after this render.
    const t = setTimeout(() => void find(), 0)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPreview])

  async function record() {
    if (!preview) return
    let created = 0
    for (;;) {
      setBusy(`Bringing in sales… ${created} of ${preview.create}`)
      const res = await importEbayHistory()
      if (!res.ok) {
        setBusy(null)
        return void toast.error(`${res.error}${created ? ` (${created} brought in before that)` : ""}`)
      }
      created += res.data.created
      if (!res.data.remaining || !res.data.created) break
    }
    setBusy(null)
    setPreview(null)
    toast.success(`Brought in ${created} eBay sale${created === 1 ? "" : "s"}.${created ? " Add what you paid under Inventory › Needs Cost." : ""}`)
    router.refresh()
  }

  const btn = "flex h-11 items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-bold disabled:opacity-60"
  return (
    <div className="mt-3 flex flex-col gap-3 rounded-xl border border-blue-600/30 bg-blue-600/5 p-3 text-sm">
      <div>
        <p className="flex items-center gap-1.5 font-semibold"><History className="size-4 text-blue-600" /> Bring in past eBay sales</p>
        <p className="text-xs text-muted-foreground">
          Sync brings in eBay sales made after you connected eBay. This reads the last 90 days (as far back as eBay allows)
          and adds the ones FlipLedger doesn&apos;t have yet, marked Add cost.
        </p>
      </div>
      {busy ? (
        <p className="flex items-center gap-2 text-muted-foreground"><Loader2 className="size-4 animate-spin" /> {busy}</p>
      ) : preview ? (
        <div className="flex flex-col gap-2">
          <p>
            Found <b>{preview.found}</b> eBay sale{preview.found === 1 ? "" : "s"} since {formatDate(preview.from)}.{" "}
            {preview.create ? <><b>{preview.create}</b> {preview.create === 1 ? "is" : "are"} new to FlipLedger.</> : "Nothing new to bring in."}
          </p>
          {(preview.recorded > 0 || preview.tracked > 0) && (
            <p className="text-xs text-muted-foreground">{preview.recorded + preview.tracked} already in FlipLedger.</p>
          )}
          {preview.likelyLogged > 0 && (
            <p className="text-xs text-muted-foreground">
              {preview.likelyLogged} look like sales you already logged yourself (same price within 3 days), so they&apos;re left out.
            </p>
          )}
          <div className="flex gap-2">
            {preview.create > 0 && (
              <button onClick={record} className={cn(btn, "flex-1 bg-blue-600 text-white")}>
                Bring in {preview.create} sale{preview.create === 1 ? "" : "s"}
              </button>
            )}
            <button onClick={() => setPreview(null)} className={cn(btn, "border bg-card", preview.create === 0 && "flex-1")}>
              {preview.create ? "Not now" : "OK"}
            </button>
          </div>
        </div>
      ) : (
        <button onClick={find} className={cn(btn, "border bg-card")}>
          <History className="size-4" /> Check my past eBay sales
        </button>
      )}
    </div>
  )
}
