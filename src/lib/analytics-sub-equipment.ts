// Client-safe helpers shared by the Workshop Analytics Sub-Equipment views,
// the granular spares drilldown, and the PDF / Excel exports. Everything here
// works on the raw ERP `mechanical_spares.sub_equipment` value (trimmed) —
// never the Master Dictionary taxonomy columns — so every
// figure reconciles with Spares History.

export type AnalyticsFleetScope = "combined" | "motive" | "towed"

export type DrilldownLine = {
  id: number
  outwardDate: string
  jobCardNo: string
  fleetId: string
  subEquipment: string
  materialName: string
  partNumber: string
  quantity: number
  priceUsd: number | null
  amountUsd: number
}

export type SubEquipmentSummaryRow = {
  subEquipment: string
  totalUsd: number
  percentage: number
  unitsAffected: number
  avgPerUnit: number
  lineCount: number
  priorTotalUsd: number
}

export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const

/**
 * Adds USD amounts in whole cents so long ledgers don't accumulate float
 * drift; the result is rounded to the cent like the `numeric(12, 2)` column.
 */
export function sumUsd(values: Iterable<number>): number {
  let cents = 0
  for (const value of values) {
    if (Number.isFinite(value)) cents += Math.round(value * 100)
  }
  return cents / 100
}

export function roundUsd(value: number): number {
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : 0
}

/** The period immediately before the selected one. */
export function priorPeriod(
  year: number,
  month?: number
): { year: number; month?: number } {
  if (month === undefined) return { year: year - 1 }
  if (month === 1) return { year: year - 1, month: 12 }
  return { year, month: month - 1 }
}

/** First and last ISO day of a calendar month, or of the whole year. */
export function periodDateRange(
  year: number,
  month?: number
): { startDate: string; endDate: string } {
  if (month === undefined) {
    return { startDate: `${year}-01-01`, endDate: `${year}-12-31` }
  }
  const mm = String(month).padStart(2, "0")
  const lastDay = new Date(year, month, 0).getDate()
  return {
    startDate: `${year}-${mm}-01`,
    endDate: `${year}-${mm}-${String(lastDay).padStart(2, "0")}`,
  }
}

/**
 * Date range the selected period is compared with. The current year is still
 * running, so its full-year view compares with last year up to the same day
 * (29 Feb falls back to 28 Feb) rather than with all 12 months.
 */
export function priorPeriodRange(
  year: number,
  month?: number,
  now: Date = new Date()
): { startDate: string; endDate: string; isSamePeriodLastYear: boolean } {
  const prior = priorPeriod(year, month)
  const range = periodDateRange(prior.year, prior.month)
  if (month !== undefined || year !== now.getFullYear()) {
    return { ...range, isSamePeriodLastYear: false }
  }

  const monthEnd = periodDateRange(prior.year, now.getMonth() + 1).endDate
  const day = Math.min(now.getDate(), Number(monthEnd.slice(8)))
  return {
    startDate: range.startDate,
    endDate: `${monthEnd.slice(0, 8)}${String(day).padStart(2, "0")}`,
    isSamePeriodLastYear: true,
  }
}

export function periodLabel(year: number, month?: number): string {
  if (month === undefined) return `Full Year ${year}`
  return `${MONTH_NAMES[month - 1] ?? ""} ${year}`.trim()
}

/** Percentage change vs. the prior period; null when there is no baseline. */
export function percentChange(current: number, prior: number): number | null {
  if (!Number.isFinite(prior) || prior === 0) return null
  return ((current - prior) / prior) * 100
}

export function sharePercentage(part: number, total: number): number {
  return total > 0 ? (part / total) * 100 : 0
}

/** Lines grouped by Sub-Equipment, insertion order preserved. */
export function groupLinesBySubEquipment(
  lines: readonly DrilldownLine[]
): Record<string, DrilldownLine[]> {
  const grouped: Record<string, DrilldownLine[]> = {}
  for (const line of lines) {
    ;(grouped[line.subEquipment] ??= []).push(line)
  }
  return grouped
}

/** Sub-Equipment totals ranked by spend (ties broken alphabetically). */
export function summarizeLinesBySubEquipment(
  lines: readonly DrilldownLine[]
): { subEquipment: string; totalUsd: number; percentage: number }[] {
  const grouped = groupLinesBySubEquipment(lines)
  const totals = Object.entries(grouped).map(([subEquipment, group]) => ({
    subEquipment,
    totalUsd: sumUsd(group.map((line) => line.amountUsd)),
  }))
  const grandTotal = sumUsd(totals.map((row) => row.totalUsd))

  return totals
    .sort(
      (left, right) =>
        right.totalUsd - left.totalUsd ||
        left.subEquipment.localeCompare(right.subEquipment)
    )
    .map((row) => ({
      ...row,
      percentage: sharePercentage(row.totalUsd, grandTotal),
    }))
}

