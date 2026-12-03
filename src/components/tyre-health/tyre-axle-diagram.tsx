"use client"

import { AXLE_LAYOUTS, type TyreAxleKey } from "@/lib/tyre-health/constants"
import { formatIsoDay } from "@/lib/tyre-health/messages"
import type { AxleStatus, VehicleAnalysis, WheelStatus } from "@/lib/tyre-health/rules"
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

function Wheel({ vehicle, position }: { vehicle: VehicleAnalysis; position: number }) {
  const wheel = vehicle.wheels.find((entry) => entry.position === position)
  return (
    <div
      className={cn(
        "flex w-[4.75rem] flex-col items-center rounded-md border-2 px-1 py-1.5 text-center",
        wheel ? WHEEL_TONE[wheel.status] : "border-dashed border-border text-muted-foreground"
      )}
      title={wheel ? `P${position} measured ${formatIsoDay(wheel.date)}` : `P${position}: no reading`}
    >
      <span className="text-[10px] font-semibold uppercase opacity-70">P{position}</span>
      <span className="font-mono text-xs font-semibold tabular-nums">
        {wheel ? `${wheel.mmIn} | ${wheel.mmOut}` : "—"}
      </span>
    </div>
  )
}

/**
 * Top-down schematic (front at the top). Each wheel shows its latest
 * `IN | OUT` mm; the axle beam shows the L / R averages and the gap.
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
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border bg-muted/30 p-3">
      <span className="text-[10px] font-semibold tracking-widest text-muted-foreground uppercase">
        Front
      </span>
      {layout.map((definition) => {
        const state = vehicle.axles.find((axle) => axle.key === definition.key)
        const selected = selectedAxle === definition.key
        return (
          <button
            key={definition.key}
            type="button"
            onClick={() => onSelectAxle(definition.key)}
            className={cn(
              "flex w-full items-center justify-center gap-2 rounded-lg px-2 py-2 transition-colors hover:bg-muted",
              selected && "bg-muted ring-2 ring-ring/60"
            )}
          >
            <div className="flex gap-1">
              {definition.left.map((position) => (
                <Wheel key={position} vehicle={vehicle} position={position} />
              ))}
            </div>
            <div className="flex min-w-[8.5rem] flex-1 flex-col items-center">
              <span className={cn("text-xs font-semibold", AXLE_TONE[state?.status ?? "GREEN"])}>
                {definition.label}
              </span>
              <div className="my-1 h-1 w-full rounded bg-zinc-400 dark:bg-zinc-600" />
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                L {state?.leftAvg?.toFixed(1) ?? "—"} · R {state?.rightAvg?.toFixed(1) ?? "—"}
                {state?.lrGap !== null && state?.lrGap !== undefined
                  ? ` · Δ ${state.lrGap.toFixed(1)}`
                  : ""}
              </span>
            </div>
            <div className="flex gap-1">
              {definition.right.map((position) => (
                <Wheel key={position} vehicle={vehicle} position={position} />
              ))}
            </div>
          </button>
        )
      })}
      <div className="flex flex-wrap justify-center gap-3 pt-1 text-[11px] text-muted-foreground">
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
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full text-xs">
        <thead className="bg-muted/50">
          <tr>
            <th className="px-2 py-1.5 text-left font-medium">Date</th>
            {positions.map((position) => (
              <th key={position} className="px-2 py-1.5 text-center font-medium">
                P{position}
              </th>
            ))}
            <th className="px-2 py-1.5 text-right font-medium">L–R gap</th>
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
                  <td className="px-2 py-1.5 whitespace-nowrap">{formatIsoDay(snapshot.date)}</td>
                  {positions.map((position) => {
                    const reading = snapshot.readings[position]
                    return (
                      <td key={position} className="px-2 py-1.5 text-center font-mono tabular-nums">
                        {reading ? `${reading.mmIn}|${reading.mmOut}` : "—"}
                      </td>
                    )
                  })}
                  <td
                    className={cn(
                      "px-2 py-1.5 text-right font-mono tabular-nums",
                      gap !== null && gap >= 2 && "font-semibold text-red-600 dark:text-red-400",
                      gap !== null && gap >= 1 && gap < 2 && "text-amber-600 dark:text-amber-400"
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
