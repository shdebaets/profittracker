import { describe, expect, it } from "vitest"
import { z } from "zod"
import { friendlyError, GENERIC_ERROR, UserError } from "./errors"

class EbayError extends Error {
  name = "EbayError"
  constructor(message: string, readonly status: number, readonly errors: object[] = []) {
    super(message)
  }
}
const ebay = (status: number, longMessage: string, errorId = 25000) =>
  new EbayError(longMessage, status, [{ errorId, message: longMessage, longMessage }])

describe("friendlyError", () => {
  it("passes our own messages through", () => {
    expect(friendlyError(new UserError("Give the item a title first."))).toBe("Give the item a title first.")
  })

  it("hides technical errors and env/config details", () => {
    const msg = friendlyError(new Error("TOKEN_ENCRYPTION_KEY is not set"))
    expect(msg).not.toMatch(/TOKEN|KEY/)
    expect(msg).toMatch(/our side/)
    expect(friendlyError(new SyntaxError("Unexpected token < in JSON"))).toMatch(/our side/)
    expect(friendlyError(null)).toBe(GENERIC_ERROR)
  })

  describe("eBay", () => {
    it("the errors seen in production", () => {
      expect(friendlyError(ebay(400, "Invalid value for header Accept-Language."))).toMatch(/our side/)
      expect(
        friendlyError(ebay(400, "The eBay listing associated with the inventory item, or the unpublished offer has an invalid picture URL. The length of each Picture URL must be within 500 characters")),
      ).toMatch(/photos/)
    })
    it("account not set up to sell yet", () => {
      expect(
        friendlyError(ebay(400, "A user error has occurred. Before you can list this item we need some additional information to create a seller's account.")),
      ).toMatch(/isn't set up to sell yet/)
      // Quotes eBay's own sentence (not the generic "A user error has occurred.") so the seller knows what eBay wants.
      const msg = friendlyError(ebay(400, "A user error has occurred. Before you can list this item, we need to verify your identity. Please call us."))
      expect(msg).toContain('eBay says: "Before you can list this item, we need to verify your identity."')
      expect(msg).not.toContain("user error")
      expect(friendlyError(ebay(400, "The provided condition id is invalid for the selected primary category id."))).toMatch(/condition/)
    })
    it("auth, rate limit, outage", () => {
      expect(friendlyError(ebay(401, "Invalid access token", 1001))).toMatch(/Reconnect eBay/)
      expect(friendlyError(ebay(429, "Too many requests"))).toMatch(/busy/)
      expect(friendlyError(ebay(429, "The request limit has been reached for the resource.", 2001))).toMatch(/limit for today.*3 AM Eastern/)
      expect(friendlyError(ebay(500, "System error", 25001))).toMatch(/trouble/)
    })
    it("listing problems point at the fix", () => {
      expect(friendlyError(ebay(400, "The item specific Brand is missing."))).toMatch(/^eBay needs more item specifics: The item specific Brand is missing\.$/)
      expect(friendlyError(ebay(400, "Invalid category ID."))).toMatch(/category/)
      expect(friendlyError(ebay(400, "Fulfillment policy is not valid."))).toMatch(/policies/)
      expect(friendlyError(ebay(400, "Condition is not supported for this category."))).toMatch(/condition/)
    })
    it("eBay's word filter (25019) says so and quotes eBay", () => {
      const msg = "Cannot revise listing. The item cannot be listed or modified. The title and/or description may contain improper words, or the listing or seller may be in violation of eBay policy."
      const out = friendlyError(ebay(400, msg, 25019))
      expect(out).toMatch(/^eBay blocked this listing because of a word/)
      expect(out).toContain('eBay says: "The title and/or description may contain improper words, or the listing or seller may be in violation of eBay policy."')
    })
    it("a missing package weight (25020, seen in production) points at the weight field", () => {
      const opener = "The eBay listing associated with the inventory item, or the unpublished offer has invalid shipping package details. "
      const out = friendlyError(ebay(400, `${opener}The package weight is not valid or is missing. Provide a valid number for the weight.`, 25020))
      expect(out).toMatch(/^eBay needs this item's packed weight.*Fill in Packed weight/)
      expect(out).toContain('eBay says: "The package weight is not valid or is missing."')
      expect(friendlyError(ebay(400, `${opener}The package type is not valid.`, 25020))).toBe(
        'eBay didn\'t accept the package details for this item. Check your shipping policy on eBay, then try again. eBay says: "The package type is not valid."',
      )
    })
    it("one-word guesses end with eBay's own sentence", () => {
      expect(friendlyError(ebay(400, "A user error has occurred. The title is too long."))).toBe(
        'eBay didn\'t accept the title. Shorten it or remove special characters. eBay says: "The title is too long."',
      )
    })
    it("selling limits say so instead of blaming the price", () => {
      const msg = "A user error has occurred. This listing would cause you to exceed the amount you can list. You can list up to USD 500.00 more in total sales this month. Please consider reducing the starting price or request to list more."
      expect(friendlyError(ebay(400, msg, 25002))).toBe(
        "This would go over your eBay selling limit. eBay lets this account list $500 more this month. Lower the price, or ask eBay to raise your limit in Seller Hub.",
      )
    })
    it("promotion problems say the listing isn't promoted", () => {
      const promo = (status: number, longMessage: string) =>
        new EbayError(`Promoted listing: ${longMessage}`, status, [{ errorId: 35001, message: longMessage, longMessage }])
      expect(friendlyError(promo(400, "The listing is not eligible for Promoted Listings. Details."))).toBe(
        "eBay couldn't promote this listing: The listing is not eligible for Promoted Listings.",
      )
      expect(friendlyError(promo(403, "Insufficient permissions"))).toMatch(/Reconnect eBay/)
      // A price word in a promotion error must not be read as a listing price problem.
      expect(friendlyError(promo(400, "Bid percentage must be at least 2.0 for this price."))).toMatch(/^eBay couldn't promote/)
    })
    it("anything else keeps eBay's first sentence", () => {
      expect(friendlyError(ebay(400, "Your seller account is restricted. See Seller Hub. More text."))).toBe(
        "eBay couldn't do that: Your seller account is restricted.",
      )
    })
  })

  it("database errors", () => {
    expect(friendlyError({ code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" })).toMatch(/couldn't find/)
    expect(friendlyError({ code: "23505", message: "duplicate key value" })).toBe("That already exists.")
    expect(friendlyError({ code: "42501", message: "new row violates row-level security policy" })).toMatch(/access/)
  })

  it("sign-in errors", () => {
    expect(friendlyError({ name: "AuthApiError", code: "invalid_credentials", message: "Invalid login credentials" })).toMatch(/don't match/)
    expect(friendlyError({ name: "AuthApiError", code: "email_not_confirmed", message: "Email not confirmed" })).toMatch(/Confirm your email/)
    expect(friendlyError({ name: "AuthApiError", code: "over_email_send_rate_limit", message: "x" })).toMatch(/Too many/)
  })

  it("network and photo errors", () => {
    expect(friendlyError(new TypeError("Failed to fetch"))).toMatch(/internet connection/)
    expect(friendlyError(new TypeError("fetch failed"))).toMatch(/internet connection/)
    expect(friendlyError(new DOMException("The source image could not be decoded.", "EncodingError"))).toMatch(/photo couldn't be read/)
    expect(friendlyError({ name: "StorageApiError", message: "Object not found" })).toMatch(/photo is no longer available/)
  })

  it("form validation: custom messages shown, zod defaults reworded", () => {
    const custom = z.object({ zip: z.string().regex(/^\d{5}$/, "Enter a 5-digit ZIP code") }).safeParse({ zip: "x" })
    expect(friendlyError(custom.error)).toBe("Enter a 5-digit ZIP code")
    const dflt = z.object({ quantity: z.number().int().min(1) }).safeParse({ quantity: 0 })
    expect(friendlyError(dflt.error)).toBe("Please check the quantity and try again.")
    const cents = z.object({ salePriceCents: z.number() }).safeParse({ salePriceCents: "x" })
    expect(friendlyError(cents.error)).toBe("Please check the sale price and try again.")
  })
})
