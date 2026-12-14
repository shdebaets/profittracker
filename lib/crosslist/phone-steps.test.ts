import { describe, expect, it } from "vitest"
import type { MarketplaceId } from "@/lib/marketplaces/registry"
import { isOnSite, nextSite } from "./phone-steps"

const order: MarketplaceId[] = ["mercari", "facebook", "depop"]
const on = (marketplace: string, status = "active") => ({ marketplace, status })

describe("nextSite", () => {
  it("goes to the next site the item isn't on", () => {
    expect(nextSite(order, [], "mercari")).toBe("facebook")
    expect(nextSite(order, [on("facebook")], "mercari")).toBe("depop")
  })
  it("wraps around to sites that were skipped", () => expect(nextSite(order, [on("depop")], "facebook")).toBe("mercari"))
  it("is done when the item is on all of them", () => expect(nextSite(order, [on("facebook"), on("depop")], "mercari")).toBeNull())
  it("offers a site again once its listing ended", () => {
    expect(isOnSite([on("facebook", "ended")], "facebook")).toBe(false)
    expect(isOnSite([on("facebook", "delist_pending")], "facebook")).toBe(true)
  })
})
