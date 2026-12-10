import { describe, expect, it } from "vitest"
import { customBounds, customFrom, inRange, isCustom, periodLabel, saleDateProblem } from "./dates"

// Local-time dates throughout, like the app (date inputs are local days).
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).toISOString()
const now = new Date(2026, 11, 10, 15) // Thu Dec 10 2026, 3 PM

describe("custom ranges (row 271)", () => {
  it("includes both days, from the first second of `from` to the last of `to`", () => {
    const p = { from: "2026-11-01", to: "2026-11-30" }
    expect(inRange(at(2026, 11, 1, 0), p, now)).toBe(true)
    expect(inRange(at(2026, 11, 30, 23), p, now)).toBe(true)
    expect(inRange(at(2026, 10, 31, 23), p, now)).toBe(false)
    expect(inRange(at(2026, 12, 1, 0), p, now)).toBe(false)
  })

  it("a single day works", () => {
    const p = { from: "2026-12-03", to: "2026-12-03" }
    expect(inRange(at(2026, 12, 3, 8), p, now)).toBe(true)
    expect(inRange(at(2026, 12, 4, 8), p, now)).toBe(false)
  })

  it("swaps reversed days and leaves an empty side open", () => {
    expect(inRange(at(2026, 11, 15), { from: "2026-11-30", to: "2026-11-01" }, now)).toBe(true)
    expect(inRange(at(2020, 1, 1), { from: "", to: "2026-11-30" }, now)).toBe(true)
    expect(inRange(at(2026, 12, 9), { from: "2026-12-01", to: "" }, now)).toBe(true)
    expect(customBounds({ from: "", to: "" })).toEqual({ start: null, end: null })
  })

  it("never matches a missing date", () => {
    expect(inRange(null, { from: "2026-01-01", to: "2026-12-31" }, now)).toBe(false)
  })

  it("presets behave as before", () => {
    expect(inRange(at(2026, 12, 1), "month", now)).toBe(true)
    expect(inRange(at(2026, 11, 30), "month", now)).toBe(false)
    expect(inRange(null, "all", now)).toBe(true)
    expect(isCustom("week")).toBe(false)
  })

  it("labels the range for people", () => {
    expect(periodLabel({ from: "2026-11-01", to: "2026-11-30" }, now)).toBe("Nov 1 – Nov 30")
    expect(periodLabel({ from: "2025-12-20", to: "2026-01-05" }, now)).toBe("Dec 20, 2025 – Jan 5, 2026")
    expect(periodLabel({ from: "2026-12-03", to: "2026-12-03" }, now)).toBe("Dec 3")
    expect(periodLabel({ from: "2026-11-01", to: "" }, now)).toBe("Since Nov 1")
    expect(periodLabel("week", now)).toBe("This Week")
  })

  it("starts Custom from the preset the seller was on", () => {
    expect(customFrom("month", now)).toEqual({ from: "2026-12-01", to: "2026-12-10" })
    expect(customFrom("week", now)).toEqual({ from: "2026-12-06", to: "2026-12-10" })
    expect(customFrom("all", now)).toEqual({ from: "2026-12-01", to: "2026-12-10" })
  })
})

describe("saleDateProblem (row 270)", () => {
  it("allows today and past days", () => {
    expect(saleDateProblem("2026-12-10", "2026-12-01", now)).toBeNull()
    expect(saleDateProblem("2025-03-20", null, now)).toBeNull()
  })
  it("refuses a future day, a day before purchase, and an empty field", () => {
    expect(saleDateProblem("2026-12-11", null, now)).toMatch(/future/)
    expect(saleDateProblem("2026-11-30", "2026-12-01", now)).toMatch(/before the purchase/)
    expect(saleDateProblem("", null, now)).toMatch(/Pick/)
  })
})
