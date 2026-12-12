import {
  AXLE_LAYOUTS,
  TYRE_ACTIVE_INTERVENTION_STATUSES,
  assetTypeOfFleet,
  axlePositions,
  mmPositionOfMovement,
  type AxleDefinition,
  type TyreAssetType,
  type TyreAxleConfig,
  type TyreAxleKey,
  type TyreInterventionStatus,
  type TyreRoute,
  type TyreSeverity,
} from "./constants"
import { formatShortDay } from "./messages"

// Deterministic, axle- and pairing-isolated rules engine for tyre tread
// health. Pure functions only: no I/O, no clock (the caller passes `asOf`),
// no AI. Every axle and every dual twin pair is evaluated on its own, and
// readings are always sorted by `inspectionDate ASC` (Excel row order is
// never trusted).
//
// Tread "average" for a tyre = (IN + OUT) / 2. Drops, increases and swaps
// are measured on that average; shoulder scrub is |IN - OUT|.

// ---------------------------------------------------------------------------
// Thresholds (mm)
// ---------------------------------------------------------------------------

export const THRESHOLDS = {
  lrRed: 2.0,
  lrAmber: 1.0,
  steerRed: 2.0,
  steerAmber: 1.0,
  /** Edge wear (|IN - OUT|) on drives/trailers: any single wheel at this gap is RED (Pull Now). */
  scrubRed: 2.0,
  /** Wording only: a wheel at this gap is reported as "Severe" edge wear (still RED). */
  scrubSevere: 3.0,
  /** Twin mismatch (|avgA - avgB|): any pair at this gap is RED (Pull Now). No Amber band. */
  twinRed: 2.0,
  dropRed: 3.0,
  dropAmber: 2.0,
  swapDelta: 2.0,
  balancedLr: 1.0,
  balancedTwin: 2.0,
  bounceSpike: 2.0,
  bounceReturn: 1.0,
  cumulativeWindowDays: 30,
  swapWindowBeforeDays: 1,
  swapWindowAfterDays: 2,
} as const

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export type TyreReadingInput = {
  fleetId: string
  assetType: TyreAssetType
  vehicleType: string
  inspectionDate: string
  position: number
  mmIn: number
  mmOut: number
}

export type TyreMovementInput = {
  /** `YYYY-MM-DD` of the movement. */
  movementDate: string
  movementType: string
  visualId: string
  fromFleet: string | null
  fromPosition: number | null
  toFleet: string | null
  toPosition: number | null
}

export type TyreInterventionInput = {
  id: number
  fleetId: string
  axleKey: TyreAxleKey
  status: TyreInterventionStatus
  baselineResetDate: string | null
}

// ---------------------------------------------------------------------------
// Outputs
// ---------------------------------------------------------------------------

export type AxleRuleCode =
  | "LR_GAP"
  | "STEER_LR"
  | "STEER_SCRUB"
  | "SCRUB"
  | "SCRUB_MULTI"
  | "TWIN_MISMATCH"
  | "DROP_SINGLE"
  | "DROP_CUMULATIVE"

export type AxleIssue = {
  code: AxleRuleCode
  severity: TyreSeverity
  positions: number[]
  /** The measured value that tripped the rule (mm). */
  value: number
  message: string
}

export type SwapEvent = {
  fleetId: string
  axleKey: TyreAxleKey
  axleLabel: string
  position: number
  prevDate: string
  currDate: string
  prevAvg: number
  currAvg: number
  delta: number
  direction: "UP" | "DOWN"
  movementDate: string
  movementType: string
  visualId: string
  /** Axle balanced at `currDate` (L-R < 1.0 mm and every twin < 2.0 mm). */
  balancedAfter: boolean
  /** The swap happened on the axle's most recent inspection transition. */
  isLatest: boolean
}

export type DataCheckKind = "BOUNCE_TYPO" | "UNLOGGED_INCREASE"

export type DataCheck = {
  fleetId: string
  assetType: TyreAssetType
  kind: DataCheckKind
  position: number
  date: string
  /** Compact value trail, e.g. `15 -> 10 -> 15`. */
  rawValue: string
  message: string
}

export type WheelStatus = "GREEN" | "AMBER" | "RED" | "SWAP"
export type AxleStatus = "GREEN" | "AMBER" | "RED"

export type WheelReading = {
  position: number
  mmIn: number
  mmOut: number
  date: string
  status: WheelStatus
  /**
   * Green only because its edge gap is within the gap recorded on the axle's
   * baseline-reset date (uneven wear already attended to). Set when the gap
   * would otherwise trip the axle's edge-wear rule; absent otherwise.
   */
  baselineAcknowledged?: boolean
}

