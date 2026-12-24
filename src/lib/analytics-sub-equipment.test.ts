import { describe, expect, it } from "vitest"

import { orderSubEquipmentCategories } from "./asset-comparison"
import {
  formatLedgerDate,
  formatPercentChange,
} from "./analytics-format"
import {
  buildCostingsPivot,
  buildSubEquipmentSummaryRows,
  groupLinesBySubEquipment,
  percentChange,
  periodDateRange,
  periodLabel,
  priorPeriod,
  sortDrilldownLines,
  sumUsd,
  summarizeLinesBySubEquipment,
  type DrilldownLine,
} from "./analytics-sub-equipment"
import { sparesHistoryHref } from "./spares-history-href"

function line(overrides: Partial<DrilldownLine>): DrilldownLine {
  return {
    id: 1,
    outwardDate: "2026-03-01",
    jobCardNo: "JC1",
    fleetId: "MTL01",
    subEquipment: "ENGINE",
    materialName: "OIL FILTER",
    partNumber: "P1",
    quantity: 1,
    priceUsd: 10,
    amountUsd: 10,
    ...overrides,
  }
}

describe("sumUsd", () => {
  it("adds in whole cents without float drift", () => {
    expect(sumUsd([0.1, 0.2])).toBe(0.3)
    expect(sumUsd(Array.from({ length: 1000 }, () => 0.01))).toBe(10)
  })

  it("ignores non-finite values", () => {
    expect(sumUsd([5, Number.NaN, Number.POSITIVE_INFINITY])).toBe(5)
  })
})

describe("period helpers", () => {
  it("steps back one month, wrapping January to December", () => {
    expect(priorPeriod(2026, 5)).toEqual({ year: 2026, month: 4 })
    expect(priorPeriod(2026, 1)).toEqual({ year: 2025, month: 12 })
    expect(priorPeriod(2026)).toEqual({ year: 2025 })
  })

  it("resolves the date range of a month or a year", () => {
    expect(periodDateRange(2024, 2)).toEqual({
      startDate: "2024-02-01",
      endDate: "2024-02-29",
    })
    expect(periodDateRange(2026)).toEqual({
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    })
  })

  it("labels periods", () => {
    expect(periodLabel(2026)).toBe("Full Year 2026")
    expect(periodLabel(2026, 3)).toBe("March 2026")
  })

  it("computes percentage change only against a baseline", () => {
    expect(percentChange(150, 100)).toBe(50)
    expect(percentChange(50, 0)).toBeNull()
    expect(formatPercentChange(12.345)).toBe("+12.3%")
    expect(formatPercentChange(null)).toBe("\u2014")
  })
})

describe("line grouping", () => {
  const lines = [
    line({ id: 1, subEquipment: "ENGINE", amountUsd: 10.1 }),
    line({ id: 2, subEquipment: "Brakes", amountUsd: 30 }),
    line({ id: 3, subEquipment: "ENGINE", amountUsd: 20.2 }),
  ]

  it("groups lines by raw Sub-Equipment value", () => {
    const grouped = groupLinesBySubEquipment(lines)
    expect(Object.keys(grouped)).toEqual(["ENGINE", "Brakes"])
    expect(grouped.ENGINE?.map((row) => row.id)).toEqual([1, 3])
  })

  it("ranks Sub-Equipment totals with exact cents and shares", () => {
    const summary = summarizeLinesBySubEquipment(lines)
    expect(summary.map((row) => [row.subEquipment, row.totalUsd])).toEqual([
      ["ENGINE", 30.3],
      ["Brakes", 30],
    ])
    expect(sumUsd(summary.map((row) => row.percentage))).toBeCloseTo(100)
  })

  it("sorts newest first, then by amount", () => {
    const sorted = sortDrilldownLines([
      line({ id: 1, outwardDate: "2026-01-01", amountUsd: 99 }),
      line({ id: 2, outwardDate: "2026-02-01", amountUsd: 1 }),
      line({ id: 3, outwardDate: "2026-02-01", amountUsd: 5 }),
    ])
    expect(sorted.map((row) => row.id)).toEqual([3, 2, 1])
  })
})

describe("buildSubEquipmentSummaryRows", () => {
  it("aggregates units, lines, averages and prior totals", () => {
    const rows = buildSubEquipmentSummaryRows(
      [
        { subEquipment: "ENGINE", fleetId: "MTL01", totalUsd: 100, lineCount: 2 },
        { subEquipment: "ENGINE", fleetId: "MTL02", totalUsd: 50, lineCount: 1 },
        { subEquipment: "ENGINE", fleetId: "MTL01", totalUsd: 50, lineCount: 1 },
        { subEquipment: "BODY", fleetId: "MTL03", totalUsd: 50, lineCount: 4 },
      ],
      new Map([["ENGINE", 100]])
    )

    expect(rows).toEqual([
      {
        subEquipment: "ENGINE",
        totalUsd: 200,
        percentage: 80,
        unitsAffected: 2,
        avgPerUnit: 100,
        lineCount: 4,
        priorTotalUsd: 100,
      },
      {
        subEquipment: "BODY",
        totalUsd: 50,
        percentage: 20,
        unitsAffected: 1,
        avgPerUnit: 50,
        lineCount: 4,
        priorTotalUsd: 0,
      },
    ])
  })
})

describe("buildCostingsPivot", () => {
  it("adds row, column and grand totals", () => {
    const pivot = buildCostingsPivot(
      [
        { assetId: "MTL01", subEquipmentSpend: { ENGINE: 10.1, BODY: 0.2 } },
        { assetId: "MTL02", subEquipmentSpend: { ENGINE: 0.1 } },
      ],
      ["ENGINE", "BODY"]
    )
    expect(pivot.rows).toEqual([
      { fleetId: "MTL01", values: [10.1, 0.2], totalUsd: 10.3 },
      { fleetId: "MTL02", values: [0.1, 0], totalUsd: 0.1 },
    ])
    expect(pivot.columnTotals).toEqual([10.2, 0.2])
    expect(pivot.grandTotal).toBe(10.4)
  })
})

describe("orderSubEquipmentCategories", () => {
  it("puts standard categories first (case-insensitive), then by spend", () => {
    const order = orderSubEquipmentCategories(
      new Map([
        ["Tyres", 5],
        ["Body", 1],
        ["Lights", 50],
        ["ENGINE", 2],
      ])
    )
    expect(order).toEqual(["ENGINE", "Body", "Lights", "Tyres"])
  })
})

describe("formatting and links", () => {
  it("formats ISO dates without timezone shifts", () => {
    expect(formatLedgerDate("2026-03-05")).toBe("05 Mar 2026")
  })

  it("builds Spares History links with only the given filters", () => {
    expect(
      sparesHistoryHref({
        subEquipment: "AIR SYSTEM",
        startDate: "2026-01-01",
        endDate: "2026-01-31",
      })
    ).toBe(
      "/spares-history?subEquipment=AIR+SYSTEM&startDate=2026-01-01&endDate=2026-01-31"
    )
    expect(sparesHistoryHref({ fleetNo: "MTL01" })).toBe(
      "/spares-history?fleetNo=MTL01"
    )
  })
})
