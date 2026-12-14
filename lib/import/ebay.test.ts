import { describe, expect, it } from "vitest"
import { activeListRequest, EbayListError, largePhoto, parseActiveList, xmlText } from "./ebay"
import { listingKey, planImport } from "./plan"

// Shaped like a real GetMyeBaySelling answer (trimmed): one fixed-price listing, one with
// a FlipLedger SKU, one auction, and junk that must be skipped.
const page = (items: string, pages = 1) => `<?xml version="1.0" encoding="UTF-8"?>
<GetMyeBaySellingResponse xmlns="urn:ebay:apis:eBLBaseComponents">
  <Timestamp>2026-12-10T16:00:00.000Z</Timestamp><Ack>Success</Ack><Version>1349</Version>
  <ActiveList>
    <ItemArray>${items}</ItemArray>
    <PaginationResult><TotalNumberOfPages>${pages}</TotalNumberOfPages><TotalNumberOfEntries>3</TotalNumberOfEntries></PaginationResult>
  </ActiveList>
</GetMyeBaySellingResponse>`

const item = (o: { id: string; title: string; price?: string; qty?: string; sku?: string; pic?: string; cond?: string; bin?: string }) => `
<Item>
  <BuyItNowPrice currencyID="USD">${o.bin ?? "0.0"}</BuyItNowPrice>
  <ItemID>${o.id}</ItemID>
  <ListingDetails><ViewItemURL>https://www.ebay.com/itm/${o.id}</ViewItemURL></ListingDetails>
  <Quantity>${o.qty ?? "1"}</Quantity>
  <SellingStatus><CurrentPrice currencyID="USD">${o.price ?? "10.00"}</CurrentPrice></SellingStatus>
  ${o.sku ? `<SKU>${o.sku}</SKU>` : ""}
  <Title>${o.title}</Title>
  <QuantityAvailable>${o.qty ?? "1"}</QuantityAvailable>
  ${o.cond ? `<ConditionID>${o.cond}</ConditionID>` : ""}
  ${o.pic ? `<PictureDetails><GalleryURL>${o.pic}</GalleryURL></PictureDetails>` : ""}
</Item>`

