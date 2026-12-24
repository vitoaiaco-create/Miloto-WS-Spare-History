"use client"

import { useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  XAxis,
  YAxis,
} from "recharts"

import type {
  AnalyticsSparesDrilldownQuery,
  SubEquipmentSummary,
} from "@/actions/analytics"
import { AnalyticsSparesDrilldownDialog } from "@/components/analytics-spares-drilldown-dialog"
import {
  Card,
  CardAction,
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
  buildSubEquipmentDonutSlices,
  percentChange,
  periodLabel,
  type AnalyticsFleetScope,
  type SubEquipmentDonutSlice,
} from "@/lib/analytics-sub-equipment"
import { cn } from "@/lib/utils"

export type SubEquipmentFleet = "all" | "trucks" | "trailers"

const FLEET_LABELS: Record<SubEquipmentFleet, string> = {
  all: "All Fleet",
  trucks: "Trucks",
  trailers: "Trailers",
}

const CHART_LIMIT = 15
const DONUT_NAMED_SLICES = 8
const RANKED_TABLE_ID = "ranked-sub-equipment-table"

type ChartMode = "donut" | "bar"

// The theme's --chart-1..5 are grayscale, so the donut uses a validated
// 8-hue categorical palette (adjacent-pair CVD and normal-vision separation
// checked in light and dark), stepped per mode via CSS variables. "Other"
// is a recessive slate so it never reads as a ninth category.
const DONUT_PALETTE_CLASSNAME = [
  "[--slice-1:#257de0] dark:[--slice-1:#338ced]",
  "[--slice-2:#f47230] dark:[--slice-2:#e76624]",
  "[--slice-3:#00b894] dark:[--slice-3:#00a888]",
  "[--slice-4:#f2a600] dark:[--slice-4:#d28e05]",
  "[--slice-5:#ee7fac] dark:[--slice-5:#e24d8b]",
  "[--slice-6:#008a17] dark:[--slice-6:#0aac23]",
  "[--slice-7:#6a4ce2] dark:[--slice-7:#9887ef]",
  "[--slice-8:#ec4647] dark:[--slice-8:#eb6263]",
  "[--slice-other:#94a3b8] dark:[--slice-other:#64748b]",
].join(" ")

function sliceColor(slice: SubEquipmentDonutSlice, index: number) {
  return slice.isOther ? "var(--slice-other)" : `var(--slice-${(index % DONUT_NAMED_SLICES) + 1})`
}

function sliceLabel(slice: SubEquipmentDonutSlice) {
  return slice.isOther
    ? `Other (${slice.categoryCount} ${slice.categoryCount === 1 ? "category" : "categories"})`
    : slice.subEquipment
}

function DonutTooltip({
  active,
  payload,
}: {
  active?: boolean
  payload?: ReadonlyArray<{ payload?: unknown }>
}) {
  const slice = payload?.[0]?.payload as SubEquipmentDonutSlice | undefined
  if (!active || !slice) return null
  return (
    <div className="grid min-w-[10rem] gap-1 rounded-lg border bg-background px-2.5 py-1.5 text-xs shadow-xl">
      <p className="font-medium text-foreground">{sliceLabel(slice)}</p>
      <div className="flex items-center justify-between gap-4">
        <span className="text-muted-foreground">Spend</span>
        <span className="font-mono font-medium tabular-nums">{formatUsd(slice.totalUsd)}</span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-muted-foreground">Share</span>
        <span className="font-mono font-medium tabular-nums">{formatPercent(slice.percentage)}</span>
      </div>
    </div>
  )
}

