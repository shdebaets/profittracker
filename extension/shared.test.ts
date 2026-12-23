import { beforeAll, describe, expect, it } from "vitest"

type FLT = {
  facebookCondition(c: string | null): string | null
  facebookPrice(cents: number | null): string
  listingText(l: { description?: string; condition?: string | null; brand?: string; size?: string }): string
  findListingHref(links: { href: string; textContent: string }[], title: string, pattern?: RegExp, origin?: string): string | null
  norm(s: string): string
  listingId(m: string, url: string | null): string | null
  conditionChoices(m: string, c: string | null): string[]
  wholeDollars(cents: number | null): string
  guessCategory(i: { title?: string; description?: string }): { dept: string | null; kind: string | null }
  categoryPath(m: string, g: { dept: string | null; kind: string | null }): string[][] | null
  categoryPaths(m: string, l: { title?: string; description?: string; categoryPaths?: Record<string, string[]> }): string[][][]
  siteTitle(m: string, l: { title: string; facebookTitle?: string }): string
  mercariShippingChoices(s: unknown): { payer: string[]; method: string[] } | null
}
let FL: FLT

beforeAll(async () => {
  // shared.js is a classic script that hangs its helpers off globalThis.FL.
  await import("./shared.js")
  FL = (globalThis as unknown as { FL: FLT }).FL
})

