import { auth } from "@clerk/nextjs/server"
import { redirect } from "next/navigation"

import { getSpendPacing, getYtdAnalytics } from "@/actions/analytics"
import { AnalyticsDashboard } from "@/components/analytics-dashboard"
import {
  parseAnalyticsPeriod,
  parseAnalyticsYear,
} from "@/lib/analytics-period"

type SearchParams = { [key: string]: string | string[] | undefined }

export default async function AnalyticsFinancialsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  const { userId, sessionClaims } = await auth()

  if (!userId) {
    redirect("/sign-in")
  }

  const role = sessionClaims?.metadata?.role
  const isAdmin = role === "admin"
  const hasAnalyticsModule =
    sessionClaims?.metadata?.modules?.includes("workshop_analytics") ?? false

  if (role === "oils_only" || (!isAdmin && !hasAnalyticsModule)) {
    redirect("/")
  }

  // `year` drives the monthly table and Monthly Spend / CPK chart
  // (`getYtdAnalytics`); `period` drives only the Daily/Weekly spend pacing
  // charts (`getSpendPacing`). The two are independent.
  const resolvedSearchParams = await searchParams
  const year = parseAnalyticsYear(resolvedSearchParams.year)
  const period = parseAnalyticsPeriod(resolvedSearchParams.period)

  const [
    combinedCpk,
    motiveCpk,
    towedCpk,
    combinedPacing,
    motivePacing,
    towedPacing,
  ] = await Promise.all([
    getYtdAnalytics(year, "combined"),
    getYtdAnalytics(year, "motive"),
    getYtdAnalytics(year, "towed"),
    getSpendPacing("combined", period),
    getSpendPacing("motive", period),
    getSpendPacing("towed", period),
  ])

  return (
    <AnalyticsDashboard
      year={year}
      period={period}
      combinedCpk={combinedCpk}
      motiveCpk={motiveCpk}
      towedCpk={towedCpk}
      combinedPacing={combinedPacing}
      motivePacing={motivePacing}
      towedPacing={towedPacing}
    />
  )
}
