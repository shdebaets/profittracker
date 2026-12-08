import { describe, expect, it } from "vitest"
import { missingDetails } from "./readiness"

const full = { photos: 2, title: "Nike Dunk", description: "Worn once", price: "45.00", condition: "good" }

describe("missingDetails", () => {
  it("is empty when everything is filled in", () => {
    expect(missingDetails(full)).toEqual([])
  })
  it("lists what's left, in form order", () => {
    expect(missingDetails({ photos: 0, title: " ", description: "", price: "", condition: "" })).toEqual([
      "Photo", "Title", "Description", "Condition", "Price",
    ])
  })
  it("treats a zero price as missing", () => {
    expect(missingDetails({ ...full, price: "0" })).toEqual(["Price"])
  })
})
