import { beforeEach, describe, expect, it, vi } from "vitest"
import { planImport, type ImportCandidate } from "./plan"
import { findRelists, MAX_RELIST_LOOKUPS } from "./relist"

const HAT = "11111111-1111-4111-8111-111111111111"
const HAT2 = "22222222-2222-4222-8222-222222222222"
const OLD = "306000000001"
const NEW = "306000000002"
const NEW2 = "306000000003"
const url = (n: string) => `https://www.ebay.com/itm/${n}`
const live = (id: string, o: { title?: string; sku?: string } = {}) => ({
  marketplace: "ebay" as const, externalId: id, url: url(id), title: o.title ?? "Red Hat", description: "",
  priceCents: 2500, brand: "", size: "", condition: null, photoUrl: null, sku: o.sku ?? null,
})
const item = (id = HAT, o: { title?: string; status?: string } = {}) => ({ id, title: "Red hat", status: "inventory", ...o })
const row = (o: { item_id?: string; n?: string; status?: string; marketplace?: string } = {}) => ({
  item_id: o.item_id ?? HAT, marketplace: o.marketplace ?? "ebay", external_url: url(o.n ?? OLD), status: o.status ?? "delisted",
  price_cents: 3000, delisted_at: "2026-12-01T00:00:00Z",
})
type Existing = Parameters<typeof findRelists>[1]

const parentOf = vi.fn<(id: string) => Promise<string | null>>()
beforeEach(() => {
  parentOf.mockReset().mockResolvedValue(null) // no return: Vitest would call it as a cleanup
})

/** What importing would do: each listing's number and, for a relist, the item it goes back on. */
async function run(found: ReturnType<typeof live>[], existing: Existing) {
  const { candidates, questions } = await findRelists(found, existing, parentOf)
  const p = planImport(candidates, existing)
  const ids = (l: ImportCandidate[]) => l.map((c) => c.externalId)
  return {
    create: ids(p.create), skip: ids(p.skip), link: p.link.map((l) => [l.candidate.externalId, l.itemId]),
    relist: p.relist.map((l) => [l.candidate.externalId, l.itemId]), questions: questions.map((q) => [q.externalId, q.itemId]),
  }
}
const nothing = { create: [], skip: [], link: [], relist: [], questions: [] }

describe("relisted on eBay", () => {
  it("goes back on its item when eBay names the ended listing as the original", async () => {
    parentOf.mockResolvedValue(OLD)
    expect(await run([live(NEW)], { items: [item()], listings: [row()] })).toEqual({ ...nothing, relist: [[NEW, HAT]] })
  })

  it("goes back on its item by FlipLedger's own SKU, without asking eBay, even with a new title", async () => {
    expect(await run([live(NEW, { sku: HAT.toUpperCase(), title: "Other words" })], { items: [item()], listings: [row()] })).toEqual({ ...nothing, relist: [[NEW, HAT]] })
    expect(parentOf).not.toHaveBeenCalled()
  })

  it("picks the right one of two same-title items when eBay names the original", async () => {
    parentOf.mockResolvedValue("306000000009")
    const out = await run([live(NEW)], { items: [item(), item(HAT2)], listings: [row(), row({ item_id: HAT2, n: "306000000009" })] })
    expect(out).toEqual({ ...nothing, relist: [[NEW, HAT2]] })
  })

  it("eBay's answer beats a same-title item that was never on eBay", async () => {
    parentOf.mockResolvedValue(OLD)
    expect(await run([live(NEW)], { items: [item(HAT2), item()], listings: [row()] })).toEqual({ ...nothing, relist: [[NEW, HAT]] })
  })
})