export type AxleState = {
  key: TyreAxleKey
  label: string
  left: number[]
  right: number[]
  latestDate: string | null
  leftAvg: number | null
  rightAvg: number | null
  lrGap: number | null
  status: AxleStatus
  issues: AxleIssue[]
  baselineResetDate: string | null
}

export type AxleFinding = {
  fleetId: string
  assetType: TyreAssetType
  axleConfig: TyreAxleConfig
  vehicleType: string
  axleKey: TyreAxleKey
  axleLabel: string
  severity: TyreSeverity
  routeTo: TyreRoute
  swapMismatch: boolean
  latestDate: string
  issues: AxleIssue[]
  summary: string
}

export type SnapshotRow = {
  date: string
  readings: Record<number, { mmIn: number; mmOut: number }>
}

export type VehicleAnalysis = {
  fleetId: string
  assetType: TyreAssetType
  axleConfig: TyreAxleConfig
  vehicleType: string
  latestDate: string | null
  wheels: WheelReading[]
  axles: AxleState[]
  findings: AxleFinding[]
  swaps: SwapEvent[]
  dataChecks: DataCheck[]
  /**
   * Inspection dates (ASC) within the last 30 days of `latestDate`, every
   * position recorded on that date. Falls back to the last 5 dates when the
   * 30-day window holds fewer than 5.
   */
  recentSnapshots: SnapshotRow[]
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** Rounds to 0.01 mm so float noise never flips a threshold (1.9999 -> 2). */
export function mm(value: number): number {
  return Math.round(value * 100) / 100
}

function fmt(value: number): string {
  return mm(value).toFixed(1)
}

/** Raw reading as typed: `11` stays `11`, `10.5` stays `10.5`. */
function raw(value: number): string {
  return String(mm(value))
}

/** `P3`, `P3 & P5`, `P7, P8 & P9`. */
export function positionList(positions: readonly number[]): string {
  const labels = positions.map((position) => `P${position}`)
  if (labels.length <= 1) return labels.join("")
  return `${labels.slice(0, -1).join(", ")} & ${labels.at(-1)}`
}

export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number)
  const date = new Date(Date.UTC(y, m - 1, d + days))
  return date.toISOString().slice(0, 10)
}

export function daysBetweenIso(from: string, to: string): number {
  const [y1, m1, d1] = from.split("-").map(Number)
  const [y2, m2, d2] = to.split("-").map(Number)
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000)
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

type SeriesPoint = { date: string; mmIn: number; mmOut: number; avg: number }

function avgOf(point: { mmIn: number; mmOut: number }): number {
  return (point.mmIn + point.mmOut) / 2
}

function severityRank(severity: TyreSeverity | "GREEN"): number {
  return severity === "RED" ? 2 : severity === "AMBER" ? 1 : 0
}

export function detectAxleConfig(
  assetType: TyreAssetType,
  positions: Iterable<number>
): TyreAxleConfig {
  if (assetType === "TRUCK") return "TRUCK_10"
  for (const position of positions) if (position >= 17) return "TRAILER_12"
  return "TRAILER_6"
}

// ---------------------------------------------------------------------------
// Snapshot (static) rules
// ---------------------------------------------------------------------------

type Snapshot = Map<number, SeriesPoint>

type SnapshotMetrics = {
  leftAvg: number | null
  rightAvg: number | null
  lrGap: number | null
  twinGaps: { pair: readonly [number, number]; gap: number }[]
}

function snapshotMetrics(axle: AxleDefinition, snap: Snapshot): SnapshotMetrics {
  const sideAvg = (positions: readonly number[]) =>
    mean(
      positions
        .map((position) => snap.get(position))
        .filter((point): point is SeriesPoint => point !== undefined)
        .map((point) => point.avg)
    )
  const leftAvg = sideAvg(axle.left)
  const rightAvg = sideAvg(axle.right)
  const lrGap = leftAvg !== null && rightAvg !== null ? mm(Math.abs(leftAvg - rightAvg)) : null
  const twinGaps: SnapshotMetrics["twinGaps"] = []
  for (const pair of axle.pairs) {
    const a = snap.get(pair[0])
    const b = snap.get(pair[1])
    if (a && b) twinGaps.push({ pair, gap: mm(Math.abs(a.avg - b.avg)) })
  }
  return { leftAvg, rightAvg, lrGap, twinGaps }
}

