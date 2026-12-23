import { describe, expect, it } from "vitest"
import {
  overDailyCap, SALE_POST_DAILY_CAP, salePostBody, salePostSkip, saleWebhookUrl, soldOnLabel,
  type SalePostItem, type SalePrefs,
} from "./sale-post"
import { postSale, type SalePostDeps } from "./sale-post-run"

const NOW = new Date("2026-12-23T18:00:00Z")
const ON: SalePrefs = { on: true, showProfit: true, since: "2026-12-23T12:00:00Z" }

function sold(over: Partial<SalePostItem> = {}): SalePostItem {
  return {
    id: "item-1",
    user_id: "user-1",
    status: "sold",
    title: "Pokemon Prismatic Evolutions ETB",
    quantity: 1,
    cost_cents: 5000,
    cost_unknown: false,
    sale_price_cents: 12000,
    buyer_shipping_cents: 0,
    label_cost_cents: 600,
    ad_cost_cents: 0,
    fee_pct: 0.136,
    fee_fixed_cents: 40,
    refund_cents: 0,
    buyer_returned_at: null,
    sold_at: "2026-12-23T17:00:00Z",
    sold_on: "ebay",
    platform: "ebay",
    photo_paths: ["user-1/a.jpg"],
    ...over,
  }
}

describe("saleWebhookUrl", () => {
  it("is null when unset or blank", () => {
    expect(saleWebhookUrl({})).toBeNull()
    expect(saleWebhookUrl({ DISCORD_FLIPLEDGER_SUCCESS_WEBHOOK_URL: "  " })).toBeNull()
    expect(saleWebhookUrl({ DISCORD_FLIPLEDGER_SUCCESS_WEBHOOK_URL: " https://hook " })).toBe("https://hook")
  })
})

describe("salePostSkip (opt-in gate and guards)", () => {
  it("posts an opted-in seller's new sale", () => {
    expect(salePostSkip(sold(), ON, "sync", NOW)).toBeNull()
    expect(salePostSkip(sold(), ON, "manual", NOW)).toBeNull()
  })
  it("never posts when the seller hasn't opted in", () => {
    expect(salePostSkip(sold(), { on: false, showProfit: true, since: ON.since }, "manual", NOW)).toBe("off")
    expect(salePostSkip(sold(), { on: true, showProfit: true, since: null }, "manual", NOW)).toBe("off")
  })
  it("skips refunds, returns and sales of $0 or less", () => {
    expect(salePostSkip(sold({ refund_cents: 500 }), ON, "manual", NOW)).toBe("refund")
    expect(salePostSkip(sold({ buyer_returned_at: "2026-12-23T17:30:00Z" }), ON, "manual", NOW)).toBe("refund")
    expect(salePostSkip(sold({ status: "returned" }), ON, "manual", NOW)).toBe("not_sold")
    expect(salePostSkip(sold({ sale_price_cents: 0 }), ON, "manual", NOW)).toBe("no_price")
    expect(salePostSkip(sold({ sale_price_cents: null }), ON, "manual", NOW)).toBe("no_price")
    expect(salePostSkip(sold({ sale_price_cents: -100 }), ON, "manual", NOW)).toBe("no_price")
  })
  it("doesn't backfill: synced sales from before opting in stay private", () => {
    expect(salePostSkip(sold({ sold_at: "2026-12-23T11:00:00Z" }), ON, "sync", NOW)).toBe("before_opt_in")
  })
  it("posts a sale the seller logs now with a recent back-dated day", () => {
    expect(salePostSkip(sold({ sold_at: "2026-12-22T17:00:00Z" }), ON, "manual", NOW)).toBeNull()
  })
  it("skips anything older than 3 days", () => {
    expect(salePostSkip(sold({ sold_at: "2026-12-19T17:00:00Z" }), ON, "manual", NOW)).toBe("too_old")
  })
})

describe("overDailyCap", () => {
  it("allows 5 a day", () => {
    expect(SALE_POST_DAILY_CAP).toBe(5)
    expect(overDailyCap(5)).toBe(false)
    expect(overDailyCap(6)).toBe(true)
  })
})

