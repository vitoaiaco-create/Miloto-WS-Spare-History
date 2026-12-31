// Pure averaging rules behind the Workshop Analytics charts: which months
// count towards an average, when there is no average to draw, and the fixed
// 2026 benchmark every later year is compared with. No `@/db` import, so the
// rules are client-safe and unit-testable.

/** The first full year of data; later years are measured against it. */
export const BENCHMARK_YEAR = 2026

const DAYS_IN_BENCHMARK_YEAR = 365

const MONTH_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const

/** Every figure is null for a month that has not started yet. */
export type MonthlyCostPoint = {
  month: string
  totalUsd: number | null
  totalKm: number | null
  cpk: number | null
}

export type MonthlyTotals = {
  usdByMonth: ReadonlyMap<number, number>
  kmByMonth: ReadonlyMap<number, number>
}

export type MonthlyAverages = {
  avgTotalUsd: number | null
  avgCpk: number | null
}

export function average(values: readonly number[]): number | null {
  if (values.length === 0) return null
  return values.reduce((total, value) => total + value, 0) / values.length
}

/** Negative before the current calendar month, 0 during it, positive after. */
function monthsFromNow(year: number, month: number, now: Date) {
  return (year - now.getFullYear()) * 12 + (month - (now.getMonth() + 1))
}

/** Jan–Dec points for a year; months after the current one are null. */
export function buildMonthlyPoints(
  year: number,
  { usdByMonth, kmByMonth }: MonthlyTotals,
  now: Date
): MonthlyCostPoint[] {
  return MONTH_LABELS.map((label, index) => {
    const month = index + 1
    if (monthsFromNow(year, month, now) > 0) {
      return { month: label, totalUsd: null, totalKm: null, cpk: null }
    }

    const totalUsd = usdByMonth.get(month) ?? 0
    const totalKm = kmByMonth.get(month) ?? 0
    return {
      month: label,
      totalUsd,
      totalKm,
      cpk: totalKm > 0 ? totalUsd / totalKm : 0,
    }
  })
}

// Months without a fleet KM total have no real CPK, so they are left out
// instead of dragging the average towards $0.
function averagePoints(points: readonly MonthlyCostPoint[]): MonthlyAverages {
  return {
    avgTotalUsd: average(points.flatMap(({ totalUsd }) => totalUsd ?? [])),
    avgCpk: average(
      points.flatMap(({ totalKm, cpk }) =>
        cpk !== null && totalKm !== null && totalKm > 0 ? cpk : []
      )
    ),
  }
}

/**
 * Averages over fully elapsed months only. The in-progress month is excluded,
 * so both are null in January.
 */
export function completedMonthAverages(
  year: number,
  points: readonly MonthlyCostPoint[],
  now: Date
): MonthlyAverages {
  return averagePoints(
    points.filter((_, index) => monthsFromNow(year, index + 1, now) < 0)
  )
}

/** Full-year benchmark averages over all 12 months; null without spend. */
export function benchmarkMonthAverages(totals: MonthlyTotals): MonthlyAverages {
  const points = buildMonthlyPoints(
    BENCHMARK_YEAR,
    totals,
    new Date(BENCHMARK_YEAR, 11, 31)
  )
  if (!points.some(({ totalUsd }) => totalUsd)) {
    return { avgTotalUsd: null, avgCpk: null }
  }
  return averagePoints(points)
}

/** Calendar days from 1 Jan up to (excluding) the first of `month`. */
export function elapsedDaysBeforeMonth(year: number, month: number): number {
  return Math.round(
    (Date.UTC(year, month - 1, 1) - Date.UTC(year, 0, 1)) / 86_400_000
  )
}

export type PacingAverages = {
  daily: number | null
  weekly: number | null
}

function runRate(totalUsd: number, days: number): PacingAverages {
  return { daily: totalUsd / days, weekly: totalUsd / (days / 7) }
}

/**
 * Run-rate of the year's spend before `month`. January has no earlier days
 * that year, so there is no average (null), which is not the same as $0.
 */
export function ytdPacingAverages(
  year: number,
  month: number,
  spendBeforeMonthUsd: number
): PacingAverages {
  const elapsedDays = elapsedDaysBeforeMonth(year, month)
  if (elapsedDays === 0) return { daily: null, weekly: null }
  return runRate(spendBeforeMonthUsd, elapsedDays)
}

/** Full-year benchmark run-rate; null when the year has no spend. */
export function benchmarkPacingAverages(totalUsd: number): PacingAverages {
  if (totalUsd === 0) return { daily: null, weekly: null }
  return runRate(totalUsd, DAYS_IN_BENCHMARK_YEAR)
}

/**
 * Per-asset benchmark averages: the full-year figure, or a twelfth of it when
 * a single month is on screen.
 */
export function benchmarkAssetAverages(
  fullYear: {
    fleetOverallAverage: number
    subEquipmentAverages: Record<string, number>
  },
  month?: number
): { overall: number | null; bySubEquipment: Record<string, number> } {
  const divisor = month === undefined ? 1 : 12
  return {
    overall:
      fullYear.fleetOverallAverage > 0
        ? fullYear.fleetOverallAverage / divisor
        : null,
    bySubEquipment: Object.fromEntries(
      Object.entries(fullYear.subEquipmentAverages)
        .filter(([, value]) => value > 0)
        .map(([key, value]) => [key, value / divisor])
    ),
  }
}

/**
 * Where the benchmark label goes so it can never overlap the main average's
 * label, which hangs below its line on the right. On or above that line, the
 * benchmark label sits above its own; below it, it moves to the left edge.
 */
export function benchmarkLabelPosition(
  average: number | null,
  benchmark: number
): "insideBottomRight" | "insideTopLeft" {
  return average === null || benchmark >= average
    ? "insideBottomRight"
    : "insideTopLeft"
}