export function isBalanced(metrics: SnapshotMetrics): boolean {
  if (metrics.lrGap !== null && metrics.lrGap >= THRESHOLDS.balancedLr) return false
  return metrics.twinGaps.every((twin) => twin.gap < THRESHOLDS.balancedTwin)
}

/** Edge gap (|IN - OUT|) a wheel is allowed after a baseline reset, by position. */
export type EdgeBaseline = ReadonlyMap<number, number>

/** Edge-wear threshold for the axle: the gap at which a single wheel alerts. */
function edgeAlertThreshold(axle: AxleDefinition): number {
  return axle.isSteer ? THRESHOLDS.steerAmber : THRESHOLDS.scrubRed
}

/**
 * Baseline-anchored edge wear: a post-reset gap no wider than the one
 * recorded on the reset date (in either direction, so a flipped `15|13` ->
 * `13|15` is the same 2.0 mm) has already been attended to.
 */
function edgeWithinBaseline(edgeBaseline: EdgeBaseline, position: number, scrub: number): boolean {
  const allowed = edgeBaseline.get(position)
  return allowed !== undefined && allowed > 0 && scrub <= allowed
}

function evaluateStatic(
  axle: AxleDefinition,
  snap: Snapshot,
  metrics: SnapshotMetrics,
  lrAmberAllowed: boolean,
  edgeBaseline: EdgeBaseline = new Map()
): AxleIssue[] {
  const issues: AxleIssue[] = []
  const positions = axlePositions(axle)
  const lrText = (gap: number) =>
    `L/R imbalance: ${fmt(gap)} mm (L ${fmt(metrics.leftAvg ?? 0)} vs R ${fmt(metrics.rightAvg ?? 0)})`

  if (axle.isSteer) {
    for (const position of positions) {
      const point = snap.get(position)
      if (!point) continue
      const scrub = mm(Math.abs(point.mmIn - point.mmOut))
      if (edgeWithinBaseline(edgeBaseline, position, scrub)) continue
      if (scrub >= THRESHOLDS.steerRed) {
        issues.push({
          code: "STEER_SCRUB",
          severity: "RED",
          positions: [position],
          value: scrub,
          message: `Steer edge wear on P${position} (${raw(point.mmIn)} / ${raw(point.mmOut)} mm)`,
        })
      } else if (scrub >= THRESHOLDS.steerAmber) {
        issues.push({
          code: "STEER_SCRUB",
          severity: "AMBER",
          positions: [position],
          value: scrub,
          message: `Steer edge wear on P${position} (${raw(point.mmIn)} / ${raw(point.mmOut)} mm)`,
        })
      }
    }
    if (metrics.lrGap !== null && metrics.lrGap >= THRESHOLDS.steerRed) {
      issues.push({
        code: "STEER_LR",
        severity: "RED",
        positions,
        value: metrics.lrGap,
        message: lrText(metrics.lrGap),
      })
    } else if (metrics.lrGap !== null && metrics.lrGap >= THRESHOLDS.steerAmber) {
      issues.push({
        code: "STEER_LR",
        severity: "AMBER",
        positions,
        value: metrics.lrGap,
        message: lrText(metrics.lrGap),
      })
    }
    return issues
  }

  if (metrics.lrGap !== null && metrics.lrGap >= THRESHOLDS.lrRed) {
    issues.push({
      code: "LR_GAP",
      severity: "RED",
      positions,
      value: metrics.lrGap,
      message: lrText(metrics.lrGap),
    })
  } else if (
    metrics.lrGap !== null &&
    metrics.lrGap >= THRESHOLDS.lrAmber &&
    lrAmberAllowed
  ) {
    issues.push({
      code: "LR_GAP",
      severity: "AMBER",
      positions,
      value: metrics.lrGap,
      message: lrText(metrics.lrGap),
    })
  }

  // Shoulder scrub: any tyre at >= 2.0 mm -> RED (Pull Now). Tyres at 3.0+
  // are reported individually as "Severe"; 2+ tyres at 2.0-2.9 are grouped.
  const scrubbed: { position: number; scrub: number }[] = []
  for (const position of positions) {
    const point = snap.get(position)
    if (!point) continue
    const scrub = mm(Math.abs(point.mmIn - point.mmOut))
    if (edgeWithinBaseline(edgeBaseline, position, scrub)) continue
    if (scrub >= THRESHOLDS.scrubRed) scrubbed.push({ position, scrub })
  }
  for (const { position, scrub } of scrubbed) {
    if (scrub >= THRESHOLDS.scrubSevere) {
      issues.push({
        code: "SCRUB",
        severity: "RED",
        positions: [position],
        value: scrub,
        message: `Severe edge wear on P${position} (${fmt(scrub)} mm)`,
      })
    }
  }
  const moderate = scrubbed.filter((entry) => entry.scrub < THRESHOLDS.scrubSevere)
  if (scrubbed.length >= 2 && moderate.length > 0) {
    issues.push({
      code: "SCRUB_MULTI",
      severity: "RED",
      positions: scrubbed.map((entry) => entry.position),
      value: Math.max(...scrubbed.map((entry) => entry.scrub)),
      message: (() => {
        const list = positionList(scrubbed.map((entry) => entry.position))
        const sameDepth = scrubbed.every((entry) => entry.scrub === scrubbed[0].scrub)
        return sameDepth
          ? `Uneven edge wear on ${list} (${fmt(scrubbed[0].scrub)} mm each)`
          : `Uneven edge wear on ${list} (≥ 2.0 mm)`
      })(),
    })
  } else if (scrubbed.length === 1 && moderate.length === 1) {
    const { position, scrub } = moderate[0]
    issues.push({
      code: "SCRUB",
      severity: "RED",
      positions: [position],
      value: scrub,
      message: `Uneven edge wear on P${position} (${fmt(scrub)} mm)`,
    })
  }

  for (const twin of metrics.twinGaps) {
    const [a, b] = twin.pair
    if (twin.gap >= THRESHOLDS.twinRed) {
      issues.push({
        code: "TWIN_MISMATCH",
        severity: "RED",
        positions: [a, b],
        value: twin.gap,
        message: `Twin mismatch P${a}/P${b}: ${fmt(twin.gap)} mm (${fmt(snap.get(a)?.avg ?? 0)} vs ${fmt(snap.get(b)?.avg ?? 0)})`,
      })
    }
  }

  return issues
}