describe("salePostBody", () => {
  it("shows photo, title, marketplace, price, profit and the leaderboard name", () => {
    const body = salePostBody(sold(), { name: "UncFlips", showProfit: true, hasPhoto: true })
    expect(body.content).toBe("UncFlips just made a sale 🎉")
    expect(body.allowed_mentions).toEqual({ parse: [] })
    const e = body.embeds[0]
    expect(e.title).toBe("Pokemon Prismatic Evolutions ETB")
    expect(e.image).toEqual({ url: "attachment://sale.jpg" })
    expect(e.fields).toEqual([
      { name: "Sold on", value: "eBay", inline: true },
      { name: "Sale price", value: "$120.00", inline: true },
      // 12000 − (13.6% = 1632 + 40) − 600 label − 5000 cost = 4728
      { name: "Profit", value: "$47.28", inline: true },
    ])
  })
  it("leaves profit out when the seller turned it off or the cost is unknown", () => {
    const names = (b: ReturnType<typeof salePostBody>) => b.embeds[0].fields.map((f) => f.name)
    expect(names(salePostBody(sold(), { name: null, showProfit: false, hasPhoto: true }))).not.toContain("Profit")
    expect(names(salePostBody(sold({ cost_unknown: true }), { name: null, showProfit: true, hasPhoto: true }))).not.toContain("Profit")
  })
  it("falls back to 'A FlipLedger seller' and drops the image without a photo", () => {
    const body = salePostBody(sold({ quantity: 2 }), { name: null, showProfit: false, hasPhoto: false })
    expect(body.content).toBe("A FlipLedger seller just made a sale 🎉")
    expect(body.embeds[0].image).toBeUndefined()
    expect(body.embeds[0].fields[1]).toEqual({ name: "Sale price (2 units)", value: "$240.00", inline: true })
  })
  it("names in-person and preset-only sales", () => {
    expect(soldOnLabel({ sold_on: null, platform: "cash" })).toBe("In person")
    expect(soldOnLabel({ sold_on: null, platform: "mercari_depop" })).toBe("Mercari")
    expect(soldOnLabel({ sold_on: "poshmark", platform: "poshmark" })).toBe("Poshmark")
  })
})

/** In-memory storage + webhook, like the real table: one claim per sold row. */
function fakes(o: { webhookUrl?: string | null; item?: SalePostItem; prefs?: SalePrefs; status?: number; sendThrows?: boolean; alreadyToday?: number } = {}) {
  const claims = new Map<string, { status: string; error?: string }>()
  const sent: FormData[] = []
  const deps: SalePostDeps = {
    webhookUrl: o.webhookUrl === undefined ? "https://discord.test/hook" : o.webhookUrl,
    loadItem: async (id) => (o.item ?? sold({ id })),
    loadPrefs: async () => o.prefs ?? ON,
    claim: async (id) => (claims.has(id) ? false : (claims.set(id, { status: "pending" }), true)),
    countToday: async () => (o.alreadyToday ?? 0) + [...claims.values()].filter((c) => c.status === "pending" || c.status === "posted").length,
    setStatus: async (id, status, error) => void claims.set(id, { status, error }),
    displayName: async () => "UncFlips",
    photo: async () => new Blob(["jpg"], { type: "image/jpeg" }),
    send: async (_url, form) => {
      if (o.sendThrows) throw new Error("fetch failed https://discord.test/hook")
      sent.push(form)
      return o.status ?? 204
    },
  }
  return { deps, claims, sent }
}

describe("postSale", () => {
  it("posts one message with the photo attached", async () => {
    const f = fakes()
    expect(await postSale(f.deps, "item-1", "manual", NOW)).toBe("posted")
    expect(f.sent).toHaveLength(1)
    const payload = JSON.parse(String(f.sent[0].get("payload_json")))
    expect(payload.embeds[0].image.url).toBe("attachment://sale.jpg")
    expect(f.sent[0].get("files[0]")).toBeInstanceOf(Blob)
    expect(f.claims.get("item-1")?.status).toBe("posted")
  })
  it("does nothing when the webhook is unset", async () => {
    const f = fakes({ webhookUrl: null })
    expect(await postSale(f.deps, "item-1", "manual", NOW)).toBe("unset")
    expect(f.sent).toHaveLength(0)
    expect(f.claims.size).toBe(0)
  })
  it("never posts the same sale twice", async () => {
    const f = fakes()
    await postSale(f.deps, "item-1", "sync", NOW)
    expect(await postSale(f.deps, "item-1", "sync", NOW)).toBe("duplicate")
    expect(f.sent).toHaveLength(1)
  })
  it("doesn't post or claim when the seller is opted out", async () => {
    const f = fakes({ prefs: { on: false, showProfit: false, since: null } })
    expect(await postSale(f.deps, "item-1", "manual", NOW)).toBe("off")
    expect(f.sent).toHaveLength(0)
    expect(f.claims.size).toBe(0)
  })
  it("stops at 5 posts a day", async () => {
    const f = fakes()
    const results = []
    for (let i = 1; i <= 7; i++) results.push(await postSale(f.deps, `item-${i}`, "manual", NOW))
    expect(results).toEqual(["posted", "posted", "posted", "posted", "posted", "capped", "capped"])
    expect(f.sent).toHaveLength(5)
  })
  it("counts posts made earlier today toward the cap", async () => {
    const f = fakes({ alreadyToday: 5 })
    expect(await postSale(f.deps, "item-1", "manual", NOW)).toBe("capped")
    expect(f.sent).toHaveLength(0)
  })
  it("never throws on a Discord failure, and keeps the claim so it isn't retried into a double post", async () => {
    const down = fakes({ status: 500 })
    expect(await postSale(down.deps, "item-1", "manual", NOW)).toBe("failed")
    expect(down.claims.get("item-1")?.status).toBe("failed")
    const thrown = fakes({ sendThrows: true })
    expect(await postSale(thrown.deps, "item-1", "manual", NOW)).toBe("failed")
    expect(thrown.claims.get("item-1")?.error).not.toContain("discord.test")
  })
})