describe("eBay active listings (row 269)", () => {
  it("reads fixed-price listings with price, quantity, photo and condition", () => {
    const { listings, totalPages } = parseActiveList(
      page(
        item({ id: "306123456789", title: "Nike Air Max 90 Men&apos;s Size 10 &amp; Box", price: "84.99", qty: "3", pic: "https://i.ebayimg.com/images/g/abc/s-l140.jpg", cond: "3000" }) +
          item({ id: "306123456790", title: "Lego Set", sku: "0b0e5a8e-7d4c-4f43-9a3e-1f5a2c3b4d5e" }),
        2,
      ),
    )
    expect(totalPages).toBe(2)
    expect(listings).toHaveLength(2)
    expect(listings[0]).toEqual({
      marketplace: "ebay",
      externalId: "306123456789",
      url: "https://www.ebay.com/itm/306123456789",
      title: "Nike Air Max 90 Men's Size 10 & Box",
      description: "",
      priceCents: 8499,
      brand: "",
      size: "",
      condition: "good",
      photoUrl: "https://i.ebayimg.com/images/g/abc/s-l1600.jpg",
      quantity: 3,
      sku: null,
    })
    expect(listings[1].sku).toBe("0b0e5a8e-7d4c-4f43-9a3e-1f5a2c3b4d5e")
  })

  it("skips rows without an item number or title, and ignores photos off eBay's image host", () => {
    const { listings } = parseActiveList(
      page(item({ id: "abc", title: "Bad id" }) + item({ id: "306000000001", title: "" }) + item({ id: "306000000002", title: "Ok", pic: "https://evil.example/s-l140.jpg" })),
    )
    expect(listings.map((l) => l.externalId)).toEqual(["306000000002"])
    expect(listings[0].photoUrl).toBeNull()
  })

  it("handles an empty store", () => {
    expect(parseActiveList(page("")).listings).toEqual([])
    expect(parseActiveList(`<GetMyeBaySellingResponse><Ack>Success</Ack></GetMyeBaySellingResponse>`).listings).toEqual([])
  })

  it("throws eBay's message on Failure", () => {
    const xml = `<GetMyeBaySellingResponse><Ack>Failure</Ack><Errors><ShortMessage>Invalid token</ShortMessage><LongMessage>Auth token is invalid.</LongMessage><ErrorCode>931</ErrorCode><SeverityCode>Error</SeverityCode></Errors></GetMyeBaySellingResponse>`
    expect(() => parseActiveList(xml)).toThrow(EbayListError)
    expect(() => parseActiveList(xml)).toThrow("Auth token is invalid.")
  })

  it("builds a paged ActiveList request", () => {
    const body = activeListRequest(3)
    expect(body).toContain("<PageNumber>3</PageNumber>")
    expect(body).toContain("<EntriesPerPage>200</EntriesPerPage>")
    expect(body).toContain("<ActiveList><Include>true</Include>")
  })

  it("decodes XML text", () => {
    expect(xmlText("<![CDATA[a & b]]>")).toBe("a & b")
    expect(xmlText("&#39;x&#x27; &lt;3")).toBe("'x' <3")
  })

  it("only upsizes eBay's own photos", () => {
    expect(largePhoto("https://i.ebayimg.com/thumbs/images/g/x/s-l225.webp")).toBe("https://i.ebayimg.com/thumbs/images/g/x/s-l1600.webp")
    expect(largePhoto("http://i.ebayimg.com/a/s-l140.jpg")).toBeNull()
    expect(largePhoto(null)).toBeNull()
  })
})

describe("planning an eBay import", () => {
  const c = (id: string, title: string) => ({
    marketplace: "ebay" as const, externalId: id, url: `https://www.ebay.com/itm/${id}`, title, description: "",
    priceCents: 1000, brand: "", size: "", condition: null, photoUrl: null,
  })

  it("keys eBay listing links by item number, including FlipLedger's own and slugged links", () => {
    expect(listingKey("ebay", "https://www.ebay.com/itm/306123456789")).toBe("ebay:306123456789")
    expect(listingKey("ebay", "https://www.ebay.com/itm/Nike-Air-Max/306123456789?hash=x")).toBe("ebay:306123456789")
    expect(listingKey("ebay", "https://sandbox.ebay.com/itm/110551234567")).toBe("ebay:110551234567")
    expect(listingKey("ebay", null)).toBeNull()
  })

  it("skips listings already tracked, links same-title items, creates the rest", () => {
    const p = planImport([c("306000000001", "Tracked"), c("306000000002", "Levi's 501"), c("306000000003", "New one")], {
      items: [{ id: "i-levis", title: "levis 501", status: "inventory" }],
      listings: [{ item_id: "i-tracked", marketplace: "ebay", external_url: "https://www.ebay.com/itm/306000000001", status: "active" }],
    })
    expect(p.skip.map((x) => x.externalId)).toEqual(["306000000001"])
    expect(p.link).toEqual([{ candidate: expect.objectContaining({ externalId: "306000000002" }), itemId: "i-levis" }])
    expect(p.create.map((x) => x.externalId)).toEqual(["306000000003"])
  })

  it("doesn't link to an item that already has an eBay listing", () => {
    const p = planImport([c("306000000004", "Hat")], {
      items: [{ id: "i-hat", title: "Hat", status: "inventory" }],
      listings: [{ item_id: "i-hat", marketplace: "ebay", external_url: "https://www.ebay.com/itm/306999999999", status: "active" }],
    })
    expect(p.create).toHaveLength(1)
    expect(p.link).toHaveLength(0)
  })
})
