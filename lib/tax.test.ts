import { describe, expect, it } from "vitest"
import {
  bracketFromIncome, estimatedTax, gapBreakdown, irsQuarters, taxReminderWindow, mileageLog, nextQuarter, periodReport, reconcile, salePlatform, scheduleC,
  taxSavings, yearPeriod, yearReport,
} from "./tax"
import type { CancelledSale, Expense, Item, Listing, Subscription } from "./types"

function item(p: Partial<Item>): Item {
  return {
    id: Math.random().toString(36), seq: 1, title: "Thing", status: "sold", quantity: 1, cost_cents: 0,
    cost_unknown: false, purchased_at: "2026-01-01T12:00:00Z", store: null, link_url: null, haul_id: null,
    sale_price_cents: 0, buyer_shipping_cents: 0, label_cost_cents: 0, fee_pct: 0, fee_fixed_cents: 0, sales_tax_cents: 0, refund_cents: 0, category: null, sold_on: null, shipped_at: null,
    platform: "ebay", sold_at: "2026-03-10T12:00:00", returnable: false, return_deadline: null, photo_paths: [],
    photo_urls: [], description: null, condition: null, brand: null, size: null, list_price_cents: null,
    listings: [], created_at: "2026-01-01T12:00:00Z", ...p,
  }
}

function expense(p: Partial<Expense>): Expense {
  return {
    id: Math.random().toString(36), kind: "expense", title: "Tape", category: "Packaging", amount_cents: 0,
    spent_at: "2026-02-01T12:00:00", miles: null, rate_cents: null, start_location: null, end_location: null, ...p,
  }
}

const now = new Date(2026, 10, 13) // Nov 13 2026

describe("salePlatform", () => {
  it("prefers the sold cross-listing's marketplace", () => {
    const l = { marketplace: "poshmark", status: "sold" } as Listing
    expect(salePlatform(item({ platform: "ebay", listings: [l] }))).toBe("poshmark")
  })
  it("falls back to the fee preset", () => {
    expect(salePlatform(item({ platform: "mercari_depop" }))).toBe("mercari")
    expect(salePlatform(item({ platform: "cash" }))).toBe("local")
    expect(salePlatform(item({ platform: "card" }))).toBe("other")
  })
})

describe("yearReport", () => {
  const items = [
    // eBay: $40 + $5 shipping, 10% fee, $6 label, $10 cost
    item({ sale_price_cents: 4000, buyer_shipping_cents: 500, fee_pct: 0.1, label_cost_cents: 600, cost_cents: 1000 }),
    item({ platform: "cash", sale_price_cents: 2000, cost_cents: 500 }),
    item({ sale_price_cents: 9999, sold_at: "2025-12-31T12:00:00" }), // other year
    item({ status: "inventory", cost_cents: 7000, sold_at: null }),
  ]
  const expenses = [
    expense({ amount_cents: 1200 }),
    expense({ category: "Meals", amount_cents: 2000 }),
    expense({ kind: "mileage", category: "Travel", miles: 10, rate_cents: 70, amount_cents: 700 }),
  ]
  const subs: Subscription[] = [{ id: "s", name: "Tool", amount_cents: 1000, active: true, started_at: "2026-09-01" }]
  const r = yearReport(items, expenses, subs, 2026, now)

  it("totals sales in the year by platform", () => {
    expect(r.totals.sales).toBe(2)
    expect(r.platforms.map((p) => p.platform)).toEqual(["ebay", "local"])
    const ebay = r.platforms[0]
    expect(ebay.gross).toBe(4500)
    expect(ebay.fees).toBe(450)
    expect(ebay.net).toBe(4500 - 450 - 600 - 1000)
  })

  it("counts mileage, expenses and subscription months", () => {
    expect(r.miles).toBe(10)
    expect(r.mileageCents).toBe(700)
    expect(r.expenseCents).toBe(3200)
    expect(r.subscriptionCents).toBe(3000) // Sep, Oct, Nov
    expect(r.netProfit).toBe(r.totals.net - 700 - 3200 - 3000)
  })

  it("tax savings = write-offs × bracket", () => {
    const t = taxSavings(r, 0.22)
    expect(t.deductions).toBe(700 + 3200 + 3000 + 1500)
    expect(t.savings).toBe(Math.round(t.deductions * 0.22))
  })

  it("maps Schedule C lines and halves meals", () => {
    const lines = scheduleC(r)
    const get = (line: string) => lines.filter((l) => l.line === line).reduce((a, l) => a + l.cents, 0)
    expect(get("1")).toBe(6500)
    expect(get("4")).toBe(1500)
    expect(get("9")).toBe(700)
    expect(get("10")).toBe(450)
    expect(get("22")).toBe(1200)
    expect(get("24b")).toBe(1000)
    expect(get("31")).toBe(6500 - 1500 - (700 + 450 + 1200 + 1000 + 600 + 3000))
  })

  it("reconciles against an entered 1099-K", () => {
    const rows = reconcile(r, { ebay: 4800 })
    expect(rows).toHaveLength(1) // cash sales get no 1099-K
    expect(rows[0]).toMatchObject({ platform: "ebay", reported: 4800, reportedEntered: true, unexplained: 300 })
    const unentered = reconcile(r, {})[0]
    expect(unentered).toMatchObject({ reported: 4500, reportedEntered: false, unexplained: 0 })
  })
})

