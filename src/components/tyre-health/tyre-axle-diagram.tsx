"use client"

import { Fragment } from "react"

import { Badge } from "@/components/ui/badge"
import { AXLE_LAYOUTS, type TyreAxleKey } from "@/lib/tyre-health/constants"
import {
  earlierMilestones,
  placeMilestones,
  type ActivityEntry,
  type ActivityKind,
} from "@/lib/tyre-health/context"
import { formatIsoDay, formatShortDay } from "@/lib/tyre-health/messages"
import type {
  AxleState,
  AxleStatus,
  SnapshotRow,
  SwapEvent,
  VehicleAnalysis,
  WheelStatus,
} from "@/lib/tyre-health/rules"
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

const BASELINE_ACK_TITLE =
  "Attended · baseline edge wear monitored (will alert only if gap widens)"

function Wheel({ vehicle, position }: { vehicle: VehicleAnalysis; position: number }) {
  const wheel = vehicle.wheels.find((entry) => entry.position === position)
  return (
    <div
      className={cn(
        "relative flex max-w-[4.5rem] min-w-0 flex-1 flex-col items-center rounded-md border-2 px-1 py-1.5 text-center",
        wheel ? WHEEL_TONE[wheel.status] : "border-dashed border-border text-muted-foreground"
      )}
      title={wheel ? `P${position} measured ${formatIsoDay(wheel.date)}` : `P${position}: no reading`}
    >
      {wheel?.baselineAcknowledged ? (
        <span
          title={BASELINE_ACK_TITLE}
          aria-label={BASELINE_ACK_TITLE}
          className="absolute top-0.5 right-0.5 flex size-3.5 items-center justify-center rounded-full border border-emerald-500/60 bg-background text-[8px] leading-none font-bold text-emerald-600 shadow-sm dark:text-emerald-400"
        >
          ✓
        </span>
      ) : null}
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
        Swipe for 30-day history →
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

const CELL = "px-1.5 py-1.5"

function wheelAvg(snapshot: SnapshotRow, position: number): number | null {
  const reading = snapshot.readings[position]
  return reading ? (reading.mmIn + reading.mmOut) / 2 : null
}

function sideAvg(snapshot: SnapshotRow, side: readonly number[]): number | null {
  const values = side
    .map((position) => wheelAvg(snapshot, position))
    .filter((value): value is number => value !== null)
  return values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length
}

function axleGap(snapshot: SnapshotRow, left: readonly number[], right: readonly number[]): number | null {
  const l = sideAvg(snapshot, left)
  const r = sideAvg(snapshot, right)
  return l !== null && r !== null ? Math.abs(l - r) : null
}

/** `-1.04` -> `-1.0`, `0.5` -> `+0.5`, never `-0.0`. */
function formatSignedMm(value: number): string {
  const rounded = Math.round(value * 10) / 10
  if (rounded === 0) return "0.0"
  return rounded > 0 ? `+${rounded.toFixed(1)}` : rounded.toFixed(1)
}

function netDropTone(value: number): string | null {
  const rounded = Math.round(value * 10) / 10
  if (rounded <= -3) return "font-semibold text-red-700 dark:text-red-400"
  if (rounded <= -2) return "text-amber-700 dark:text-amber-400"
  return null
}

function swapTooltip(swap: SwapEvent): string {
  const parts = [
    `Swapped ${formatShortDay(swap.movementDate)}`,
    `P${swap.position} ${swap.prevAvg.toFixed(1)} → ${swap.currAvg.toFixed(1)}`,
  ]
  if (swap.visualId) parts.push(swap.visualId)
  return parts.join(" · ")
}

type NetChange = { kind: "SWAPPED" } | { kind: "DELTA"; value: number } | { kind: "NONE" }

/**
 * One wheel's net average-tread change from its oldest to its latest reading
 * in the displayed window; `SWAPPED` when a swap landed inside that span.
 */
function wheelNetChange(
  snapshots: readonly SnapshotRow[],
  position: number,
  swaps: readonly SwapEvent[]
): NetChange {
  const dated = snapshots
    .map((snapshot) => ({ date: snapshot.date, avg: wheelAvg(snapshot, position) }))
    .filter((entry): entry is { date: string; avg: number } => entry.avg !== null)
  const first = dated[0]
  const last = dated.at(-1)
  if (!first || !last || first === last) return { kind: "NONE" }
  const swapped = swaps.some(
    (swap) => swap.position === position && swap.currDate > first.date && swap.currDate <= last.date
  )
  if (swapped) return { kind: "SWAPPED" }
  return { kind: "DELTA", value: last.avg - first.avg }
}

const MILESTONE_TONE: Record<Exclude<ActivityKind, "SWAP">, string> = {
  BASELINE_RESET:
    "border-emerald-500/40 bg-emerald-50/70 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300",
  WORKSHOP_EVENT:
    "border-indigo-500/40 bg-indigo-50/70 text-indigo-800 dark:bg-indigo-950/30 dark:text-indigo-300",
  SPARES: "border-slate-400/50 bg-slate-100/70 text-slate-700 dark:bg-slate-900/40 dark:text-slate-300",
}

function MilestoneRow({
  entry,
  columnCount,
  onOpenLog,
}: {
  entry: ActivityEntry
  columnCount: number
  onOpenLog?: () => void
}) {
  const tone = entry.kind === "SWAP" ? MILESTONE_TONE.SPARES : MILESTONE_TONE[entry.kind]
  return (
    <tr className={cn("border-t border-dashed", tone)}>
      <td colSpan={columnCount} className="p-0">
        {onOpenLog ? (
          <button
            type="button"
            onClick={onOpenLog}
            title={[entry.summary, ...entry.detail].join(" · ")}
            className="w-full truncate px-2 py-1 text-left text-[10px] font-medium hover:underline sm:text-[11px]"
          >
            {entry.milestone}
            <span aria-hidden className="ml-1 opacity-60">
              ›
            </span>
          </button>
        ) : (
          <p className="truncate px-2 py-1 text-[10px] font-medium sm:text-[11px]" title={entry.summary}>
            {entry.milestone}
          </p>
        )}
      </td>
    </tr>
  )
}

/** Baseline reset from the engine, used until the activity log has loaded. */
function fallbackResetEntry(axle: AxleState | undefined): ActivityEntry[] {
  if (!axle?.baselineResetDate) return []
  return [
    {
      key: `fallback-reset-${axle.key}`,
      kind: "BASELINE_RESET",
      date: axle.baselineResetDate,
      axleKey: axle.key,
      title: "Baseline Reset",
      summary: `${axle.label} baseline reset`,
      milestone: `Baseline Reset · ${formatShortDay(axle.baselineResetDate)} (pre-fix readings below)`,
      detail: [],
    },
  ]
}

/**
 * 30-day history for one axle: is the gap static or widening? Newest first,
 * with baseline resets, alignments / air checks and grouped spares slotted
 * between the readings they fall between.
 */
export function TyreTrendStrip({
  vehicle,
  axleKey,
  activityLog = null,
  onOpenLog,
}: {
  vehicle: VehicleAnalysis
  axleKey: TyreAxleKey
  /** Null while the vehicle context is loading (or failed). */
  activityLog?: readonly ActivityEntry[] | null
  onOpenLog?: () => void
}) {
  const definition = AXLE_LAYOUTS[vehicle.axleConfig].find((axle) => axle.key === axleKey)
  if (!definition) return null
  const positions = [...definition.left, ...definition.right]
  const snapshots = vehicle.recentSnapshots
  const rows = [...snapshots].reverse()
  const columnCount = positions.length + 2

  const swapAt = new Map<string, SwapEvent>()
  for (const swap of vehicle.swaps) {
    if (swap.axleKey === axleKey) swapAt.set(`${swap.currDate}|${swap.position}`, swap)
  }

  const milestones = placeMilestones(
    rows.map((snapshot) => snapshot.date),
    activityLog ?? fallbackResetEntry(vehicle.axles.find((axle) => axle.key === axleKey)),
    axleKey
  )

  const earlier = earlierMilestones(snapshots[0]?.date ?? null, activityLog ?? [], axleKey)

  const gaps = snapshots
    .map((snapshot) => axleGap(snapshot, definition.left, definition.right))
    .filter((gap): gap is number => gap !== null)
  const firstGap = gaps[0]
  const lastGap = gaps.at(-1)
  const gapNet = gaps.length >= 2 && firstGap !== undefined && lastGap !== undefined ? lastGap - firstGap : null

  return (
    <div className="flex max-w-full flex-col gap-1.5">
      <div className="max-h-[52vh] max-w-full overflow-auto rounded-xl border">
        <table className="w-full text-[11px] sm:text-xs">
          <thead className="sticky top-0 z-10 bg-muted/95 backdrop-blur-xs">
            <tr>
              <th className={cn(CELL, "text-left font-medium")}>Date</th>
              {positions.map((position) => (
                <th key={position} className={cn(CELL, "text-center font-medium")}>
                  P{position}
                </th>
              ))}
              <th className={cn(CELL, "text-right font-medium")}>L/R Δ</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columnCount} className="px-2 py-3 text-center text-muted-foreground">
                  No readings yet.
                </td>
              </tr>
            ) : (
              rows.map((snapshot, index) => {
                const gap = axleGap(snapshot, definition.left, definition.right)
                return (
                  <Fragment key={snapshot.date}>
                    {(milestones[index] ?? []).map((entry) => (
                      <MilestoneRow
                        key={entry.key}
                        entry={entry}
                        columnCount={columnCount}
                        onOpenLog={onOpenLog}
                      />
                    ))}
                    <tr className="border-t">
                      <td className={cn(CELL, "whitespace-nowrap")}>{formatShortDay(snapshot.date)}</td>
                      {positions.map((position) => {
                        const reading = snapshot.readings[position]
                        const swap = swapAt.get(`${snapshot.date}|${position}`)
                        return (
                          <td
                            key={position}
                            className={cn(
                              CELL,
                              "text-center font-mono whitespace-nowrap tabular-nums",
                              reading && scrubTone(reading.mmIn, reading.mmOut)
                            )}
                          >
                            {reading ? `${reading.mmIn}|${reading.mmOut}` : "—"}
                            {swap ? (
                              <span
                                title={swapTooltip(swap)}
                                aria-label={swapTooltip(swap)}
                                className="ml-0.5 inline-block cursor-help rounded-sm bg-blue-100 px-0.5 align-middle text-[9px] leading-tight text-blue-700 dark:bg-blue-950/60 dark:text-blue-300"
                              >
                                ⇄
                              </span>
                            ) : null}
                          </td>
                        )
                      })}
                      <td
                        className={cn(
                          CELL,
                          "text-right font-mono tabular-nums",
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
                  </Fragment>
                )
              })
            )}
          </tbody>
          {rows.length > 0 ? (
            <tfoot className="sticky bottom-0 z-10 bg-muted/95 backdrop-blur-xs">
              <tr className="border-t-2">
                <th
                  scope="row"
                  className={cn(CELL, "text-left font-medium whitespace-nowrap")}
                  title="Net average tread change, oldest → latest reading in this window"
                >
                  30d Δ
                </th>
                {positions.map((position) => {
                  const net = wheelNetChange(snapshots, position, vehicle.swaps)
                  return (
                    <td
                      key={position}
                      className={cn(
                        CELL,
                        "text-center font-mono whitespace-nowrap tabular-nums",
                        net.kind === "SWAPPED" && "font-sans text-blue-600/80 dark:text-blue-400/80",
                        net.kind === "DELTA" && netDropTone(net.value)
                      )}
                    >
                      {net.kind === "SWAPPED" ? "Swapped" : net.kind === "DELTA" ? formatSignedMm(net.value) : "—"}
                    </td>
                  )
                })}
                <td className={cn(CELL, "text-right font-mono tabular-nums")}>
                  {gapNet === null ? "—" : formatSignedMm(gapNet)}
                </td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
      {earlier.length > 0 ? <EarlierStrip entries={earlier} onOpenLog={onOpenLog} /> : null}
    </div>
  )
}

const EARLIER_SHOWN = 3

/**
 * Milestones older than the 30-day table (the context reaches back 90 days):
 * one compact, tappable line that opens Action & Log.
 */
function EarlierStrip({
  entries,
  onOpenLog,
}: {
  entries: readonly ActivityEntry[]
  onOpenLog?: () => void
}) {
  const shown = entries.slice(0, EARLIER_SHOWN)
  const more = entries.length - shown.length
  const items = shown.map((entry) => `${entry.title} ${formatShortDay(entry.date)}`).join(" · ")
  const title = entries.map((entry) => entry.milestone).join("\n")
  const content = (
    <>
      <span className="min-w-0 truncate">
        <span className="font-medium text-foreground">Earlier (31–90d):</span> {items}
        {more > 0 ? ` · +${more} more` : null}
      </span>
      {onOpenLog ? (
        <span className="shrink-0 font-medium text-foreground">View in Action &amp; Log ›</span>
      ) : null}
    </>
  )
  const className =
    "flex w-full items-center justify-between gap-2 rounded-lg border border-dashed px-2 py-1.5 text-left text-[10px] text-muted-foreground sm:text-[11px]"

  return onOpenLog ? (
    <button
      type="button"
      onClick={onOpenLog}
      title={title}
      className={cn(className, "transition-colors hover:bg-muted/60")}
    >
      {content}
    </button>
  ) : (
    <p title={title} className={className}>
      {content}
    </p>
  )
}
