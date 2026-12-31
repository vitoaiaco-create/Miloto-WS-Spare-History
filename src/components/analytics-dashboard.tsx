"use client"

import {
  type SpendPacing,
  type YtdAnalytics,
  type YtdAnalyticsPoint,
} from "@/actions/analytics"
import { AnalyticsCpkChart } from "@/components/analytics-cpk-chart"
import { MomDataTable } from "@/components/mom-data-table"
import { SpendPacingDashboard } from "@/components/spend-pacing-dashboard"
import {
  FinancialsYearSelect,
  SpendPacingPeriodSelect,
} from "@/components/spend-pacing-period-select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  formatAnalyticsPeriod,
  type AnalyticsPeriod,
} from "@/lib/analytics-period"

export type AnalyticsViewProps = {
  year: number
  cpkData: YtdAnalyticsPoint[]
  avgTotalUsd: number | null
  avgCpk: number | null
  baseline2026AvgTotalUsd: number | null
  baseline2026AvgCpk: number | null
  spendPacing: SpendPacing
  period: AnalyticsPeriod
}

function FleetAnalyticsView({
  year,
  cpkData,
  avgTotalUsd,
  avgCpk,
  baseline2026AvgTotalUsd,
  baseline2026AvgCpk,
  spendPacing,
  period,
}: AnalyticsViewProps) {
  return (
    <div className="flex flex-col gap-6">
      <MomDataTable
        year={year}
        data={cpkData}
        fleetKm={cpkData.map(({ month, totalKm }) => ({ month, totalKm }))}
      />
      <AnalyticsCpkChart
        year={year}
        data={cpkData}
        avgTotalUsd={avgTotalUsd}
        avgCpk={avgCpk}
        baseline2026AvgTotalUsd={baseline2026AvgTotalUsd}
        baseline2026AvgCpk={baseline2026AvgCpk}
      />
      {/* Keyed by month so the selected day resets when the month changes. */}
      <SpendPacingDashboard
        key={formatAnalyticsPeriod(period)}
        {...spendPacing}
        period={period}
      />
    </div>
  )
}

export function AnalyticsDashboard({
  year,
  period,
  combinedCpk,
  motiveCpk,
  towedCpk,
  combinedPacing,
  motivePacing,
  towedPacing,
}: {
  year: number
  period: AnalyticsPeriod
  combinedCpk: YtdAnalytics
  motiveCpk: YtdAnalytics
  towedCpk: YtdAnalytics
  combinedPacing: SpendPacing
  motivePacing: SpendPacing
  towedPacing: SpendPacing
}) {
  const combinedViewProps: AnalyticsViewProps = {
    cpkData: combinedCpk.months,
    avgTotalUsd: combinedCpk.avgTotalUsd,
    avgCpk: combinedCpk.avgCpk,
    baseline2026AvgTotalUsd: combinedCpk.baseline2026AvgTotalUsd,
    baseline2026AvgCpk: combinedCpk.baseline2026AvgCpk,
    spendPacing: combinedPacing,
    year,
    period,
  }
  const motiveViewProps: AnalyticsViewProps = {
    cpkData: motiveCpk.months,
    avgTotalUsd: motiveCpk.avgTotalUsd,
    avgCpk: motiveCpk.avgCpk,
    baseline2026AvgTotalUsd: motiveCpk.baseline2026AvgTotalUsd,
    baseline2026AvgCpk: motiveCpk.baseline2026AvgCpk,
    spendPacing: motivePacing,
    year,
    period,
  }
  const towedViewProps: AnalyticsViewProps = {
    cpkData: towedCpk.months,
    avgTotalUsd: towedCpk.avgTotalUsd,
    avgCpk: towedCpk.avgCpk,
    baseline2026AvgTotalUsd: towedCpk.baseline2026AvgTotalUsd,
    baseline2026AvgCpk: towedCpk.baseline2026AvgCpk,
    spendPacing: towedPacing,
    year,
    period,
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <FinancialsYearSelect year={year} />
        <SpendPacingPeriodSelect period={period} />
      </div>
      <Tabs defaultValue="combined" className="gap-6">
        <TabsList className="grid w-full max-w-[400px] grid-cols-3">
          <TabsTrigger className="px-6 text-base" value="combined">
            All Miloto
          </TabsTrigger>
          <TabsTrigger className="px-6 text-base" value="motive">
            Trucks
          </TabsTrigger>
          <TabsTrigger className="px-6 text-base" value="towed">
            Trailers
          </TabsTrigger>
        </TabsList>
        <TabsContent value="combined">
          <FleetAnalyticsView {...combinedViewProps} />
        </TabsContent>
        <TabsContent value="motive">
          <FleetAnalyticsView {...motiveViewProps} />
        </TabsContent>
        <TabsContent value="towed">
          <FleetAnalyticsView {...towedViewProps} />
        </TabsContent>
      </Tabs>
    </div>
  )
}