describe("quarters", () => {
  it("uses the IRS periods and due dates", () => {
    const q = irsQuarters(2026)
    expect(q[1].period.to).toEqual(new Date(2026, 5, 1))
    expect(q[3].due).toEqual(new Date(2027, 0, 15))
  })
  it("finds the next due quarter, including last year's Q4 in early January", () => {
    expect(nextQuarter(now)).toMatchObject({ n: 4, year: 2026 })
    expect(nextQuarter(new Date(2027, 0, 10))).toMatchObject({ n: 4, year: 2026 })
    expect(nextQuarter(new Date(2027, 0, 16))).toMatchObject({ n: 1, year: 2027 })
  })
  it("estimates SE + income tax and ignores losses", () => {
    const e = estimatedTax(100_000, 0.22)
    expect(e.se).toBe(Math.round(100_000 * 0.9235 * 0.153))
    expect(e.income).toBe(Math.round((100_000 - e.se / 2) * 0.22))
    expect(estimatedTax(-5000, 0.22).total).toBe(0)
  })
  it("reports a single period", () => {
    const r = periodReport([item({ sale_price_cents: 1000 })], [], [], irsQuarters(2026)[0].period, now)
    expect(r.totals.gross).toBe(1000)
    expect(periodReport([item({ sale_price_cents: 1000 })], [], [], yearPeriod(2025), now).totals.sales).toBe(0)
  })
})

describe("mileageLog", () => {
  it("lists the year's trips in date order with locations", () => {
    const log = mileageLog(
      [
        expense({ kind: "mileage", title: "Mileage: Thrift Store Sourcing", spent_at: "2026-05-02T12:00:00", miles: 12.4, rate_cents: 70, amount_cents: 868, start_location: "Home", end_location: "Goodwill" }),
        expense({ kind: "mileage", title: "Mileage: Supply Run", spent_at: "2026-01-02T12:00:00", miles: 3, rate_cents: 70, amount_cents: 210 }),
        expense({ amount_cents: 500 }),
      ],
      2026,
    )
    expect(log).toHaveLength(2)
    expect(log[0]["Business purpose"]).toBe("Supply Run")
    expect(log[1]).toMatchObject({ "Start location": "Home", "End location": "Goodwill", Miles: "12.4", Deduction: "8.68" })
  })
})

describe("taxReminderWindow", () => {
  it("sends the week-before reminder anywhere from 7 to 2 days out, so a missed cron day still sends", () => {
    for (const d of [7, 6, 5, 4, 3, 2]) expect(taxReminderWindow(d)).toBe(7)
  })
  it("sends the day-before reminder on the last day and the due date", () => {
    expect(taxReminderWindow(1)).toBe(1)
    expect(taxReminderWindow(0)).toBe(1)
  })
  it("stays quiet outside the window", () => {
    for (const d of [8, 30, -1]) expect(taxReminderWindow(d)).toBeNull()
  })
})

