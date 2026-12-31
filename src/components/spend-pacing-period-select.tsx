"use client"

import { usePathname, useRouter, useSearchParams } from "next/navigation"

import { AnalyticsYearSelect } from "@/components/analytics-year-select"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  analyticsPeriodLabel,
  analyticsPeriodOptions,
  formatAnalyticsPeriod,
  type AnalyticsPeriod,
} from "@/lib/analytics-period"

// The Financials page has two independent selectors, `year` and `period`, so
// changing one must keep the other in the URL.
function useReplaceSearchParam(name: "year" | "period") {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()

  return (value: string) => {
    const params = new URLSearchParams(searchParams)
    params.set(name, value)
    router.replace(`${pathname}?${params.toString()}`, { scroll: false })
  }
}

// Drives `?year=YYYY`: the monthly figures table and the Monthly Spend / CPK
// chart.
export function FinancialsYearSelect({ year }: { year: number }) {
  const replaceYear = useReplaceSearchParam("year")

  return (
    <div className="flex max-w-[260px] flex-col gap-1.5 sm:w-[200px]">
      <AnalyticsYearSelect
        id="financials-year"
        year={year}
        onYearChange={(next) => replaceYear(String(next))}
      />
      <p className="text-xs text-muted-foreground">
        Sets the month-on-month table and the monthly spend / CPK chart.
      </p>
    </div>
  )
}

// Drives the `?period=YYYY-MM` search param that scopes the Daily and
// Weekly spend pacing charts below. The monthly table and chart follow
// `FinancialsYearSelect` instead.
export function SpendPacingPeriodSelect({
  period,
}: {
  period: AnalyticsPeriod
}) {
  const replacePeriod = useReplaceSearchParam("period")
  const value = formatAnalyticsPeriod(period)

  const options = analyticsPeriodOptions()
  const hasCurrentValue = options.some((option) => option.value === value)
  const selectableOptions = hasCurrentValue
    ? options
    : [{ value, label: analyticsPeriodLabel(period) }, ...options]

  function onValueChange(next: string | null) {
    if (!next || next === value) return

    replacePeriod(next)
  }

  return (
    <div className="flex max-w-[260px] flex-col gap-1.5">
      <Label htmlFor="spend-pacing-period">Spend pacing month</Label>
      <Select value={value} onValueChange={onValueChange}>
        <SelectTrigger id="spend-pacing-period" className="w-full">
          <SelectValue placeholder="Select month" />
        </SelectTrigger>
        <SelectContent>
          {selectableOptions.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">
        Filters the Daily and Weekly spend pacing charts only.
      </p>
    </div>
  )
}