// ---------------------------------------------------------------------------
// Vehicle analysis
// ---------------------------------------------------------------------------

type Transition = {
  prev: SeriesPoint
  curr: SeriesPoint
  delta: number
  swap: TyreMovementInput | null
}

function movementsAtPosition(
  movements: readonly TyreMovementInput[],
  fleetId: string,
  assetType: TyreAssetType
): Map<number, TyreMovementInput[]> {
  const byPosition = new Map<number, TyreMovementInput[]>()
  const add = (position: number, movement: TyreMovementInput) => {
    const mmPos = mmPositionOfMovement(assetType, position)
    const list = byPosition.get(mmPos) ?? []
    list.push(movement)
    byPosition.set(mmPos, list)
  }
  for (const movement of movements) {
    if (movement.fromFleet === fleetId && movement.fromPosition !== null) {
      add(movement.fromPosition, movement)
    }
    if (
      movement.toFleet === fleetId &&
      movement.toPosition !== null &&
      !(movement.fromFleet === fleetId && movement.fromPosition === movement.toPosition)
    ) {
      add(movement.toPosition, movement)
    }
  }
  return byPosition
}

/** A logged movement on this wheel within [prevDate - 1 day, currDate + 2 days]. */
export function findSwap(
  candidates: readonly TyreMovementInput[] | undefined,
  prevDate: string,
  currDate: string
): TyreMovementInput | null {
  if (!candidates) return null
  const from = addDaysIso(prevDate, -THRESHOLDS.swapWindowBeforeDays)
  const to = addDaysIso(currDate, THRESHOLDS.swapWindowAfterDays)
  let best: TyreMovementInput | null = null
  for (const movement of candidates) {
    if (movement.movementDate < from || movement.movementDate > to) continue
    if (!best || movement.movementDate > best.movementDate) best = movement
  }
  return best
}

function transitionsOf(
  series: readonly SeriesPoint[],
  candidates: readonly TyreMovementInput[] | undefined
): Transition[] {
  const transitions: Transition[] = []
  for (let i = 1; i < series.length; i++) {
    const prev = series[i - 1]
    const curr = series[i]
    transitions.push({
      prev,
      curr,
      delta: mm(curr.avg - prev.avg),
      swap: findSwap(candidates, prev.date, curr.date),
    })
  }
  return transitions
}

/**
 * Single-visit bounce spikes (`15 -> 10 -> 15`, no swap either side) are
 * typos: returned separately and removed from the series.
 */