describe("1099-K gap: sales tax, refunds, cancelled sales", () => {
  const cancel = (p: Partial<CancelledSale>): CancelledSale => ({
    id: "c", platform: "poshmark", cancelled_at: "2026-05-01T12:00:00", gross_cents: 0, title: null, external_id: null, ...p,
  })
  const items = [
    // Posh sale: $100 + $8 tax collected, $15 fee, cost $40, $10 refunded
    item({ platform: "poshmark_amz", sale_price_cents: 10000, sales_tax_cents: 800, fee_pct: 0.15, cost_cents: 4000, refund_cents: 1000 }),
    // Facebook shipped sale counts as Facebook, not local
    item({ platform: "facebook", sale_price_cents: 5000, fee_pct: 0.1 }),
    // Cash sale: income, no 1099-K
    item({ platform: "cash", sale_price_cents: 2000 }),
  ]
  const cancelled = [cancel({ gross_cents: 3000 }), cancel({ gross_cents: 999, cancelled_at: "2025-12-31T12:00:00" })]
  const r = yearReport(items, [expense({ amount_cents: 500 })], [], 2026, now, cancelled)

  it("splits refunds out of profit and keeps sales tax and cancellations off income", () => {
    expect(salePlatform(items[1])).toBe("facebook")
    const posh = r.platforms.find((p) => p.platform === "poshmark")!
    expect(posh).toMatchObject({ gross: 10000, salesTax: 800, refunds: 1000, cancelled: 3000, fees: 1500, cogs: 4000 })
    expect(posh.net).toBe(10000 - 1500 - 4000 - 1000)
  })

  it("expects the 1099-K to include sales tax and cancelled sales", () => {
    const rows = reconcile(r, { poshmark: 14000 })
    const posh = rows.find((x) => x.platform === "poshmark")!
    expect(posh.expected).toBe(10000 + 800 + 3000)
    expect(posh.unexplained).toBe(200)
    expect(rows.find((x) => x.platform === "facebook")!.reported).toBe(5000)
  })

  it("walks from the IRS number to net profit", () => {
    const steps = gapBreakdown(r, reconcile(r, { poshmark: 14000 }))
    const start = steps[0].cents
    const subtotal = steps.find((s) => s.kind === "subtotal")!
    const end = steps.at(-1)!
    // Every minus step between start and subtotal accounts for the difference.
    const i = steps.indexOf(subtotal)
    expect(start - steps.slice(1, i).reduce((a, s) => a + s.cents, 0)).toBe(subtotal.cents)
    expect(subtotal.cents - steps.slice(i + 1, -1).reduce((a, s) => a + s.cents, 0)).toBe(end.cents)
    expect(end.cents).toBe(r.netProfit)
    expect(start).toBe(14000 + 5000)
  })

  it("puts refunds on Schedule C line 2", () => {
    const lines = scheduleC(r)
    expect(lines.find((l) => l.line === "2")!.cents).toBe(1000)
    expect(lines.find((l) => l.line === "7")!.cents).toBe(r.totals.gross - 1000 - r.totals.cogs)
  })
})

describe("bracketFromIncome (2026 IRS tables)", () => {
  const $ = (d: number) => d * 100
  it("takes off the standard deduction first", () => {
    expect(bracketFromIncome($(70_000), "single")).toMatchObject({ rate: 0.22, taxableCents: $(53_900) })
    expect(bracketFromIncome($(70_000), "mfj")).toMatchObject({ rate: 0.12, taxableCents: $(37_800) })
    expect(bracketFromIncome($(70_000), "hoh")).toMatchObject({ rate: 0.12, taxableCents: $(45_850) })
  })
  it("is 10% when income is under the standard deduction", () => {
    expect(bracketFromIncome(0, "single")).toMatchObject({ rate: 0.1, taxableCents: 0 })
    expect(bracketFromIncome($(10_000), "mfj")).toMatchObject({ rate: 0.1, taxableCents: 0 })
  })
  it("moves up only once taxable income is over a bracket start", () => {
    const cases: [Parameters<typeof bracketFromIncome>[1], number, number[]][] = [
      ["single", 16_100, [12_400, 50_400, 105_700, 201_775, 256_225, 640_600]],
      ["mfj", 32_200, [24_800, 100_800, 211_400, 403_550, 512_450, 768_700]],
      ["hoh", 24_150, [17_700, 67_450, 105_700, 201_750, 256_200, 640_600]],
    ]
    const rates = [0.1, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37]
    for (const [status, deduction, starts] of cases) {
      starts.forEach((start, i) => {
        expect(bracketFromIncome($(deduction + start), status).rate).toBe(rates[i])
        expect(bracketFromIncome($(deduction + start) + 1, status).rate).toBe(rates[i + 1])
      })
    }
  })
})

describe("ad / promotion costs on taxes (row 355)", () => {
  const r = yearReport([item({ sale_price_cents: 5000, cost_cents: 1000, ad_cost_cents: 400 })], [], [], 2026, now)
  it("totals them and takes them off profit", () => {
    expect(r.totals.ads).toBe(400)
    expect(r.totals.net).toBe(5000 - 1000 - 400)
  })
  it("puts them on Schedule C line 8 (Advertising)", () => {
    const lines = scheduleC(r)
    expect(lines.find((l) => l.line === "8")!.cents).toBe(400)
    expect(lines.find((l) => l.line === "31")!.cents).toBe(5000 - 1000 - 400)
  })
  it("shows them as a step from 1099-K gross to profit", () => {
    const steps = gapBreakdown(r, reconcile(r, {}))
    expect(steps.find((s) => s.label === "Ad / promotion costs")!.cents).toBe(400)
    expect(steps.at(-1)!.cents).toBe(r.netProfit)
  })
})
