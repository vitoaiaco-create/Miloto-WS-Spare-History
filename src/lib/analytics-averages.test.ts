import { describe, expect, it } from "vitest"

import {
  benchmarkAssetAverages,
  benchmarkLabelPosition,
  benchmarkMonthAverages,
  benchmarkPacingAverages,
  buildMonthlyPoints,
  completedMonthAverages,
  elapsedDaysBeforeMonth,
  ytdPacingAverages,
} from "@/lib/analytics-averages"

const months = (entries: [number, number][]) => new Map(entries)

describe("buildMonthlyPoints", () => {
  const totals = {
    usdByMonth: months([[1, 100], [2, 300]]),
    kmByMonth: months([[1, 50]]),
  }

  it("returns null, not 0, for months after the current one", () => {
    const points = buildMonthlyPoints(2027, totals, new Date(2027, 1, 10))
    expect(points).toHaveLength(12)
    expect(points[0]).toEqual({ month: "Jan", totalUsd: 100, totalKm: 50, cpk: 2 })
    expect(points[1]).toEqual({ month: "Feb", totalUsd: 300, totalKm: 0, cpk: 0 })
    expect(points[2]).toEqual({ month: "Mar", totalUsd: null, totalKm: null, cpk: null })
    expect(points[11].totalUsd).toBeNull()
  })

  it("keeps all 12 months of a past year and none of a future one", () => {
    const now = new Date(2027, 0, 1)
    expect(buildMonthlyPoints(2026, totals, now).every((p) => p.totalUsd !== null)).toBe(true)
    expect(buildMonthlyPoints(2028, totals, now).every((p) => p.totalUsd === null)).toBe(true)
  })
})

describe("completedMonthAverages", () => {
  it("leaves zero-KM months out of the CPK average but not the spend average", () => {
    const now = new Date(2027, 3, 15)
    const points = buildMonthlyPoints(
      2027,
      {
        usdByMonth: months([[1, 100], [2, 200], [3, 300], [4, 9000]]),
        kmByMonth: months([[1, 50], [3, 75], [4, 1]]),
      },
      now
    )
    // CPK: Jan 2, Mar 4; Feb has no KM and April is still in progress.
    expect(completedMonthAverages(2027, points, now)).toEqual({ avgTotalUsd: 200, avgCpk: 3 })
  })

  it("has no averages in January, or CPK average without any KM", () => {
    const totals = { usdByMonth: months([[1, 100]]), kmByMonth: months([]) }
    const january = new Date(2027, 0, 31)
    const february = new Date(2027, 1, 1)
    expect(
      completedMonthAverages(2027, buildMonthlyPoints(2027, totals, january), january)
    ).toEqual({ avgTotalUsd: null, avgCpk: null })
    expect(
      completedMonthAverages(2027, buildMonthlyPoints(2027, totals, february), february)
    ).toEqual({ avgTotalUsd: 100, avgCpk: null })
  })
})

describe("benchmarkMonthAverages", () => {
  it("averages spend over all 12 months and CPK over months with KM", () => {
    expect(
      benchmarkMonthAverages({
        usdByMonth: months([[1, 600], [12, 600]]),
        kmByMonth: months([[1, 100], [12, 300]]),
      })
    ).toEqual({ avgTotalUsd: 100, avgCpk: 4 })
  })

  it("is null when 2026 has no spend", () => {
    expect(
      benchmarkMonthAverages({ usdByMonth: months([]), kmByMonth: months([[1, 100]]) })
    ).toEqual({ avgTotalUsd: null, avgCpk: null })
  })
})

describe("spend pacing averages", () => {
  it("has no year-to-date average in January", () => {
    expect(ytdPacingAverages(2027, 1, 0)).toEqual({ daily: null, weekly: null })
  })

  it("divides by the days before the selected month", () => {
    expect(ytdPacingAverages(2027, 2, 310)).toEqual({ daily: 10, weekly: 70 })
    expect(ytdPacingAverages(2027, 2, 0)).toEqual({ daily: 0, weekly: 0 })
    expect(elapsedDaysBeforeMonth(2027, 3)).toBe(59)
    expect(elapsedDaysBeforeMonth(2028, 3)).toBe(60)
    expect(elapsedDaysBeforeMonth(2027, 12)).toBe(334)
  })

  it("uses 365 days for the 2026 benchmark, or none without spend", () => {
    const { daily, weekly } = benchmarkPacingAverages(3650)
    expect(daily).toBe(10)
    expect(weekly).toBeCloseTo(70)
    expect(benchmarkPacingAverages(0)).toEqual({ daily: null, weekly: null })
  })
})

describe("benchmarkAssetAverages", () => {
  const fullYear = { fleetOverallAverage: 1200, subEquipmentAverages: { ENGINE: 600 } }

  it("uses the full year, or a twelfth of it for one month", () => {
    expect(benchmarkAssetAverages(fullYear)).toEqual({ overall: 1200, bySubEquipment: { ENGINE: 600 } })
    expect(benchmarkAssetAverages(fullYear, 1)).toEqual({ overall: 100, bySubEquipment: { ENGINE: 50 } })
  })

  it("has no lines without 2026 spend", () => {
    expect(
      benchmarkAssetAverages({ fleetOverallAverage: 0, subEquipmentAverages: { ENGINE: 0 } })
    ).toEqual({ overall: null, bySubEquipment: {} })
  })
})

describe("benchmarkLabelPosition", () => {
  it("never shares the space below the average's line on the right", () => {
    expect(benchmarkLabelPosition(10, 12)).toBe("insideBottomRight")
    expect(benchmarkLabelPosition(10, 10)).toBe("insideBottomRight")
    expect(benchmarkLabelPosition(10, 9)).toBe("insideTopLeft")
    expect(benchmarkLabelPosition(null, 9)).toBe("insideBottomRight")
  })
})