export function splitBounces(
  series: readonly SeriesPoint[],
  candidates: readonly TyreMovementInput[] | undefined
): { clean: SeriesPoint[]; bounces: { prev: SeriesPoint; spike: SeriesPoint; next: SeriesPoint }[] } {
  const bounces: { prev: SeriesPoint; spike: SeriesPoint; next: SeriesPoint }[] = []
  const bounceDates = new Set<string>()
  for (let i = 1; i < series.length - 1; i++) {
    const prev = series[i - 1]
    if (bounceDates.has(prev.date)) continue
    const spike = series[i]
    const next = series[i + 1]
    const d1 = mm(spike.avg - prev.avg)
    const d2 = mm(next.avg - spike.avg)
    if (
      Math.abs(d1) >= THRESHOLDS.bounceSpike &&
      Math.abs(d2) >= THRESHOLDS.bounceSpike &&
      Math.sign(d1) !== Math.sign(d2) &&
      mm(Math.abs(next.avg - prev.avg)) <= THRESHOLDS.bounceReturn &&
      !findSwap(candidates, prev.date, spike.date) &&
      !findSwap(candidates, spike.date, next.date)
    ) {
      bounces.push({ prev, spike, next })
      bounceDates.add(spike.date)
    }
  }
  return { clean: series.filter((point) => !bounceDates.has(point.date)), bounces }
}

function latestBaseline(
  interventions: readonly TyreInterventionInput[],
  fleetId: string,
  axleKey: TyreAxleKey
): string | null {
  let latest: string | null = null
  for (const intervention of interventions) {
    if (
      intervention.fleetId === fleetId &&
      intervention.axleKey === axleKey &&
      intervention.status === "RESOLVED" &&
      intervention.baselineResetDate &&
      (latest === null || intervention.baselineResetDate > latest)
    ) {
      latest = intervention.baselineResetDate
    }
  }
  return latest
}

/**
 * Each wheel's edge gap on the baseline-reset date. A wheel with a logged
 * movement after the reset carries a new tyre, which starts fresh at 0.
 */
export function edgeBaselineAt(
  positions: readonly number[],
  baselineResetDate: string | null,
  seriesAt: (position: number) => readonly { date: string; mmIn: number; mmOut: number }[],
  movementsAt: (position: number) => readonly TyreMovementInput[] | undefined
): Map<number, number> {
  const baseline = new Map<number, number>()
  if (baselineResetDate === null) return baseline
  for (const position of positions) {
    const point = seriesAt(position).find((entry) => entry.date === baselineResetDate)
    if (!point) continue
    const swappedSince = (movementsAt(position) ?? []).some(
      (movement) => movement.movementDate > baselineResetDate
    )
    baseline.set(position, swappedSince ? 0 : mm(Math.abs(point.mmIn - point.mmOut)))
  }
  return baseline
}

function dropIssue(
  position: number,
  value: number,
  cumulative: boolean,
  fromDate: string,
  toDate: string
): AxleIssue | null {
  if (value < THRESHOLDS.dropAmber) return null
  const severity: TyreSeverity = value >= THRESHOLDS.dropRed ? "RED" : "AMBER"
  return {
    code: cumulative ? "DROP_CUMULATIVE" : "DROP_SINGLE",
    severity,
    positions: [position],
    value,
    message: cumulative
      ? `Rapid wear on P${position}: -${fmt(value)} mm since ${formatShortDay(fromDate)} (no swap)`
      : `Sudden drop on P${position}: -${fmt(value)} mm on ${formatShortDay(toDate)} (no swap)`,
  }
}

/** Worst first: RED before AMBER, then the larger measurement. */
export function sortIssues(issues: readonly AxleIssue[]): AxleIssue[] {
  return [...issues].sort(
    (a, b) => severityRank(b.severity) - severityRank(a.severity) || b.value - a.value
  )
}

function summarize(issues: readonly AxleIssue[]): string {
  const sorted = sortIssues(issues)
  const head = sorted.slice(0, 2).map((issue) => issue.message)
  const more = sorted.length > 2 ? ` (+${sorted.length - 2} more)` : ""
  return `${head.join(" · ")}${more}`
}

