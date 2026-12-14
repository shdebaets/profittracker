import { describe, expect, it } from "vitest"
import { nextSaleChecks } from "./sale-check-batch"

const list = ["a", "b", "c", "d", "e"].map((listingId) => ({ listingId }))
const ids = (after: string | null, size = 2) => nextSaleChecks(list, after, size).map((l) => l.listingId).join("")

describe("nextSaleChecks", () => {
  it("covers every listing over a few runs, then starts again", () => {
    expect([ids(null), ids("b"), ids("d"), ids("a")]).toEqual(["ab", "cd", "ea", "bc"])
  })
  it("carries on when the last one checked is gone, or was the last in the list", () => {
    expect([ids("bb"), ids("e"), ids("zz")]).toEqual(["cd", "ab", "ab"])
  })
  it("never repeats a listing in one run", () => {
    expect(ids("c", 100)).toBe("deabc")
  })
})
