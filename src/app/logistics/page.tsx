import { auth } from "@clerk/nextjs/server"
import { redirect } from "next/navigation"

import {
  getTireDamagesByAsset,
  getTireDamagesByDriver,
} from "@/actions/logistics"
import { LogisticsDashboard } from "@/components/logistics-dashboard"
import { currentAnalyticsPeriod } from "@/lib/analytics-period"
import { parseLogisticsPeriod } from "@/lib/logistics-period"
import {
  calculateMonthlyYieldMatrix,
  calculateMotiveUnitYield,
  calculateOperatorYield,
} from "@/lib/logistics-scoring"

// Without `?year=&month=` this page reports on the most recently completed
// month, which changes every month. Force dynamic rendering so it's never served from a stale
// static/ISR cache (e.g. one generated back when August was still current).
export const dynamic = "force-dynamic"

export default async function LogisticsAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const { userId, sessionClaims } = await auth()

  if (!userId) {
    redirect("/sign-in")
  }

  const role = sessionClaims?.metadata?.role
  const isAdmin = role === "admin"
  const hasLogisticsModule =
    sessionClaims?.metadata?.modules?.includes("logistics_analytics") ?? false

  if (role === "oils_only" || (!isAdmin && !hasLogisticsModule)) {
    redirect("/")
  }

  const params = await searchParams
  const now = new Date()
  const { year, month } = parseLogisticsPeriod(params.year, params.month, now)

  const [yieldMatrix, motiveData, operatorData, tireDamages, tireDamageDrivers] =
    await Promise.all([
      calculateMonthlyYieldMatrix(year, month),
      calculateMotiveUnitYield(year, month),
      calculateOperatorYield(year, month),
      getTireDamagesByAsset(year),
      getTireDamagesByDriver(year),
    ])

  return (
    <LogisticsDashboard
      data={yieldMatrix.scores}
      driverCombinedData={yieldMatrix.driverCombined}
      motiveData={motiveData}
      operatorData={operatorData}
      tireDamages={tireDamages}
      tireDamageDrivers={tireDamageDrivers}
      year={year}
      month={month}
      currentPeriod={currentAnalyticsPeriod(now)}
    />
  )
}
