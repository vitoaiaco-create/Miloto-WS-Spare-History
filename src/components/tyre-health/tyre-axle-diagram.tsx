"use client"

import { Badge } from "@/components/ui/badge"
import { AXLE_LAYOUTS, type TyreAxleKey } from "@/lib/tyre-health/constants"
import { formatIsoDay, formatShortDay } from "@/lib/tyre-health/messages"
import type { AxleState, AxleStatus, VehicleAnalysis, WheelStatus } from "@/lib/tyre-health/rules"
import { cn } from "@/lib/utils"

export const WHEEL_TONE: Record<WheelStatus, string> = {
  GREEN:
    "border-emerald-500/60 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200",
  AMBER:
    "border-amber-500/70 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200",
  RED: "border-red-500/70 bg-red-50 text-red-900 dark:bg-red-950/40 dark:text-red-200",
  SWAP: "border-blue-500/70 bg-blue-50 text-blue-900 dark:bg-blue-950/40 dark:text-blue-200",
}

export const AXLE_TONE: Record<AxleStatus, string> = {
  GREEN: "text-emerald-700 dark:text-emerald-400",
  AMBER: "text-amber-700 dark:text-amber-400",
  RED: "text-red-700 dark:text-red-400",
}

export const STATUS_DOT: Record<AxleStatus, string> = {
  GREEN: "bg-emerald-500",
  AMBER: "bg-amber-500",
  RED: "bg-red-500",
}

export function AxleStatusBadge({ status }: { status: AxleStatus }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        "gap-1.5",
        status === "RED" && "border-red-500/60 text-red-700 dark:text-red-400",
        status === "AMBER" && "border-amber-500/60 text-amber-700 dark:text-amber-400",
        status === "GREEN" && "border-emerald-500/60 text-emerald-700 dark:text-emerald-400"
      )}
    >
      <span className={cn("size-2 rounded-full", STATUS_DOT[status])} />
      {status === "RED" ? "Pull Now" : status === "AMBER" ? "Monitor" : "Balanced"}
    </Badge>
  )
}

function Wheel({ vehicle, position }: { vehicle: VehicleAnalysis; position: number }) {
  const wheel = vehicle.wheels.find((entry) => entry.position === position)
  return (
    <div
      className={cn(
        "flex max-w-[4.5rem] min-w-0 flex-1 flex-col items-center rounded-md border-2 px-1 py-1.5 text-center",
        wheel ? WHEEL_TONE[wheel.status] : "border-dashed border-border text-muted-foreground"
      )}
      title={wheel ? `P${position} measured ${formatIsoDay(wheel.date)}` : `P${position}: no reading`}
    >
      <span className="text-[10px] leading-none font-semibold opacity-70">P{position}</span>
      <span className="mt-0.5 truncate font-mono text-[11px] font-semibold tabular-nums sm:text-xs">
        {wheel ? `${wheel.mmIn}|${wheel.mmOut}` : "—"}
      </span>
    </div>
  )
}

/**
 * Top-down chassis (front at the top). Each wheel shows its latest
 * `IN|OUT` mm; the beam shows the axle label and the L/R gap. The 3-column
 * grid keeps dual wheels inside a 360px screen without clipping.
 */
export function TyreAxleDiagram({
  vehicle,
  selectedAxle,
  onSelectAxle,
}: {
  vehicle: VehicleAnalysis
  selectedAxle: TyreAxleKey | null
  onSelectAxle: (axle: TyreAxleKey) => void
}) {
  const layout = AXLE_LAYOUTS[vehicle.axleConfig]
  const isTruck = vehicle.assetType === "TRUCK"
  return (
    <div className="flex min-w-0 flex-col items-stretch rounded-2xl border bg-muted/30 p-2 sm:p-3">
      {isTruck ? (
        <div className="mx-auto mb-2 flex h-6 w-2/5 items-center justify-center rounded-t-2xl rounded-b-md border bg-background text-[10px] font-semibold tracking-widest text-muted-foreground uppercase">
          Cab
        </div>
      ) : (
        <div className="mb-2 flex flex-col items-center gap-0.5">
          <span className="size-3 rounded-full border-2 border-zinc-400 bg-background dark:border-zinc-500" />
          <span className="text-[10px] font-semibold tracking-widest text-muted-foreground uppercase">
            Kingpin
          </span>
        </div>
      )}
      <div className="flex flex-col gap-1 rounded-xl border border-dashed border-zinc-300 p-1 dark:border-zinc-700">
        {layout.map((definition) => {
          const state = vehicle.axles.find((axle) => axle.key === definition.key)
          const selected = selectedAxle === definition.key
          return (
            <button
              key={definition.key}
              type="button"
              onClick={() => onSelectAxle(definition.key)}
              aria-pressed={selected}
              className={cn(
                "grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5 rounded-lg px-1 py-1.5 transition-colors hover:bg-muted sm:gap-3 sm:px-2",
                selected && "bg-muted ring-2 ring-ring/60"
              )}
            >
              <div className="flex min-w-0 justify-end gap-1">
                {definition.left.map((position) => (
                  <Wheel key={position} vehicle={vehicle} position={position} />
                ))}
              </div>
              <div className="flex w-20 flex-col items-center sm:w-32">
                <span
                  className={cn(
                    "truncate text-[11px] font-semibold sm:text-xs",
                    AXLE_TONE[state?.status ?? "GREEN"]
                  )}
                >
                  {definition.label}
                </span>
                <div className="my-1 h-1 w-full rounded bg-zinc-400 dark:bg-zinc-600" />
                <span className="font-mono text-[10px] text-muted-foreground tabular-nums sm:text-[11px]">
                  {state?.lrGap !== null && state?.lrGap !== undefined
                    ? `Δ ${state.lrGap.toFixed(1)} mm`
                    : "Δ —"}
                </span>
              </div>
              <div className="flex min-w-0 justify-start gap-1">
                {definition.right.map((position) => (
                  <Wheel key={position} vehicle={vehicle} position={position} />
                ))}
              </div>
            </button>
          )
        })}
      </div>
      <div className="flex flex-wrap justify-center gap-x-3 gap-y-1 pt-2 text-[11px] text-muted-foreground">
        {(["GREEN", "AMBER", "RED", "SWAP"] as const).map((tone) => (
          <span key={tone} className="flex items-center gap-1">
            <span className={cn("size-2.5 rounded-sm border-2", WHEEL_TONE[tone])} />
            {tone === "SWAP" ? "Swapped" : tone === "GREEN" ? "OK" : tone === "AMBER" ? "Monitor" : "Pull now"}
          </span>
        ))}
      </div>
    </div>
  )
}