describe("extension shared helpers", () => {
  it("maps FlipLedger conditions to Facebook's menu", () => {
    expect(FL.facebookCondition("new_with_tags")).toBe("New")
    expect(FL.facebookCondition("new")).toBe("New")
    expect(FL.facebookCondition("like_new")).toBe("Used - Like New")
    expect(FL.facebookCondition("good")).toBe("Used - Good")
    expect(FL.facebookCondition("fair")).toBe("Used - Fair")
    expect(FL.facebookCondition(null)).toBeNull()
  })

  it("rounds prices to whole dollars", () => {
    expect(FL.facebookPrice(4500)).toBe("45")
    expect(FL.facebookPrice(1250)).toBe("13")
    expect(FL.facebookPrice(null)).toBe("")
  })

  it("builds the description with item facts", () => {
    expect(FL.listingText({ description: " Pit to pit 25in ", condition: "good", brand: "Nike", size: "L" })).toBe(
      "Pit to pit 25in\n\nCondition: Good\nBrand: Nike\nSize: L",
    )
    expect(FL.listingText({ description: "" })).toBe("")
  })

  it("finds the new listing's link by title, ignoring other links", () => {
    const links = [
      { href: "https://www.facebook.com/marketplace/you/selling", textContent: "Vintage Nike Windbreaker" },
      { href: "https://www.facebook.com/marketplace/item/111/?ref=x", textContent: "Levi's 501 Jeans $30" },
      { href: "/marketplace/item/222/?ref=selling", textContent: "Vintage Nike Windbreaker Size L · $45 · Listed just now" },
    ]
    expect(FL.findListingHref(links, "Vintage Nike Windbreaker Size L")).toBe("https://www.facebook.com/marketplace/item/222")
    expect(FL.findListingHref(links, "Something else")).toBeNull()
  })

  it("matches titles Facebook truncated", () => {
    const links = [{ href: "/marketplace/item/333/", textContent: "Super long vintage Nike windbreaker jacket 90s colorblock…" }]
    expect(FL.findListingHref(links, "Super long vintage Nike windbreaker jacket 90s colorblock size L excellent")).toBe(
      "https://www.facebook.com/marketplace/item/333",
    )
  })

  it("offers condition fallbacks per marketplace", () => {
    expect(FL.conditionChoices("poshmark", "new_with_tags")).toEqual(["New With Tags", "NWT"])
    expect(FL.conditionChoices("poshmark", "new")[0]).toBe("New Without Tags")
    expect(FL.conditionChoices("mercari", "like_new")).toEqual(["Like new"])
    expect(FL.conditionChoices("mercari", null)).toEqual([])
    expect(FL.conditionChoices("depop", "good")).toEqual([])
  })

  it("rounds to whole dollars", () => {
    expect(FL.wholeDollars(2999)).toBe("30")
    expect(FL.wholeDollars(0)).toBe("0")
  })

  it("finds Poshmark and Mercari listing links", () => {
    const posh = [
      { href: "/closet/someone", textContent: "Vintage Nike Windbreaker" },
      { href: "/listing/Vintage-Nike-Windbreaker-L-65a1b2c3d4e5f6a7b8c9d0e1?src=closet", textContent: "Vintage Nike Windbreaker L $45" },
    ]
    expect(FL.findListingHref(posh, "Vintage Nike Windbreaker L", /\/listing\/[^/?#]*-[0-9a-f]{24}/, "https://poshmark.com")).toBe(
      "https://poshmark.com/listing/Vintage-Nike-Windbreaker-L-65a1b2c3d4e5f6a7b8c9d0e1",
    )
    const mercari = [{ href: "https://www.mercari.com/us/item/m12345678901/?ref=mypage", textContent: "Levi's 501 Jeans 32x30" }]
    expect(FL.findListingHref(mercari, "Levi's 501 Jeans 32x30", /\/(us\/)?item\/m\d+/, "https://www.mercari.com")).toBe(
      "https://www.mercari.com/us/item/m12345678901",
    )
  })

  it("reads the listing ID out of each site's links", () => {
    expect(FL.listingId("facebook", "https://www.facebook.com/marketplace/item/222")).toBe("222")
    expect(FL.listingId("poshmark", "https://poshmark.com/listing/Nike-Jacket-6ae39b435ac6f2cd42f32233")).toBe("6ae39b435ac6f2cd42f32233")
    expect(FL.listingId("mercari", "https://www.mercari.com/us/item/m12215929581/")).toBe("m12215929581")
    expect(FL.listingId("poshmark", "https://poshmark.com/closet/someone")).toBeNull()
    expect(FL.listingId("depop", "https://www.depop.com/products/x")).toBeNull()
    expect(FL.listingId("mercari", null)).toBeNull()
  })

  it("guesses what an item is from its title", () => {
    const g = (title: string, description = "") => FL.guessCategory({ title, description })
    expect(g("Nike Air Jordan 4 Retro Men's Size 10")).toEqual({ dept: "men", kind: "sneakers" })
    expect(g("Jordan Essentials Hoodie Mens XL")).toEqual({ dept: "men", kind: "hoodies" })
    expect(g("Women's Free People Maxi Dress")).toEqual({ dept: "women", kind: "dresses" })
    expect(g("Allen Edmonds dress shoes 11")).toEqual({ dept: null, kind: "shoes" })
    expect(g("Levi's 501 boot cut jeans")).toEqual({ dept: null, kind: "jeans" })
    expect(g("Nike Dunk Low GS size 6Y")).toEqual({ dept: "kids", kind: "sneakers" })
    expect(g("Lululemon Align leggings women 6")).toEqual({ dept: "women", kind: "pants" })
    expect(g("Coach crossbody bag")).toEqual({ dept: null, kind: "bags" })
    expect(g("Mario Kart 8 Nintendo Switch game")).toEqual({ dept: null, kind: "video_games" })
    expect(g("PS5 Disc Edition console bundle")).toEqual({ dept: null, kind: "consoles" })
    expect(g("Pokemon cards Charizard PSA 9")).toEqual({ dept: null, kind: "trading_cards" })
    expect(g("Laptop Dell XPS 13")).toEqual({ dept: null, kind: "computers" })
    expect(g("Midi skirt")).toEqual({ dept: "women", kind: "skirts" })
    expect(g("Mystery lot", "vintage band tee")).toEqual({ dept: null, kind: "tops" })
    expect(g("Something unusual")).toEqual({ dept: null, kind: null })
  })

  it("turns a guess into each site's category menu choices", () => {
    expect(FL.categoryPath("facebook", { dept: "men", kind: "sneakers" })).toEqual([["Men's Clothing & Shoes"]])
    expect(FL.categoryPath("facebook", { dept: null, kind: "bags" })).toEqual([["Bags & Luggage"]])
    expect(FL.categoryPath("facebook", { dept: null, kind: "consoles" })).toEqual([["Video Games"]])
    expect(FL.categoryPath("poshmark", { dept: "women", kind: "sneakers" })).toEqual([["Women"], ["Shoes"], ["Sneakers"]])
    expect(FL.categoryPath("poshmark", { dept: null, kind: "consoles" })).toEqual([["Electronics"], ["Video Games & Consoles"]])
    expect(FL.categoryPath("mercari", { dept: "men", kind: "jeans" })).toEqual([["Men"], ["Jeans"]])
    // Clothing without a department is left for the seller rather than guessed.
    expect(FL.categoryPath("poshmark", { dept: null, kind: "tops" })).toBeNull()
    expect(FL.categoryPath("facebook", { dept: null, kind: "tops" })).toBeNull()
    expect(FL.categoryPath("mercari", { dept: null, kind: null })).toBeNull()
    expect(FL.categoryPath("depop", { dept: "men", kind: "tops" })).toBeNull()
  })

  it("tries the AI's category path before the title guess", () => {
    const l = { title: "Nike Air Max 90 mens size 10 sneakers", categoryPaths: { mercari: ["Men", "Shoes", " Athletic "] } }
    const paths = FL.categoryPaths("mercari", l)
    expect(paths[0]).toEqual([["Men"], ["Shoes"], ["Athletic"]])
    expect(paths[1]).toEqual(FL.categoryPath("mercari", FL.guessCategory(l)))
    expect(FL.categoryPaths("poshmark", { title: "mystery thing" })).toEqual([])
  })

  it("uses the AI's short Facebook title only on Facebook", () => {
    const l = { title: "Nike Air Max 90 Mens Size 10 White CW1234-100", facebookTitle: "Nike Air Max 90 sneakers" }
    expect(FL.siteTitle("facebook", l)).toBe("Nike Air Max 90 sneakers")
    expect(FL.siteTitle("mercari", l)).toBe(l.title)
    expect(FL.siteTitle("facebook", { title: "Lamp" })).toBe("Lamp")
  })

  it("turns the saved Mercari shipping choice into option texts, or null when unset", () => {
    expect(FL.mercariShippingChoices(null)).toBeNull()
    expect(FL.mercariShippingChoices({ payer: "buyer" })).toBeNull()
    expect(FL.mercariShippingChoices({ payer: "x", method: "own" })).toBeNull()
    const buyer = FL.mercariShippingChoices({ payer: "buyer", method: "prepaid" })!
    expect(buyer.payer[0]).toBe("Buyer")
    expect(buyer.method[0]).toBe("Prepaid label")
    const seller = FL.mercariShippingChoices({ payer: "seller", method: "own" })!
    expect(seller.payer[0]).toBe("Seller")
    expect(seller.method[0]).toBe("Ship on your own")
  })
})