export function analyzeVehicle(
  fleetId: string,
  readings: readonly TyreReadingInput[],
  movements: readonly TyreMovementInput[],
  interventions: readonly TyreInterventionInput[]
): VehicleAnalysis {
  const sorted = [...readings].sort(
    (a, b) =>
      a.inspectionDate.localeCompare(b.inspectionDate) || a.position - b.position
  )
  const assetType: TyreAssetType =
    sorted[0]?.assetType ?? assetTypeOfFleet(fleetId) ?? "TRUCK"
  const vehicleType =
    [...sorted].reverse().find((reading) => reading.vehicleType !== "")?.vehicleType ?? ""
  const axleConfig = detectAxleConfig(
    assetType,
    sorted.map((reading) => reading.position)
  )
  const candidatesByPosition = movementsAtPosition(movements, fleetId, assetType)

  // Raw per-position series (ASC; one point per date).
  const rawSeries = new Map<number, SeriesPoint[]>()
  for (const reading of sorted) {
    const list = rawSeries.get(reading.position) ?? []
    const point: SeriesPoint = {
      date: reading.inspectionDate,
      mmIn: reading.mmIn,
      mmOut: reading.mmOut,
      avg: avgOf(reading),
    }
    if (list.length > 0 && list[list.length - 1].date === point.date) {
      list[list.length - 1] = point
    } else {
      list.push(point)
    }
    rawSeries.set(reading.position, list)
  }

  const axles: AxleState[] = []
  const findings: AxleFinding[] = []
  const swaps: SwapEvent[] = []
  const dataChecks: DataCheck[] = []
  const wheelStatus = new Map<number, WheelStatus>()
  /** Wheels kept Green by baseline-anchored edge wear, with the date it applies to. */
  const acknowledgedOn = new Map<number, string>()

  for (const axle of AXLE_LAYOUTS[axleConfig]) {
    const positions = axlePositions(axle)
    const baselineResetDate = latestBaseline(interventions, fleetId, axle.key)
    const edgeBaseline = edgeBaselineAt(
      positions,
      baselineResetDate,
      (position) => rawSeries.get(position) ?? [],
      (position) => candidatesByPosition.get(position)
    )

    // Baseline reset: after a RESOLVED intervention only readings taken
    // AFTER the reset date (i.e. after the fix) are evaluated.
    const cleanSeries = new Map<number, SeriesPoint[]>()
    for (const position of positions) {
      const series = (rawSeries.get(position) ?? []).filter(
        (point) => baselineResetDate === null || point.date > baselineResetDate
      )
      const candidates = candidatesByPosition.get(position)
      const { clean, bounces } = splitBounces(series, candidates)
      for (const bounce of bounces) {
        dataChecks.push({
          fleetId,
          assetType,
          kind: "BOUNCE_TYPO",
          position,
          date: bounce.spike.date,
          rawValue: `${fmt(bounce.prev.avg)} -> ${fmt(bounce.spike.avg)} -> ${fmt(bounce.next.avg)}`,
          message: `P${position} reading on ${bounce.spike.date} bounced ${fmt(bounce.prev.avg)} → ${fmt(bounce.spike.avg)} → ${fmt(bounce.next.avg)} mm with no swap — likely a typo, ignored for alerts`,
        })
      }
      cleanSeries.set(position, clean)
    }

    const axleDates = [
      ...new Set(
        positions.flatMap((position) => (cleanSeries.get(position) ?? []).map((p) => p.date))
      ),
    ].sort()
    const latestDate = axleDates.at(-1) ?? null
    const previousDate = axleDates.at(-2) ?? null

    const snapshotAt = (date: string | null): Snapshot => {
      const snap: Snapshot = new Map()
      if (date === null) return snap
      for (const position of positions) {
        const point = (cleanSeries.get(position) ?? []).find((p) => p.date === date)
        if (point) snap.set(position, point)
      }
      return snap
    }

    const latestSnap = snapshotAt(latestDate)
    const metrics = snapshotMetrics(axle, latestSnap)

    // 6-tyre trailers: an Amber L-R gap must persist on 2+ consecutive
    // readings (filters one-trip whole-mm rounding).
    let lrAmberAllowed = true
    if (axleConfig === "TRAILER_6") {
      const prevGap = snapshotMetrics(axle, snapshotAt(previousDate)).lrGap
      lrAmberAllowed = prevGap !== null && prevGap >= THRESHOLDS.lrAmber
    }

    const issues: AxleIssue[] =
      latestDate === null
        ? []
        : evaluateStatic(axle, latestSnap, metrics, lrAmberAllowed, edgeBaseline)

    let swapMismatch = false
    const latestSwapPositions: number[] = []

    for (const position of positions) {
      const series = cleanSeries.get(position) ?? []
      const transitions = transitionsOf(series, candidatesByPosition.get(position))

      let windowResetDate: string | null = null
      for (const transition of transitions) {
        const { prev, curr, delta, swap } = transition
        if (swap && Math.abs(delta) >= THRESHOLDS.swapDelta) {
          const balancedAfter = isBalanced(snapshotMetrics(axle, snapshotAt(curr.date)))
          const isLatest = curr.date === latestDate
          swaps.push({
            fleetId,
            axleKey: axle.key,
            axleLabel: axle.label,
            position,
            prevDate: prev.date,
            currDate: curr.date,
            prevAvg: mm(prev.avg),
            currAvg: mm(curr.avg),
            delta,
            direction: delta > 0 ? "UP" : "DOWN",
            movementDate: swap.movementDate,
            movementType: swap.movementType,
            visualId: swap.visualId,
            balancedAfter,
            isLatest,
          })
          if (isLatest) latestSwapPositions.push(position)
          windowResetDate = curr.date
        } else if (!swap && delta >= THRESHOLDS.swapDelta) {
          dataChecks.push({
            fleetId,
            assetType,
            kind: "UNLOGGED_INCREASE",
            position,
            date: curr.date,
            rawValue: `${fmt(prev.avg)} -> ${fmt(curr.avg)}`,
            message: `P${position} tread rose ${fmt(prev.avg)} → ${fmt(curr.avg)} mm on ${curr.date} with no logged movement — log the swap or check the reading`,
          })
          windowResetDate = curr.date
        } else if (swap) {
          windowResetDate = curr.date
        }
      }

      // Unexplained drops, measured only on the latest reading of this wheel.
      const last = transitions.at(-1)
      if (!last || last.curr.date !== latestDate) continue
      const single = last.swap ? 0 : mm(last.prev.avg - last.curr.avg)

      const windowStart = [addDaysIso(last.curr.date, -THRESHOLDS.cumulativeWindowDays), windowResetDate ?? ""]
        .sort()
        .at(-1) as string
      const start = series.find((point) => point.date >= windowStart)
      const cumulative =
        start && start.date !== last.curr.date ? mm(start.avg - last.curr.avg) : 0

      const singleIssue = dropIssue(position, single, false, last.prev.date, last.curr.date)
      const cumulativeIssue =
        start && cumulative > single
          ? dropIssue(position, cumulative, true, start.date, last.curr.date)
          : null
      const chosen =
        cumulativeIssue &&
        (!singleIssue || severityRank(cumulativeIssue.severity) > severityRank(singleIssue.severity))
          ? cumulativeIssue
          : singleIssue
      if (chosen) issues.push(chosen)
    }

    const status: AxleStatus = issues.some((issue) => issue.severity === "RED")
      ? "RED"
      : issues.length > 0
        ? "AMBER"
        : "GREEN"

    if (status !== "GREEN" && latestSwapPositions.length > 0) swapMismatch = true

    for (const position of positions) {
      const touched = issues.filter((issue) => issue.positions.includes(position))
      const wheel: WheelStatus = touched.some((issue) => issue.severity === "RED")
        ? "RED"
        : touched.length > 0
          ? "AMBER"
          : latestSwapPositions.includes(position)
            ? "SWAP"
            : "GREEN"
      wheelStatus.set(position, wheel)

      const point = latestSnap.get(position)
      if (wheel === "GREEN" && point && latestDate !== null) {
        const scrub = mm(Math.abs(point.mmIn - point.mmOut))
        if (scrub >= edgeAlertThreshold(axle) && edgeWithinBaseline(edgeBaseline, position, scrub)) {
          acknowledgedOn.set(position, latestDate)
        }
      }
    }

    axles.push({
      key: axle.key,
      label: axle.label,
      left: [...axle.left],
      right: [...axle.right],
      latestDate,
      leftAvg: metrics.leftAvg === null ? null : mm(metrics.leftAvg),
      rightAvg: metrics.rightAvg === null ? null : mm(metrics.rightAvg),
      lrGap: metrics.lrGap,
      status,
      issues,
      baselineResetDate,
    })

    if (status !== "GREEN" && latestDate !== null) {
      findings.push({
        fleetId,
        assetType,
        axleConfig,
        vehicleType,
        axleKey: axle.key,
        axleLabel: axle.label,
        severity: status,
        routeTo: swapMismatch ? "TYRE_BAY" : "WORKSHOP",
        swapMismatch,
        latestDate,
        issues,
        summary: summarize(issues),
      })
    }
  }

  // Latest reading per wheel (raw, so the diagram always shows real data).
  const wheels: WheelReading[] = []
  for (const [position, series] of [...rawSeries.entries()].sort((a, b) => a[0] - b[0])) {
    const latest = series.at(-1)
    if (!latest) continue
    wheels.push({
      position,
      mmIn: latest.mmIn,
      mmOut: latest.mmOut,
      date: latest.date,
      status: wheelStatus.get(position) ?? "GREEN",
      // Only when the tile shows the reading that was acknowledged.
      ...(acknowledgedOn.get(position) === latest.date ? { baselineAcknowledged: true } : {}),
    })
  }

  const allDates = [...new Set(sorted.map((reading) => reading.inspectionDate))].sort()
  const recentSnapshots: SnapshotRow[] = historyWindowDates(allDates).map((date) => {
    const row: SnapshotRow = { date, readings: {} }
    for (const reading of sorted) {
      if (reading.inspectionDate === date) {
        row.readings[reading.position] = { mmIn: reading.mmIn, mmOut: reading.mmOut }
      }
    }
    return row
  })

  return {
    fleetId,
    assetType,
    axleConfig,
    vehicleType,
    latestDate: allDates.at(-1) ?? null,
    wheels,
    axles,
    findings,
    swaps,
    dataChecks,
    recentSnapshots,
  }
}

