"use client"

import { useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts"

import type {
  AnalyticsSparesDrilldownQuery,
  SubEquipmentSummary,
} from "@/actions/analytics"
import { AnalyticsSparesDrilldownDialog } from "@/components/analytics-spares-drilldown-dialog"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  formatCompactUsd,
  formatPercent,
  formatPercentChange,
  formatUsd,
} from "@/lib/analytics-format"
import {
  MONTH_NAMES,
  percentChange,
  periodLabel,
  type AnalyticsFleetScope,
} from "@/lib/analytics-sub-equipment"
import { cn } from "@/lib/utils"

export type SubEquipmentFleet = "all" | "trucks" | "trailers"

const FLEET_LABELS: Record<SubEquipmentFleet, string> = {
  all: "All Fleet",
  trucks: "Trucks",
  trailers: "Trailers",
}

const CHART_LIMIT = 15
const YEAR_SPAN = 6

const chartConfig = {
  totalUsd: { label: "Spend", color: "var(--chart-1)" },
} satisfies ChartConfig

function searchString(fleet: SubEquipmentFleet, year: number, month?: number) {
  const params = new URLSearchParams()
  if (fleet !== "all") params.set("fleet", fleet)
  if (year !== new Date().getFullYear()) params.set("year", String(year))
  if (month !== undefined) params.set("month", String(month))
  const query = params.toString()
  return query ? `?${query}` : ""
}

/** Spend going up is bad news for a cost view, so increases read red. */
function ChangeBadge({ change }: { change: number | null }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md px-1.5 py-0.5 font-mono text-xs font-medium tabular-nums",
        change === null
          ? "bg-muted text-muted-foreground"
          : change > 0
            ? "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300"
            : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
      )}
    >
      {change === null ? "no prior" : `${change > 0 ? "▲" : change < 0 ? "▼" : ""} ${formatPercentChange(change)}`}
    </span>
  )
}

function KpiCard({
  label,
  value,
  detail,
}: {
  label: string
  value: string
  detail?: ReactNode
}) {
  return (
    <Card size="sm">
      <CardContent className="flex flex-col gap-1">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className="truncate text-2xl font-semibold tabular-nums" title={value}>
          {value}
        </p>
        {detail ? <div className="text-xs text-muted-foreground">{detail}</div> : null}
      </CardContent>
    </Card>
  )
}