/** The tapped axle's status, averages and workshop issues. */
export function SelectedAxleSummary({
  axle,
  onShowHistory,
}: {
  axle: AxleState
  onShowHistory: () => void
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={cn("text-sm font-semibold", AXLE_TONE[axle.status])}>{axle.label}</span>
        <AxleStatusBadge status={axle.status} />
      </div>
      <p className="font-mono text-xs text-muted-foreground tabular-nums">
        L avg {axle.leftAvg?.toFixed(1) ?? "—"} vs R avg {axle.rightAvg?.toFixed(1) ?? "—"} mm
      </p>
      {axle.issues.length === 0 ? (
        <p className="text-sm text-muted-foreground">No rule is tripped on this axle.</p>
      ) : (
        <ul className="flex flex-col gap-1 text-sm">
          {axle.issues.map((issue, index) => (
            <li key={`${issue.code}-${index}`} className="flex gap-2">
              <span
                className={cn(
                  "mt-1.5 size-2 shrink-0 rounded-full",
                  issue.severity === "RED" ? "bg-red-500" : "bg-amber-500"
                )}
              />
              <span className="min-w-0">{issue.message}</span>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        onClick={onShowHistory}
        className="self-end text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        Swipe for 5-trip history →
      </button>
    </div>
  )
}

function scrubTone(mmIn: number, mmOut: number): string | null {
  const scrub = Math.abs(mmIn - mmOut)
  if (scrub >= 3) return "bg-red-100 text-red-900 dark:bg-red-950/50 dark:text-red-200"
  if (scrub >= 2) return "bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200"
  return null
}

/** Last-5-readings strip for one axle: is the gap static or widening? */
export function TyreTrendStrip({
  vehicle,
  axleKey,
}: {
  vehicle: VehicleAnalysis
  axleKey: TyreAxleKey
}) {
  const definition = AXLE_LAYOUTS[vehicle.axleConfig].find((axle) => axle.key === axleKey)
  if (!definition) return null
  const positions = [...definition.left, ...definition.right]
  const average = (snapshot: VehicleAnalysis["recentSnapshots"][number], side: readonly number[]) => {
    const values = side
      .map((position) => snapshot.readings[position])
      .filter((reading) => reading !== undefined)
      .map((reading) => (reading.mmIn + reading.mmOut) / 2)
    return values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length
  }

  return (
    <div className="max-w-full overflow-x-auto rounded-xl border">
      <table className="w-full text-[11px] sm:text-xs">
        <thead className="bg-muted/50">
          <tr>
            <th className="px-1.5 py-1.5 text-left font-medium">Date</th>
            {positions.map((position) => (
              <th key={position} className="px-1.5 py-1.5 text-center font-medium">
                P{position}
              </th>
            ))}
            <th className="px-1.5 py-1.5 text-right font-medium">L/R Δ</th>
          </tr>
        </thead>
        <tbody>
          {vehicle.recentSnapshots.length === 0 ? (
            <tr>
              <td colSpan={positions.length + 2} className="px-2 py-3 text-center text-muted-foreground">
                No readings yet.
              </td>
            </tr>
          ) : (
            [...vehicle.recentSnapshots].reverse().map((snapshot) => {
              const left = average(snapshot, definition.left)
              const right = average(snapshot, definition.right)
              const gap = left !== null && right !== null ? Math.abs(left - right) : null
              return (
                <tr key={snapshot.date} className="border-t">
                  <td className="px-1.5 py-1.5 whitespace-nowrap">{formatShortDay(snapshot.date)}</td>
                  {positions.map((position) => {
                    const reading = snapshot.readings[position]
                    return (
                      <td
                        key={position}
                        className={cn(
                          "px-1.5 py-1.5 text-center font-mono whitespace-nowrap tabular-nums",
                          reading && scrubTone(reading.mmIn, reading.mmOut)
                        )}
                      >
                        {reading ? `${reading.mmIn}|${reading.mmOut}` : "—"}
                      </td>
                    )
                  })}
                  <td
                    className={cn(
                      "px-1.5 py-1.5 text-right font-mono tabular-nums",
                      gap !== null &&
                        gap >= 2 &&
                        "bg-red-100 font-semibold text-red-900 dark:bg-red-950/50 dark:text-red-200",
                      gap !== null &&
                        gap >= 1 &&
                        gap < 2 &&
                        "bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200"
                    )}
                  >
                    {gap === null ? "—" : gap.toFixed(1)}
                  </td>
                </tr>
              )
            })
          )}
        </tbody>
      </table>
    </div>
  )
}
