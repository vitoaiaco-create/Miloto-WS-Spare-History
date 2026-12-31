"use client"

import { useId, useRef, useState, type CSSProperties } from "react"
import {
  CartesianGrid,
  Line,
  LineChart,
  XAxis,
  YAxis,
} from "recharts"

import { AnalyticsAverageLines } from "@/components/analytics-average-lines"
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
import { ExportMenu } from "@/components/ui/export-menu"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"

export type AnalyticsCpkPoint = {
  month: string
  totalUsd: number | null
  cpk: number | null
}

type ChartMetric = "totalUsd" | "cpk"

const chartConfig = {
  totalUsd: {
    label: "Total spend",
    color: "var(--chart-1)",
  },
  cpk: {
    label: "Cost per km",
    color: "var(--chart-2)",
  },
} satisfies ChartConfig

const usdCompact = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 1,
})

const usdFull = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
})

const cpkFormat = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

function formatAxisValue(metric: ChartMetric, value: number) {
  return metric === "cpk" ? cpkFormat.format(value) : usdCompact.format(value)
}

function formatTooltipValue(metric: ChartMetric, value: unknown) {
  if (value === null || value === undefined) return "—"
  const numeric = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(numeric)) return "—"

  return metric === "cpk" ? cpkFormat.format(numeric) : usdFull.format(numeric)
}

export function AnalyticsCpkChart({
  year,
  data,
  avgTotalUsd,
  avgCpk,
  baseline2026AvgTotalUsd,
  baseline2026AvgCpk,
}: {
  year: number
  data: AnalyticsCpkPoint[]
  avgTotalUsd: number | null
  avgCpk: number | null
  baseline2026AvgTotalUsd: number | null
  baseline2026AvgCpk: number | null
}) {
  const switchId = useId()
  const chartRef = useRef<HTMLDivElement>(null)
  const [metric, setMetric] = useState<ChartMetric>("totalUsd")
  const isCpk = metric === "cpk"
  const average = isCpk ? avgCpk : avgTotalUsd
  const benchmark = isCpk ? baseline2026AvgCpk : baseline2026AvgTotalUsd

  return (
    <Card>
      <CardHeader>
        <CardTitle>{isCpk ? "Cost per km" : "Monthly spend"}</CardTitle>
        <CardDescription>
          {isCpk
            ? `Month-on-month workshop cost per kilometre, ${year}`
            : `Month-on-month workshop spend in USD, ${year}`}
        </CardDescription>
        <CardAction>
          <div className="flex items-center gap-2">
            <Label
              className={cn(
                "cursor-pointer",
                isCpk && "text-muted-foreground"
              )}
              onClick={() => setMetric("totalUsd")}
            >
              USD spend
            </Label>
            <Switch
              id={switchId}
              checked={isCpk}
              onCheckedChange={(checked) =>
                setMetric(checked ? "cpk" : "totalUsd")
              }
            />
            <Label htmlFor={switchId} className="sr-only">
              Show cost per km instead of USD spend
            </Label>
            <Label
              className={cn(
                "cursor-pointer",
                !isCpk && "text-muted-foreground"
              )}
              onClick={() => setMetric("cpk")}
            >
              CPK
            </Label>
          </div>
        </CardAction>
      </CardHeader>
      <CardContent>
        <div className="relative mt-4 rounded-md border bg-background p-4 pt-8">
          <ExportMenu
            targetRef={chartRef}
            filename={isCpk ? "financials-cpk-chart" : "financials-monthly-spend"}
            className="absolute top-2 right-2 z-40"
          />
          <div ref={chartRef} className="bg-background">
            {data.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                No monthly spend data to chart yet.
              </p>
            ) : (
              <ChartContainer
                config={chartConfig}
                className="aspect-auto h-[280px] w-full"
              >
                <LineChart
                  accessibilityLayer
                  data={data}
                  margin={{ top: 18, right: 12, left: 4 }}
                >
                  <CartesianGrid vertical={false} />
                  <XAxis
                    dataKey="month"
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                  />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    width="auto"
                    domain={[0, "auto"]}
                    tickFormatter={(value) =>
                      formatAxisValue(metric, Number(value))
                    }
                  />
                  <ChartTooltip
                    content={
                      <ChartTooltipContent
                        formatter={(value, name, item) => (
                          <>
                            <div
                              className="h-2.5 w-2.5 shrink-0 rounded-[2px] border-(--color-border) bg-(--color-bg)"
                              style={
                                {
                                  "--color-bg": item.color,
                                  "--color-border": item.color,
                                } as CSSProperties
                              }
                            />
                            <div className="flex flex-1 items-center justify-between leading-none">
                              <span className="text-muted-foreground">
                                {chartConfig[name as keyof typeof chartConfig]
                                  ?.label ?? name}
                              </span>
                              <span className="font-mono font-medium text-foreground tabular-nums">
                                {formatTooltipValue(metric, value)}
                              </span>
                            </div>
                          </>
                        )}
                      />
                    }
                  />
                  <AnalyticsAverageLines
                    average={average}
                    averageLabel="YTD avg"
                    color={`var(--color-${metric})`}
                    labelColor="var(--muted-foreground)"
                    benchmark={benchmark}
                    formatValue={(value) => formatAxisValue(metric, value)}
                  />
                  <Line
                    key={metric}
                    dataKey={metric}
                    type="monotone"
                    stroke={`var(--color-${metric})`}
                    strokeWidth={2.5}
                    dot={{
                      r: 3,
                      strokeWidth: 2,
                      fill: `var(--color-${metric})`,
                    }}
                    activeDot={{ r: 4 }}
                  />
                </LineChart>
              </ChartContainer>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
