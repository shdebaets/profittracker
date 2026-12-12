import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
const { fetchRelistParent } = await import("./trading")

const answer = (item: string) => {
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => new Response(`<GetItemResponse><Ack>Success</Ack><Item>${item}</Item></GetItemResponse>`))
  vi.stubGlobal("fetch", fetcher)
  return fetcher
}
afterEach(() => vi.unstubAllGlobals())

describe("fetchRelistParent", () => {
  it("reads the original listing's number with a read-only call", async () => {
    const fetcher = answer("<ItemID>306000000002</ItemID><RelistParentID>306000000001</RelistParentID>")
    expect(await fetchRelistParent("tok", "306000000002")).toBe("306000000001")
    expect(fetcher.mock.calls.map(([, init]) => (init.headers as Record<string, string>)["X-EBAY-API-CALL-NAME"])).toEqual(["GetItem"])
  })

  it("is null without an original, for a junk one, or when the answer is about another listing", async () => {
    answer("<ItemID>306000000002</ItemID>")
    expect(await fetchRelistParent("tok", "306000000002")).toBeNull()
    answer("<ItemID>306000000002</ItemID><RelistParentID>0</RelistParentID>")
    expect(await fetchRelistParent("tok", "306000000002")).toBeNull()
    answer("<ItemID>306000000009</ItemID><RelistParentID>306000000001</RelistParentID>")
    expect(await fetchRelistParent("tok", "306000000002")).toBeNull()
  })

  it("throws when eBay refuses, so the caller asks the seller", async () => {
    vi.stubGlobal("fetch", async () => new Response("<GetItemResponse><Ack>Failure</Ack><Errors><ErrorCode>17</ErrorCode><SeverityCode>Error</SeverityCode></Errors></GetItemResponse>"))
    await expect(fetchRelistParent("tok", "306000000002")).rejects.toThrow()
  })
})
