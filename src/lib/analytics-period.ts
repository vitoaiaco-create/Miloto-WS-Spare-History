// Shared `?period=YYYY-MM` handling for the Workshop Analytics daily/weekly
// spend-pacing charts. Deliberately separate from the Monthly Spend chart
// (`getYtdAnalytics`), which covers the calendar year in `?year=YYYY` and
// must never be scoped by this parameter.

export type AnalyticsPeriod = {
  year: number
  month: number // 1-12
}

const MONTH_NAMES = [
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

const PERIOD_PARAM = /^(\d{4})-(0[1-9]|1[0-2])$/

export function isAnalyticsPeriodParam(
  value: string | string[] | undefined
): boolean {
  const raw = typeof value === "string" ? value : undefined
  return Boolean(raw && PERIOD_PARAM.test(raw))
}

export function currentAnalyticsPeriod(referenceDate: Date = new Date()): AnalyticsPeriod {
  return {
    year: referenceDate.getFullYear(),
    month: referenceDate.getMonth() + 1,
  }
}

function isAnalyticsPeriodInFuture(
  period: AnalyticsPeriod,
  referenceDate: Date = new Date()
) {
  const current = currentAnalyticsPeriod(referenceDate)
  if (period.year !== current.year) return period.year > current.year
  return period.month > current.month
}

// Parses the `period` search param (`YYYY-MM`). Falls back to the current
// calendar month when the value is missing, malformed, or in the future —
// the selector only ever offers past/current months, but the URL is user
// editable.
export function parseAnalyticsPeriod(
  value: string | string[] | undefined,
  referenceDate: Date = new Date()
): AnalyticsPeriod {
  const raw = typeof value === "string" ? value : undefined
  const match = raw ? PERIOD_PARAM.exec(raw) : null

  if (!match) return currentAnalyticsPeriod(referenceDate)

  const year = Number(match[1])
  const month = Number(match[2])

  if (month < 1 || month > 12) return currentAnalyticsPeriod(referenceDate)

  const period = { year, month }
  return isAnalyticsPeriodInFuture(period, referenceDate)
    ? currentAnalyticsPeriod(referenceDate)
    : period
}

export function formatAnalyticsPeriod(period: AnalyticsPeriod): string {
  return `${period.year}-${String(period.month).padStart(2, "0")}`
}

export function analyticsPeriodLabel(period: AnalyticsPeriod): string {
  return `${MONTH_NAMES[period.month - 1]} ${period.year}`
}

export function areSameAnalyticsPeriod(
  left: AnalyticsPeriod,
  right: AnalyticsPeriod
): boolean {
  return left.year === right.year && left.month === right.month
}

// Most recent `count` calendar months (including the current one), newest
// first, for populating the month selector.
export function analyticsPeriodOptions(
  count = 24,
  referenceDate: Date = new Date()
): { value: string; label: string }[] {
  const current = currentAnalyticsPeriod(referenceDate)
  const currentIndex = current.year * 12 + (current.month - 1)

  return Array.from({ length: count }, (_, offset) => {
    const index = currentIndex - offset
    const period = {
      year: Math.floor(index / 12),
      month: (index % 12) + 1,
    }

    return {
      value: formatAnalyticsPeriod(period),
      label: analyticsPeriodLabel(period),
    }
  })
}

const YEAR_SPAN = 6

// The current year and the five before it, newest first, for the Year
// selectors. A selected year outside that span is added so it still shows.
export function analyticsYearOptions(
  selectedYear: number,
  currentYear: number = new Date().getFullYear()
): number[] {
  const years = Array.from(
    { length: YEAR_SPAN },
    (_, index) => currentYear - index
  )
  return [...new Set([...years, selectedYear])].sort(
    (left, right) => right - left
  )
}

// Parses the `year` search param, falling back to the current year when it
// is missing or outside 2000-2100.
export function parseAnalyticsYear(
  value: string | string[] | undefined,
  referenceDate: Date = new Date()
): number {
  const year = typeof value === "string" ? Number(value) : NaN
  return Number.isInteger(year) && year >= 2000 && year <= 2100
    ? year
    : referenceDate.getFullYear()
}