/** Days of history shown in the vehicle drawer's history table. */
export const HISTORY_WINDOW_DAYS = 30
/** Minimum dates shown when the 30-day window is sparse. */
export const HISTORY_MIN_DATES = 5

/**
 * Every date within `HISTORY_WINDOW_DAYS` of the latest one; falls back to the
 * last `HISTORY_MIN_DATES` dates when the window holds fewer than that.
 * `dates` must be sorted ascending and unique.
 */
export function historyWindowDates(dates: readonly string[]): string[] {
  const latest = dates.at(-1)
  if (latest === undefined) return []
  const from = addDaysIso(latest, -HISTORY_WINDOW_DAYS)
  const windowed = dates.filter((date) => date >= from)
  return windowed.length >= HISTORY_MIN_DATES ? windowed : dates.slice(-HISTORY_MIN_DATES)
}

/** Runs the engine for every fleet that has readings. */
export function analyzeFleet(
  readings: readonly TyreReadingInput[],
  movements: readonly TyreMovementInput[],
  interventions: readonly TyreInterventionInput[]
): VehicleAnalysis[] {
  const byFleet = new Map<string, TyreReadingInput[]>()
  for (const reading of readings) {
    const list = byFleet.get(reading.fleetId) ?? []
    list.push(reading)
    byFleet.set(reading.fleetId, list)
  }
  return [...byFleet.entries()].map(([fleetId, list]) =>
    analyzeVehicle(fleetId, list, movements, interventions)
  )
}

