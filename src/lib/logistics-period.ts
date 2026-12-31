import {
  currentAnalyticsPeriod,
  type AnalyticsPeriod,
} from "@/lib/analytics-period"
import { getLatestCompletedMonth } from "@/lib/iso-date"

type SearchParamValue = string | string[] | undefined

function toInteger(value: SearchParamValue) {
  return typeof value === "string" && /^\d{1,4}$/.test(value)
    ? Number(value)
    : undefined
}

/** Months of `year` that can be viewed: up to the in-progress one. */
export function lastSelectableMonth(year: number, current: AnalyticsPeriod) {
  return year === current.year ? current.month : 12
}

/**
 * Resolves the Logistics `?year=&month=` params. Without them (or when they
 * are invalid or in the future) the page reports on the latest completed
 * month. The in-progress month is allowed when asked for. A year on its own
 * opens on that year's latest completed month, or January when none is.
 */
export function parseLogisticsPeriod(
  yearParam: SearchParamValue,
  monthParam: SearchParamValue,
  referenceDate: Date = new Date()
): AnalyticsPeriod {
  const current = currentAnalyticsPeriod(referenceDate)
  const latestCompleted = getLatestCompletedMonth(referenceDate)

  const year = toInteger(yearParam) ?? latestCompleted.year
  if (year < 2000 || year > current.year) return latestCompleted

  const month = toInteger(monthParam)
  if (
    month !== undefined &&
    month >= 1 &&
    month <= lastSelectableMonth(year, current)
  ) {
    return { year, month }
  }

  if (year === latestCompleted.year) return latestCompleted
  return { year, month: year === current.year ? 1 : 12 }
}
