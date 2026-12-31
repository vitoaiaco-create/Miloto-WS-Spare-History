"use client"

import { Label as RechartsLabel, ReferenceLine } from "recharts"

import {
  BENCHMARK_YEAR,
  benchmarkLabelPosition,
} from "@/lib/analytics-averages"

// Amber reads on both themes and stays distinct from the grayscale
// --chart-* series colours.
const BENCHMARK_COLOR = "#d97706"

/**
 * The horizontal average lines of a Workshop Analytics chart: the selected
 * period's own average and the 2026 benchmark. Each is drawn only when it
 * exists. `extendDomain` keeps a line visible when it sits above the data,
 * e.g. the 2026 benchmark over a quiet January.
 */
export function AnalyticsAverageLines({
  average,
  averageLabel,
  color,
  labelColor = color,
  strokeWidth = 1,
  benchmark,
  formatValue,
}: {
  average: number | null
  /** Text before the value, e.g. `YTD avg`. */
  averageLabel: string
  color: string
  labelColor?: string
  strokeWidth?: number
  benchmark: number | null
  formatValue: (value: number) => string
}) {
  return (
    <>
      {average !== null ? (
        <ReferenceLine
          y={average}
          stroke={color}
          strokeWidth={strokeWidth}
          strokeDasharray="6 4"
          ifOverflow="extendDomain"
        >
          <RechartsLabel
            value={`${averageLabel} ${formatValue(average)}`}
            position="insideTopRight"
            fill={labelColor}
            fontSize={12}
            fontWeight={600}
          />
        </ReferenceLine>
      ) : null}
      {benchmark !== null ? (
        <ReferenceLine
          y={benchmark}
          stroke={BENCHMARK_COLOR}
          strokeWidth={strokeWidth}
          strokeDasharray="4 4"
          ifOverflow="extendDomain"
        >
          <RechartsLabel
            value={`${BENCHMARK_YEAR} avg ${formatValue(benchmark)}`}
            position={benchmarkLabelPosition(average, benchmark)}
            fill={BENCHMARK_COLOR}
            fontSize={12}
            fontWeight={600}
          />
        </ReferenceLine>
      ) : null}
    </>
  )
}