// ---------------------------------------------------------------------------
// Intervention sync (after every upload)
// ---------------------------------------------------------------------------

export type ActiveInterventionInput = {
  id: number
  fleetId: string
  axleKey: TyreAxleKey
  status: TyreInterventionStatus
}

export type InterventionSyncPlan = {
  create: AxleFinding[]
  /** OPEN / dispatched rows refreshed with the latest severity & summary. */
  refresh: { id: number; finding: AxleFinding }[]
  /** Undispatched OPEN rows whose axle is back within limits. */
  autoResolve: number[]
}

export function planInterventionSync(
  findings: readonly AxleFinding[],
  active: readonly ActiveInterventionInput[]
): InterventionSyncPlan {
  const activeByAxle = new Map<string, ActiveInterventionInput>()
  for (const row of active) {
    if (TYRE_ACTIVE_INTERVENTION_STATUSES.includes(row.status)) {
      activeByAxle.set(`${row.fleetId}|${row.axleKey}`, row)
    }
  }
  const create: AxleFinding[] = []
  const refresh: InterventionSyncPlan["refresh"] = []
  const seen = new Set<string>()
  for (const finding of findings) {
    const key = `${finding.fleetId}|${finding.axleKey}`
    seen.add(key)
    const existing = activeByAxle.get(key)
    if (existing) refresh.push({ id: existing.id, finding })
    else create.push(finding)
  }
  const autoResolve: number[] = []
  for (const [key, row] of activeByAxle) {
    if (!seen.has(key) && row.status === "OPEN") autoResolve.push(row.id)
  }
  return { create, refresh, autoResolve }
}