export function SubEquipmentInsights({
  summary,
  fleet,
  fleetType,
  year,
  month,
}: {
  summary: SubEquipmentSummary
  fleet: SubEquipmentFleet
  fleetType: AnalyticsFleetScope
  year: number
  month?: number
}) {
  const router = useRouter()
  const [drilldown, setDrilldown] = useState<{
    subEquipment: string
    query: AnalyticsSparesDrilldownQuery
  } | null>(null)
  const currentYear = new Date().getFullYear()
  const years = Array.from(
    new Set([
      ...Array.from({ length: YEAR_SPAN }, (_, index) => currentYear - index),
      year,
    ])
  ).sort((left, right) => right - left)
  const label = periodLabel(year, month)
  const priorLabel = month === undefined ? `${year - 1}` : "prior month"
  const totalChange = percentChange(summary.totalUsd, summary.priorPeriodTotalUsd)
  const chartRows = summary.rows.slice(0, CHART_LIMIT)
  const lineCount = summary.rows.reduce((total, row) => total + row.lineCount, 0)

  function goTo(next: { fleet?: SubEquipmentFleet; year?: number; month?: number | undefined }) {
    router.replace(
      `/analytics/sub-equipment${searchString(
        next.fleet ?? fleet,
        next.year ?? year,
        "month" in next ? next.month : month
      )}`,
      { scroll: false }
    )
  }

  function openDrilldown(subEquipment: string) {
    setDrilldown({
      subEquipment,
      query: { year, month, fleetType, subEquipment },
    })
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label>Fleet</Label>
          <Tabs
            value={fleet}
            onValueChange={(value) => {
              if (value === "all" || value === "trucks" || value === "trailers") {
                goTo({ fleet: value })
              }
            }}
          >
            <TabsList className="grid w-full grid-cols-3 lg:w-[300px]">
              <TabsTrigger value="all">All Fleet</TabsTrigger>
              <TabsTrigger value="trucks">Trucks</TabsTrigger>
              <TabsTrigger value="trailers">Trailers</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        <div className="flex min-w-0 flex-col gap-1.5 lg:w-[140px]">
          <Label htmlFor="sub-equipment-year">Year</Label>
          <Select
            value={String(year)}
            onValueChange={(value) => {
              if (value) goTo({ year: Number(value) })
            }}
          >
            <SelectTrigger id="sub-equipment-year" className="w-full">
              <SelectValue placeholder="Year" />
            </SelectTrigger>
            <SelectContent>
              {years.map((option) => (
                <SelectItem key={option} value={String(option)}>
                  {option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex min-w-0 flex-col gap-1.5 lg:w-[200px]">
          <Label htmlFor="sub-equipment-month">Month</Label>
          <Select
            value={month === undefined ? "full" : String(month)}
            onValueChange={(value) => {
              if (!value) return
              goTo({ month: value === "full" ? undefined : Number(value) })
            }}
          >
            <SelectTrigger id="sub-equipment-month" className="w-full">
              <SelectValue placeholder="Month" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="full">Full Year</SelectItem>
              {MONTH_NAMES.map((name, index) => (
                <SelectItem key={name} value={String(index + 1)}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Total Spend"
          value={formatUsd(summary.totalUsd)}
          detail={
            <span className="inline-flex items-center gap-1.5">
              <ChangeBadge change={totalChange} /> vs. {priorLabel}
            </span>
          }
        />
        <KpiCard
          label="Active Units"
          value={summary.activeUnits.toLocaleString("en-US")}
          detail={`${FLEET_LABELS[fleet]} with spend in ${label}`}
        />
        <KpiCard
          label="Top Sub-Equipment Driver"
          value={summary.topSubEquipment ?? "—"}
          detail={
            summary.rows[0]
              ? `${formatUsd(summary.rows[0].totalUsd)} · ${formatPercent(summary.rows[0].percentage)} of spend`
              : undefined
          }
        />
        <KpiCard
          label="Avg Spend / Unit"
          value={formatUsd(summary.avgPerUnit)}
          detail={`Across ${summary.activeUnits.toLocaleString("en-US")} units`}
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Sub-Equipment Pareto — Top {CHART_LIMIT}</CardTitle>
          <CardDescription>
            {FLEET_LABELS[fleet]} · {label} · spend by ERP Sub-Equipment. Click a
            bar to see every Spares History line behind it.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {chartRows.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No Sub-Equipment spend recorded for this period.
            </p>
          ) : (
            <ChartContainer
              config={chartConfig}
              className="aspect-auto w-full"
              style={{ height: Math.max(160, chartRows.length * 34 + 40) }}
            >
              <BarChart
                accessibilityLayer
                data={chartRows}
                layout="vertical"
                margin={{ top: 4, right: 24, left: 4, bottom: 4 }}
                barCategoryGap={4}
              >
                <CartesianGrid horizontal={false} />
                <XAxis
                  type="number"
                  dataKey="totalUsd"
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(value) => formatCompactUsd(Number(value))}
                />
                <YAxis
                  type="category"
                  dataKey="subEquipment"
                  tickLine={false}
                  axisLine={false}
                  width={150}
                  interval={0}
                  tick={{ fontSize: 12 }}
                />
                <ChartTooltip
                  cursor={{ fill: "var(--muted)", opacity: 0.5 }}
                  content={
                    <ChartTooltipContent
                      hideIndicator
                      formatter={(value) => (
                        <span className="font-mono font-medium tabular-nums">
                          {formatUsd(Number(value))}
                        </span>
                      )}
                    />
                  }
                />
                <Bar
                  dataKey="totalUsd"
                  fill="var(--color-totalUsd)"
                  radius={[0, 4, 4, 0]}
                  maxBarSize={24}
                  cursor="pointer"
                  onClick={(data: unknown) => {
                    const payload =
                      data && typeof data === "object" && "payload" in data
                        ? (data as { payload: unknown }).payload
                        : null
                    if (
                      payload &&
                      typeof payload === "object" &&
                      "subEquipment" in payload &&
                      typeof payload.subEquipment === "string"
                    ) {
                      openDrilldown(payload.subEquipment)
                    }
                  }}
                />
              </BarChart>
            </ChartContainer>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Ranked Sub-Equipment Spend</CardTitle>
          <CardDescription>
            All {summary.rows.length} ERP Sub-Equipment categories. Click a row
            for the granular spares lines. &ldquo;vs. Prior&rdquo; compares
            with {priorLabel}.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Sub-Equipment</TableHead>
                <TableHead className="text-right">Total Spend (USD)</TableHead>
                <TableHead className="text-right">% of Fleet</TableHead>
                <TableHead className="text-right">Units Affected</TableHead>
                <TableHead className="text-right">Avg / Unit</TableHead>
                <TableHead className="text-right">Lines</TableHead>
                <TableHead className="text-right">vs. Prior</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {summary.rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-muted-foreground">
                    No Sub-Equipment spend recorded for this period.
                  </TableCell>
                </TableRow>
              ) : (
                summary.rows.map((row) => (
                  <TableRow
                    key={row.subEquipment}
                    className="cursor-pointer"
                    tabIndex={0}
                    onClick={() => openDrilldown(row.subEquipment)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault()
                        openDrilldown(row.subEquipment)
                      }
                    }}
                  >
                    <TableCell className="font-medium text-blue-600 dark:text-blue-400">
                      {row.subEquipment}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {formatUsd(row.totalUsd)}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {formatPercent(row.percentage)}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {row.unitsAffected}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {formatUsd(row.avgPerUnit)}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {row.lineCount.toLocaleString("en-US")}
                    </TableCell>
                    <TableCell className="text-right">
                      <ChangeBadge
                        change={percentChange(row.totalUsd, row.priorTotalUsd)}
                      />
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
            {summary.rows.length > 0 ? (
              <TableFooter>
                <TableRow className="bg-muted hover:bg-muted">
                  <TableCell className="font-semibold">Total</TableCell>
                  <TableCell className="text-right font-mono font-semibold tabular-nums">
                    {formatUsd(summary.totalUsd)}
                  </TableCell>
                  <TableCell className="text-right font-mono font-semibold tabular-nums">
                    {formatPercent(100)}
                  </TableCell>
                  <TableCell className="text-right font-mono font-semibold tabular-nums">
                    {summary.activeUnits}
                  </TableCell>
                  <TableCell className="text-right font-mono font-semibold tabular-nums">
                    {formatUsd(summary.avgPerUnit)}
                  </TableCell>
                  <TableCell className="text-right font-mono font-semibold tabular-nums">
                    {lineCount.toLocaleString("en-US")}
                  </TableCell>
                  <TableCell className="text-right">
                    <ChangeBadge change={totalChange} />
                  </TableCell>
                </TableRow>
              </TableFooter>
            ) : null}
          </Table>
        </CardContent>
      </Card>

      <AnalyticsSparesDrilldownDialog
        title={drilldown ? `${drilldown.subEquipment} — Spares Lines` : ""}
        subtitle={`${FLEET_LABELS[fleet]} · ${label}`}
        queryParams={drilldown?.query ?? null}
        open={drilldown !== null}
        onClose={() => setDrilldown(null)}
      />
    </div>
  )
}
