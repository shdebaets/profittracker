import { afterEach, describe, expect, it, vi } from "vitest"
import { decideCached } from "@/lib/whop/access"
import { whopConfig } from "@/lib/whop/config"
import { isReviewEmail, reviewEmail } from "./review-login"

afterEach(() => vi.unstubAllEnvs())

describe("reviewer sign-in", () => {
  it("is off when unset or blank, also for an empty email", () => {
    for (const v of ["", "  "]) {
      vi.stubEnv("REVIEW_LOGIN_EMAIL", v)
      expect(reviewEmail()).toBe("")
      expect(isReviewEmail("")).toBe(false)
      expect(isReviewEmail("someone@example.com")).toBe(false)
      expect(whopConfig().freeEmails).not.toContain("")
    }
  })

  it("lets in only that email, whatever its case", () => {
    vi.stubEnv("REVIEW_LOGIN_EMAIL", " App+Review@Example.com ")
    expect(isReviewEmail("app+review@example.com")).toBe(true)
    expect(isReviewEmail(" APP+REVIEW@example.com")).toBe(true)
    expect(isReviewEmail("app@example.com")).toBe(false)
    expect(isReviewEmail("app+review@example.com,member@example.com")).toBe(false)
  })

  it("makes that account a member, and nobody else", () => {
    vi.stubEnv("REVIEW_LOGIN_EMAIL", "app+review@example.com")
    vi.stubEnv("FLIPLEDGER_FREE_EMAILS", "staff@example.com")
    vi.stubEnv("WHOP_CROSSLIST_PRODUCT_IDS", "prod_1")
    const cfg = whopConfig()
    expect(decideCached(cfg, "app+review@example.com", null, 0)).toBe(true)
    expect(decideCached(cfg, "staff@example.com", null, 0)).toBe(true)
    expect(decideCached(cfg, "member@example.com", null, 0)).toBe(false)
  })
})
