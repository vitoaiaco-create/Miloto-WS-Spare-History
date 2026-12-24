// Display formatters shared by the Workshop Analytics tables, dialogs and
// exports.

const usdFormat = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

const compactUsdFormat = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 1,
})

const quantityFormat = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2,
})

const LEDGER_MONTHS = [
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

export function formatUsd(value: number): string {
  return usdFormat.format(Number.isFinite(value) ? value : 0)
}

export function formatCompactUsd(value: number): string {
  return compactUsdFormat.format(Number.isFinite(value) ? value : 0)
}

export function formatQuantity(value: number): string {
  return quantityFormat.format(Number.isFinite(value) ? value : 0)
}

export function formatPercent(value: number, digits = 1): string {
  return `${(Number.isFinite(value) ? value : 0).toFixed(digits)}%`
}

/** Signed change, e.g. "+12.5%" / "-3.0%"; an em dash with no baseline. */
export function formatPercentChange(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—"
  const sign = value > 0 ? "+" : ""
  return `${sign}${value.toFixed(1)}%`
}

/** ISO `yyyy-mm-dd` as `dd Mmm yyyy`, without timezone conversion. */
export function formatLedgerDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate)
  if (!match) return isoDate
  const month = LEDGER_MONTHS[Number(match[2]) - 1]
  return month ? `${match[3]} ${month} ${match[1]}` : isoDate
}
