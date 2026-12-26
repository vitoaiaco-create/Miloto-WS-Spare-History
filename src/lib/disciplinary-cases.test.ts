import { describe, expect, it } from "vitest"

import { compareNullsLast, parsePenaltyAmount } from "@/lib/disciplinary-cases"

describe("parsePenaltyAmount", () => {
  it.each([
    ["K1,500", 1500],
    ["K500", 500],
    ["ZMW 1 500.50", 1500.5],
    ["K12,345,678.90", 12345678.9],
    ["1500", 1500],
    ["K1500 per month", 1500],
    ["K0", 0],
  ])("parses %s", (input, expected) => {
    expect(parsePenaltyAmount(input)).toBe(expected)
  })

  it.each(["", "TBC", null, undefined])("returns null for %s", (input) => {
    expect(parsePenaltyAmount(input)).toBeNull()
  })
})

describe("compareNullsLast", () => {
  const sorted = (direction: "asc" | "desc") =>
    [null, 500, 1500, null, 0].sort((a, b) =>
      compareNullsLast(a, b, direction)
    )

  it("keeps nulls last in both directions", () => {
    expect(sorted("desc")).toEqual([1500, 500, 0, null, null])
    expect(sorted("asc")).toEqual([0, 500, 1500, null, null])
  })
})