function SubEquipmentDonut({
  slices,
  totalUsd,
  onSelect,
}: {
  slices: SubEquipmentDonutSlice[]
  totalUsd: number
  onSelect: (slice: SubEquipmentDonutSlice) => void
}) {
  return (
    <div
      className={cn(
        "grid items-center gap-6 lg:grid-cols-[minmax(0,320px)_1fr]",
        DONUT_PALETTE_CLASSNAME
      )}
    >
      <div className="relative mx-auto aspect-square w-full max-w-[320px]">
        <ChartContainer config={chartConfig} className="aspect-square w-full">
          <PieChart>
            <ChartTooltip content={<DonutTooltip />} />
            <Pie
              data={slices}
              dataKey="totalUsd"
              nameKey="subEquipment"
              innerRadius={70}
              outerRadius={112}
              paddingAngle={2}
              stroke="var(--background)"
              strokeWidth={2}
              cursor="pointer"
              isAnimationActive={false}
              onClick={(_: unknown, index: number) => {
                const slice = slices[index]
                if (slice) onSelect(slice)
              }}
            >
              {slices.map((slice, index) => (
                <Cell
                  key={slice.isOther ? "__other__" : slice.subEquipment}
                  fill={sliceColor(slice, index)}
                />
              ))}
            </Pie>
          </PieChart>
        </ChartContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-mono text-2xl font-semibold tabular-nums">
            {formatCompactUsd(totalUsd)}
          </span>
          <span className="text-xs text-muted-foreground">Total Spend</span>
        </div>
      </div>

      <ul className="flex flex-col gap-1" aria-label="Sub-Equipment share legend">
        {slices.map((slice, index) => (
          <li key={slice.isOther ? "__other__" : slice.subEquipment}>
            <button
              type="button"
              onClick={() => onSelect(slice)}
              className="flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
            >
              <span
                aria-hidden
                className="size-3 shrink-0 rounded-sm"
                style={{ backgroundColor: sliceColor(slice, index) }}
              />
              <span
                className={cn(
                  "min-w-0 flex-1 truncate",
                  slice.isOther ? "text-muted-foreground" : "font-medium"
                )}
                title={sliceLabel(slice)}
              >
                {sliceLabel(slice)}
              </span>
              <span className="w-14 text-right font-mono text-xs text-muted-foreground tabular-nums">
                {formatPercent(slice.percentage)}
              </span>
              <span className="w-28 text-right font-mono tabular-nums">
                {formatUsd(slice.totalUsd)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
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
  const [chartMode, setChartMode] = useState<ChartMode>("donut")
  const chartRows = summary.rows.slice(0, CHART_LIMIT)
  const donutSlices = buildSubEquipmentDonutSlices(
    summary.rows,
    DONUT_NAMED_SLICES
  )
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

  // "Other" has no single Sub-Equipment to drill into, so it jumps to the
  // full ranked table instead.
  function selectSlice(slice: SubEquipmentDonutSlice) {
    if (slice.isOther) {
      document
        .getElementById(RANKED_TABLE_ID)
        ?.scrollIntoView({ behavior: "smooth", block: "start" })
      return
    }
    openDrilldown(slice.subEquipment)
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
          <CardTitle>
            {chartMode === "donut"
              ? `Sub-Equipment Share — Top ${DONUT_NAMED_SLICES} + Other`
              : `Sub-Equipment Pareto — Top ${CHART_LIMIT}`}
          </CardTitle>
          <CardDescription>
            {FLEET_LABELS[fleet]} · {label} · spend by ERP Sub-Equipment.{" "}
            {chartMode === "donut"
              ? "Click a slice or legend row to see its Spares History lines; “Other” jumps to the full ranked table."
              : "Click a bar to see every Spares History line behind it."}
          </CardDescription>
          <CardAction>
            <Tabs
              value={chartMode}
              onValueChange={(value) => {
                if (value === "donut" || value === "bar") setChartMode(value)
              }}
            >
              <TabsList aria-label="Chart type">
                <TabsTrigger value="donut">Donut</TabsTrigger>
                <TabsTrigger value="bar">Bar</TabsTrigger>
              </TabsList>
            </Tabs>
          </CardAction>
        </CardHeader>
        <CardContent>
          {chartRows.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No Sub-Equipment spend recorded for this period.
            </p>
          ) : chartMode === "donut" ? (
            <SubEquipmentDonut
              slices={donutSlices}
              totalUsd={summary.totalUsd}
              onSelect={selectSlice}
            />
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

      <Card id={RANKED_TABLE_ID} className="scroll-mt-6">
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
