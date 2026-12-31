import { describe, expect, it } from "vitest"

import {
  analyticsYearOptions,
  parseAnalyticsYear,
} from "@/lib/analytics-period"
import { priorPeriodRange } from "@/lib/analytics-sub-equipment"
import { parseLogisticsPeriod } from "@/lib/logistics-period"

describe("priorPeriodRange", () => {
  it("compares the running year with the same days last year", () => {
    expect(priorPeriodRange(2027, undefined, new Date(2027, 0, 9))).toEqual({
      startDate: "2026-01-01",
      endDate: "2026-01-09",
      isSamePeriodLastYear: true,
    })
    expect(priorPeriodRange(2027, undefined, new Date(2027, 11, 31)).endDate).toBe("2026-12-31")
  })

  it("maps 29 February to 28 February", () => {
    expect(priorPeriodRange(2028, undefined, new Date(2028, 1, 29)).endDate).toBe("2027-02-28")
    expect(priorPeriodRange(2029, undefined, new Date(2029, 1, 28)).endDate).toBe("2028-02-28")
  })

  it("keeps full-year and prior-month comparisons elsewhere", () => {
    const now = new Date(2027, 0, 9)
    expect(priorPeriodRange(2026, undefined, now)).toEqual({
      startDate: "2025-01-01",
      endDate: "2025-12-31",
      isSamePeriodLastYear: false,
    })
    expect(priorPeriodRange(2027, 1, now)).toEqual({
      startDate: "2026-12-01",
      endDate: "2026-12-31",
      isSamePeriodLastYear: false,
    })
  })
})

describe("parseLogisticsPeriod", () => {
  const january = new Date(2027, 0, 15)
  const february = new Date(2027, 1, 1)

  it("defaults to the latest completed month", () => {
    expect(parseLogisticsPeriod(undefined, undefined, january)).toEqual({ year: 2026, month: 12 })
    expect(parseLogisticsPeriod(undefined, undefined, february)).toEqual({ year: 2027, month: 1 })
  })

  it("allows the in-progress month and keeps 2026 reachable", () => {
    expect(parseLogisticsPeriod("2027", "1", january)).toEqual({ year: 2027, month: 1 })
    expect(parseLogisticsPeriod("2026", "7", february)).toEqual({ year: 2026, month: 7 })
  })

  it("resolves a year on its own", () => {
    expect(parseLogisticsPeriod("2027", undefined, january)).toEqual({ year: 2027, month: 1 })
    expect(parseLogisticsPeriod("2026", undefined, february)).toEqual({ year: 2026, month: 12 })
    expect(parseLogisticsPeriod("2027", undefined, new Date(2027, 5, 1))).toEqual({ year: 2027, month: 5 })
  })

  it("falls back for future or malformed values", () => {
    const fallback = { year: 2026, month: 12 }
    expect(parseLogisticsPeriod("2028", "3", january)).toEqual(fallback)
    expect(parseLogisticsPeriod("abc", "1x", january)).toEqual(fallback)
    expect(parseLogisticsPeriod("1999", "3", january)).toEqual(fallback)
    expect(parseLogisticsPeriod(["2026"], "0", january)).toEqual(fallback)
  })
})

describe("year options and param", () => {
  it("lists six years, newest first, plus an older selected year", () => {
    expect(analyticsYearOptions(2026, 2027)).toEqual([2027, 2026, 2025, 2024, 2023, 2022])
    expect(analyticsYearOptions(2019, 2027).at(-1)).toBe(2019)
  })

  it("accepts 2000-2100 and defaults to the current year", () => {
    const now = new Date(2027, 0, 1)
    expect(parseAnalyticsYear("2026", now)).toBe(2026)
    for (const bad of [undefined, "", "1999", "2101", "20.5", ["2026"]]) {
      expect(parseAnalyticsYear(bad, now)).toBe(2027)
    }
  })
})