describe("same title, but eBay can't confirm a relist", () => {
  it.each([["no original", null], ["some other original", "306000000077"]])("asks the seller, and is a new item until they say so (%s)", async (_, parent) => {
    parentOf.mockResolvedValue(parent)
    const existing = { items: [item()], listings: [row()] }
    expect(await run([live(NEW)], existing)).toEqual({ ...nothing, create: [NEW], questions: [[NEW, HAT]] })
    const { candidates, questions } = await findRelists([live(NEW)], existing, parentOf)
    expect(questions[0]).toMatchObject({ title: "Red Hat", priceCents: 2500, oldPriceCents: 3000, endedAt: "2026-12-01T00:00:00Z" })
    expect(planImport([{ ...candidates[0], relistOf: HAT }], existing)).toMatchObject({ create: [], relist: [{ itemId: HAT }] })
  })

  it("asks when the lookup fails", async () => {
    parentOf.mockImplementation(async () => { throw new Error("down") })
    expect((await run([live(NEW)], { items: [item()], listings: [row()] })).questions).toEqual([[NEW, HAT]])
  })

  it("never guesses between several listings or several items with the title", async () => {
    expect(await run([live(NEW), live(NEW2)], { items: [item()], listings: [row()] })).toEqual({ ...nothing, create: [NEW, NEW2] })
    expect(await run([live(NEW)], { items: [item(), item(HAT2)], listings: [row(), row({ item_id: HAT2, n: "306000000009" })] })).toEqual({ ...nothing, create: [NEW] })
  })

  it("one ended listing relisted twice, or one SKU on two listings, proves nothing", async () => {
    parentOf.mockResolvedValue(OLD)
    expect(await run([live(NEW), live(NEW2)], { items: [item()], listings: [row()] })).toEqual({ ...nothing, create: [NEW, NEW2] })
    expect(await run([live(NEW, { sku: HAT }), live(NEW2, { sku: HAT })], { items: [item()], listings: [row()] })).toEqual(nothing)
  })

  it("doesn't ask about different titles, or look them up", async () => {
    expect(await run([live(NEW, { title: "Blue hat" })], { items: [item()], listings: [row()] })).toEqual({ ...nothing, create: [NEW] })
    expect(parentOf).not.toHaveBeenCalled()
  })
})

describe("rows that must never be taken over", () => {
  it.each(["active", "sold", "error", "delist_pending", "draft"])("an eBay row that is %s", async (status) => {
    parentOf.mockResolvedValue(OLD)
    const existing = { items: [item()], listings: [row({ status })] }
    expect(await run([live(NEW)], existing)).toEqual({ ...nothing, create: [NEW] })
    expect(await run([live(NEW, { sku: HAT })], existing)).toEqual(nothing)
    // The row changed after the preview: skip the listing rather than double the item.
    expect(planImport([{ ...live(NEW), relistOf: HAT }], existing)).toMatchObject({ create: [], relist: [], skip: [{ externalId: NEW }] })
  })

  it("a sold item's ended row", async () => {
    parentOf.mockResolvedValue(OLD)
    const existing = { items: [item(HAT, { status: "sold" })], listings: [row()] }
    expect(await run([live(NEW)], existing)).toEqual({ ...nothing, create: [NEW] })
    expect(planImport([{ ...live(NEW), relistOf: HAT }], existing).relist).toEqual([])
  })

  it("another marketplace's ended row", async () => {
    expect(await run([live(NEW)], { items: [item()], listings: [row({ marketplace: "poshmark" })] })).toEqual({ ...nothing, link: [[NEW, HAT]] })
    const posh = { ...live(NEW), marketplace: "poshmark" as const, relistOf: HAT }
    expect(planImport([posh], { items: [item()], listings: [row()] }).relist).toEqual([])
  })

  it("the same row twice", () => {
    const p = planImport([{ ...live(NEW), relistOf: HAT }, { ...live(NEW2), relistOf: HAT }], { items: [item()], listings: [row()] })
    expect([p.relist.length, p.skip.length]).toEqual([1, 1])
  })

  it("a listing that is already tracked is skipped", async () => {
    expect(await run([live(OLD)], { items: [item()], listings: [row({ status: "active" })] })).toEqual({ ...nothing, skip: [OLD] })
    expect(parentOf).not.toHaveBeenCalled()
  })
})

it("looks up a limited number; the rest become questions", async () => {
  const n = MAX_RELIST_LOOKUPS + 3
  const id = (i: number) => `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`
  const seq = Array.from({ length: n }, (_, i) => i)
  parentOf.mockImplementation(async (x) => String(Number(x) - 1000))
  const out = await run(seq.map((i) => live(String(306000001000 + i), { title: `Thing ${i}` })), {
    items: seq.map((i) => item(id(i), { title: `Thing ${i}` })),
    listings: seq.map((i) => row({ item_id: id(i), n: String(306000000000 + i) })),
  })
  expect(parentOf).toHaveBeenCalledTimes(MAX_RELIST_LOOKUPS)
  expect([out.relist.length, out.questions.length, out.create.length]).toEqual([MAX_RELIST_LOOKUPS, 3, 3])
})