/** Lines sorted newest first, then largest amount first. */
export function sortDrilldownLines(lines: DrilldownLine[]): DrilldownLine[] {
  return lines.sort(
    (left, right) =>
      right.outwardDate.localeCompare(left.outwardDate) ||
      right.amountUsd - left.amountUsd ||
      right.id - left.id
  )
}

export type SubEquipmentSpendRow = {
  subEquipment: string
  fleetId: string
  totalUsd: number
  lineCount: number
}

/**
 * Builds the ranked Sub-Equipment table from per-(sub-equipment, unit)
 * spend rows plus prior-period totals.
 */
export function buildSubEquipmentSummaryRows(
  spendRows: readonly SubEquipmentSpendRow[],
  priorTotals: ReadonlyMap<string, number>
): SubEquipmentSummaryRow[] {
  const byCategory = new Map<
    string,
    { cents: number; units: Set<string>; lineCount: number }
  >()

  for (const row of spendRows) {
    const entry = byCategory.get(row.subEquipment) ?? {
      cents: 0,
      units: new Set<string>(),
      lineCount: 0,
    }
    entry.cents += Math.round(row.totalUsd * 100)
    entry.units.add(row.fleetId)
    entry.lineCount += row.lineCount
    byCategory.set(row.subEquipment, entry)
  }

  const grandTotal = sumUsd(
    [...byCategory.values()].map((entry) => entry.cents / 100)
  )

  return [...byCategory.entries()]
    .map(([subEquipment, entry]) => {
      const totalUsd = entry.cents / 100
      const unitsAffected = entry.units.size
      return {
        subEquipment,
        totalUsd,
        percentage: sharePercentage(totalUsd, grandTotal),
        unitsAffected,
        avgPerUnit: unitsAffected > 0 ? totalUsd / unitsAffected : 0,
        lineCount: entry.lineCount,
        priorTotalUsd: priorTotals.get(subEquipment) ?? 0,
      }
    })
    .sort(
      (left, right) =>
        right.totalUsd - left.totalUsd ||
        left.subEquipment.localeCompare(right.subEquipment)
    )
}

/**
 * Fleet × Sub-Equipment pivot for the Master Costings Excel export, with
 * row totals, column totals and the grand total (all cent-exact).
 */
export function buildCostingsPivot(
  assets: readonly { assetId: string; subEquipmentSpend: Record<string, number> }[],
  categories: readonly string[]
): {
  rows: { fleetId: string; values: number[]; totalUsd: number }[]
  columnTotals: number[]
  grandTotal: number
} {
  const rows = assets.map((asset) => {
    const values = categories.map((category) =>
      roundUsd(asset.subEquipmentSpend[category] ?? 0)
    )
    return { fleetId: asset.assetId, values, totalUsd: sumUsd(values) }
  })
  const columnTotals = categories.map((_, index) =>
    sumUsd(rows.map((row) => row.values[index] ?? 0))
  )
  return {
    rows,
    columnTotals,
    grandTotal: sumUsd(rows.map((row) => row.totalUsd)),
  }
}

export type SubEquipmentDonutSlice = {
  subEquipment: string
  totalUsd: number
  percentage: number
  isOther: boolean
  /** Number of raw categories rolled into this slice (1 for named, N for Other). */
  categoryCount: number
}

/**
 * Donut slices for the ranked Sub-Equipment rows: the top `maxNamed`
 * categories by spend, with any remaining tail folded into one "Other"
 * slice. Rows are expected ranked by `totalUsd DESC` (as
 * `buildSubEquipmentSummaryRows` returns them).
 */
export function buildSubEquipmentDonutSlices(
  rows: readonly SubEquipmentSummaryRow[],
  maxNamed = 8
): SubEquipmentDonutSlice[] {
  const limit = Math.max(0, Math.floor(maxNamed))
  const grandTotal = sumUsd(rows.map((row) => row.totalUsd))
  const named = rows.slice(0, limit).map((row) => ({
    subEquipment: row.subEquipment,
    totalUsd: row.totalUsd,
    percentage: sharePercentage(row.totalUsd, grandTotal),
    isOther: false,
    categoryCount: 1,
  }))

  if (rows.length <= limit) return named

  const rest = rows.slice(limit)
  const otherUsd = sumUsd(rest.map((row) => row.totalUsd))
  return [
    ...named,
    {
      subEquipment: "Other",
      totalUsd: otherUsd,
      percentage: sharePercentage(otherUsd, grandTotal),
      isOther: true,
      categoryCount: rest.length,
    },
  ]
}
