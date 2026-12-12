import {
  TYRE_ACTIVE_INTERVENTION_STATUSES,
  TYRE_AXLE_KEYS,
  TYRE_ROUTES,
  axleLabelOf,
  interventionStatusLabelOf,
  routeLabelOf,
  type TyreAnomalyType,
  type TyreAssetType,
  type TyreAxleKey,
  type TyreInterventionStatus,
  type TyreRoute,
  type TyreSeverity,
} from "./constants"
import { daysBetweenIso, sortIssues, type SwapEvent, type VehicleAnalysis } from "./rules"

// Pure, client-safe shaping of the engine output into the workspace's
// overview (KPI strip, triage queue, swap mismatches, data checks, report
// rows). Mechanical findings (Workshop) and Tyre Bay swap mismatches are kept
// apart: balanced routine swaps are tracked in the tyre system, not here.
// Dates are passed as ISO strings / epoch ms so the result is serializable
// across the Server -> Client boundary.

export type TyreInterventionRow = {
  id: number
  fleetId: string
  assetType: TyreAssetType
  axleKey: TyreAxleKey
  routeTo: TyreRoute
  severity: TyreSeverity
  status: TyreInterventionStatus
  issueSummary: string
  dispatchedAt: string | null
  resolvedAt: string | null
  resolutionNote: string | null
  baselineResetDate: string | null
  /** Audit stamps: display names, null when unknown or automatic. */
  dispatchedBy: string | null
  resolvedBy: string | null
  createdAt: string
}

export type TyreAnomalyRow = {
  id: number
  fleetId: string
  assetType: string
  sourceFile: string
  rowNumber: number
  anomalyType: TyreAnomalyType
  rawValue: string
  details: string
  createdAt: string
}

export type TyreQueueRow = {
  key: string
  fleetId: string
  assetType: TyreAssetType
  vehicleType: string
  axleKey: TyreAxleKey
  axleLabel: string
  severity: TyreSeverity
  issueSummary: string
  /** Individual issue lines, worst first (rendered as bullets). */
  issues: string[]
  routeTo: TyreRoute
  swapMismatch: boolean
  /**
   * The logged swaps on this axle's latest inspection that tripped the
   * mismatch (empty unless `swapMismatch`).
   */
  triggeringSwaps: SwapEvent[]
  latestDate: string
  interventionId: number | null
  interventionStatus: TyreInterventionStatus | null
  daysOpen: number
  /**
   * The latest manual Mark Done (baseline reset) on this axle within the
   * last `RETURNED_AFTER_FIX_DAYS` days: the fault came back after a fix.
   */
  returnedAfterFix: TyreReturnedAfterFix | null
}

export type TyreReturnedAfterFix = {
  /** `YYYY-MM-DD` baseline-reset date. */
  resetDate: string
  note: string | null
  by: string | null
}

export type TyreDataCheckRow = {
  key: string
  fleetId: string
  kind: TyreAnomalyType | "UNLOGGED_INCREASE"
  date: string | null
  rawValue: string
  details: string
  /** Set for persisted anomalies (can be dismissed). */
  anomalyId: number | null
}

export type TyreKpis = {
  /** Mechanical Red axles (Pull Now tab). */
  pullNow: number
  /** Mechanical Amber axles (Monitor tab). */
  monitor: number
  /** Red + Amber axles left imbalanced by a tyre swap (Tyre Bay). */
  swapMismatches: number
  inWorkshopOrBay: number
  resolvedThisMonth: number
}

export type TyreHealthOverview = {
  generatedAt: string
  syncedThrough: { mmFile: string | null; movements: string | null }
  kpis: TyreKpis
  /** Every open Red / Amber axle (mechanical and swap mismatch). */
  queue: TyreQueueRow[]
  /** Mechanical Red axles, worst first. */
  pullNow: TyreQueueRow[]
  /** Mechanical Amber axles, worst first. */
  monitor: TyreQueueRow[]
  /** Axles imbalanced by a tyre swap (Red first, then days open). */
  swapMismatches: TyreQueueRow[]
  dataChecks: TyreDataCheckRow[]
  vehicles: VehicleAnalysis[]
  /** In Workshop / In Tyre Bay interventions, newest `dispatchedAt` first. */
  dispatchedInterventions: TyreInterventionRow[]
  /** Resolved interventions in the loaded window, newest `resolvedAt` first. */
  resolvedInterventions: TyreInterventionRow[]
}

export type TyreDiaryStatus = "DISPATCHED" | "COMPLETED"
export type TyreDiaryDestination = "ALL" | TyreRoute
/** Completed view: manual Mark Done (baseline reset) vs engine auto-clears. */
export type TyreDiaryType = "MANUAL" | "AUTO" | "ALL"
/** Completed view: the KPI month, or the whole loaded window. */
export type TyreDiaryPeriod = "MONTH" | "LAST_90_DAYS"

export type TyreDiaryFilters = {
  /** Default `ALL`. */
  type?: TyreDiaryType
  /** Default `MONTH` (matches the Resolved KPI). */
  period?: TyreDiaryPeriod
}

/** Resolved interventions loaded with the overview (and the Last 90 Days filter). */
export const RESOLVED_WINDOW_DAYS = 90
/** A manual fix this recent makes a re-flagged axle "Returned after fix". */
export const RETURNED_AFTER_FIX_DAYS = 30

const DAY_MS = 86_400_000

export function isManualReset(row: TyreInterventionRow): boolean {
  return row.status === "RESOLVED" && row.baselineResetDate !== null
}

export type BuildOverviewInput = {
  now: Date
  vehicles: VehicleAnalysis[]
  interventions: TyreInterventionRow[]
  anomalies: TyreAnomalyRow[]
  syncedThrough: { mmFile: string | null; movements: string | null }
}

function isoDay(value: Date): string {
  return value.toISOString().slice(0, 10)
}

const SEVERITY_ORDER: Record<TyreSeverity, number> = { RED: 0, AMBER: 1 }

export function isDispatched(row: TyreInterventionRow): boolean {
  return row.status === "IN_WORKSHOP" || row.status === "IN_TYRE_BAY"
}

/**
 * Action Diary rows: what is currently dispatched, or what was resolved in
 * the chosen period (default: the `generatedAt` month, matching the Resolved
 * KPI; or the last `RESOLVED_WINDOW_DAYS` days), optionally narrowed to one
 * destination and, for Completed, to manual resets or auto-clears. Newest
 * first, as the overview stores them.
 */
export function diaryRows(
  overview: Pick<TyreHealthOverview, "generatedAt" | "dispatchedInterventions" | "resolvedInterventions">,
  status: TyreDiaryStatus,
  destination: TyreDiaryDestination = "ALL",
  filters: TyreDiaryFilters = {}
): TyreInterventionRow[] {
  const byDestination = (row: TyreInterventionRow) =>
    destination === "ALL" || row.routeTo === destination
  if (status === "DISPATCHED") return overview.dispatchedInterventions.filter(byDestination)

  const { type = "ALL", period = "MONTH" } = filters
  const monthPrefix = overview.generatedAt.slice(0, 7)
  const since = new Date(
    new Date(overview.generatedAt).getTime() - RESOLVED_WINDOW_DAYS * DAY_MS
  ).toISOString()
  return overview.resolvedInterventions.filter((row) => {
    if (row.resolvedAt === null) return false
    const inPeriod =
      period === "MONTH" ? row.resolvedAt.slice(0, 7) === monthPrefix : row.resolvedAt >= since
    const manual = row.baselineResetDate !== null
    const typeOk = type === "ALL" || (type === "MANUAL" ? manual : !manual)
    return inPeriod && typeOk && byDestination(row)
  })
}

export function isMechanicalPull(row: TyreQueueRow): boolean {
  return row.severity === "RED" && !row.swapMismatch
}

export function isMechanicalMonitor(row: TyreQueueRow): boolean {
  return row.severity === "AMBER" && !row.swapMismatch
}

export function buildTyreHealthOverview(input: BuildOverviewInput): TyreHealthOverview {
  const today = isoDay(input.now)
  const activeByAxle = new Map<string, TyreInterventionRow>()
  // Latest manual fix per axle within the returned-after-fix window.
  const fixSince = new Date(input.now.getTime() - RETURNED_AFTER_FIX_DAYS * DAY_MS).toISOString()
  const recentFixByAxle = new Map<string, TyreInterventionRow>()
  for (const row of input.interventions) {
    const key = `${row.fleetId}|${row.axleKey}`
    if (TYRE_ACTIVE_INTERVENTION_STATUSES.includes(row.status)) {
      activeByAxle.set(key, row)
    } else if (isManualReset(row) && row.resolvedAt !== null && row.resolvedAt >= fixSince) {
      const current = recentFixByAxle.get(key)
      if (!current || (current.resolvedAt ?? "") < row.resolvedAt) recentFixByAxle.set(key, row)
    }
  }

  const queue: TyreQueueRow[] = []
  const dataChecks: TyreDataCheckRow[] = []

  for (const vehicle of input.vehicles) {
    for (const finding of vehicle.findings) {
      const active = activeByAxle.get(`${finding.fleetId}|${finding.axleKey}`) ?? null
      const openedOn = active ? active.createdAt.slice(0, 10) : finding.latestDate
      const fix = recentFixByAxle.get(`${finding.fleetId}|${finding.axleKey}`) ?? null
      queue.push({
        key: `${finding.fleetId}|${finding.axleKey}`,
        fleetId: finding.fleetId,
        assetType: finding.assetType,
        vehicleType: finding.vehicleType,
        axleKey: finding.axleKey,
        axleLabel: finding.axleLabel,
        severity: finding.severity,
        issueSummary: finding.summary,
        issues: sortIssues(finding.issues).map((issue) => issue.message),
        routeTo: active && active.status !== "OPEN" ? active.routeTo : finding.routeTo,
        swapMismatch: finding.swapMismatch,
        triggeringSwaps: finding.swapMismatch
          ? vehicle.swaps.filter((swap) => swap.axleKey === finding.axleKey && swap.isLatest)
          : [],
        latestDate: finding.latestDate,
        interventionId: active?.id ?? null,
        interventionStatus: active?.status ?? null,
        daysOpen: Math.max(0, daysBetweenIso(openedOn, today)),
        returnedAfterFix:
          fix && fix.baselineResetDate !== null
            ? { resetDate: fix.baselineResetDate, note: fix.resolutionNote, by: fix.resolvedBy }
            : null,
      })
    }
    for (const check of vehicle.dataChecks) {
      // Bounce typos are persisted as anomalies (listed below with a
      // Dismiss button); only the live unlogged increases come from here.
      if (check.kind !== "UNLOGGED_INCREASE") continue
      dataChecks.push({
        key: `live|${check.fleetId}|${check.position}|${check.date}`,
        fleetId: check.fleetId,
        kind: "UNLOGGED_INCREASE",
        date: check.date,
        rawValue: `P${check.position} ${check.rawValue}`,
        details: check.message,
        anomalyId: null,
      })
    }
  }

  for (const anomaly of input.anomalies) {
    dataChecks.push({
      key: `anomaly|${anomaly.id}`,
      fleetId: anomaly.fleetId,
      kind: anomaly.anomalyType,
      date: anomaly.createdAt.slice(0, 10),
      rawValue: anomaly.rawValue,
      details: anomaly.details,
      anomalyId: anomaly.id,
    })
  }

  queue.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      b.daysOpen - a.daysOpen ||
      a.fleetId.localeCompare(b.fleetId, "en", { numeric: true })
  )
  const pullNow = queue.filter(isMechanicalPull)
  const monitor = queue.filter(isMechanicalMonitor)
  const swapMismatches = queue.filter((row) => row.swapMismatch)
  dataChecks.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))

  const monthPrefix = today.slice(0, 7)
  const dispatchedInterventions = input.interventions
    .filter(isDispatched)
    .sort((a, b) => (b.dispatchedAt ?? b.createdAt).localeCompare(a.dispatchedAt ?? a.createdAt))
  const resolvedInterventions = input.interventions
    .filter((row) => row.status === "RESOLVED" && row.resolvedAt !== null)
    .sort((a, b) => (b.resolvedAt ?? "").localeCompare(a.resolvedAt ?? ""))

  return {
    generatedAt: input.now.toISOString(),
    syncedThrough: input.syncedThrough,
    kpis: {
      pullNow: pullNow.length,
      monitor: monitor.length,
      swapMismatches: swapMismatches.length,
      inWorkshopOrBay: dispatchedInterventions.length,
      resolvedThisMonth: resolvedInterventions.filter(
        (row) => row.resolvedAt !== null && row.resolvedAt.slice(0, 7) === monthPrefix
      ).length,
    },
    queue,
    pullNow,
    monitor,
    swapMismatches,
    dataChecks,
    vehicles: input.vehicles,
    dispatchedInterventions,
    resolvedInterventions,
  }
}

export function axleTitle(fleetId: string, axleKey: TyreAxleKey): string {
  return `${fleetId} · ${axleLabelOf(axleKey)}`
}

// ---------------------------------------------------------------------------
// Vehicle grouping: the triage tables and the weekly PDF show one row per
// truck / trailer, with every flagged axle folded into it. The axle-level
// arrays above stay the source of truth (drawer, KPIs, tests).
// ---------------------------------------------------------------------------

export type TyreVehicleQueueGroup = {
  fleetId: string
  assetType: TyreAssetType
  vehicleType: string
  /** `RED` if any axle is Red, else `AMBER`. */
  severity: TyreSeverity
  /** Ordered by axle layout (Steer -> Drive 1 -> Drive 2 / Axle 1 -> 2 -> 3). */
  axles: TyreQueueRow[]
  /** Distinct routes, Workshop before Tyre Bay. */
  routes: TyreRoute[]
  /** True if any axle is a swap mismatch. */
  swapMismatch: boolean
  /** Max `daysOpen` across axles. */
  daysOpen: number
  /** Latest returned-after-fix across axles, if any. */
  returnedAfterFix: TyreReturnedAfterFix | null
  /** First OPEN axle (or first axle if all dispatched), used as initialAxle when clicked. */
  primaryAxleKey: TyreAxleKey
}

function isUndispatched(row: TyreQueueRow): boolean {
  return row.interventionStatus === null || row.interventionStatus === "OPEN"
}

/**
 * Groups queue rows by `fleetId`. Groups keep the input order of each
 * vehicle's highest-priority axle (the queue is already sorted by severity,
 * days open, then natural fleet id); axles inside a group follow the layout.
 */
export function groupQueueByVehicle(rows: readonly TyreQueueRow[]): TyreVehicleQueueGroup[] {
  const byFleet = new Map<string, TyreQueueRow[]>()
  for (const row of rows) {
    const axles = byFleet.get(row.fleetId)
    if (axles) axles.push(row)
    else byFleet.set(row.fleetId, [row])
  }

  return [...byFleet.values()].map((unordered) => {
    const axles = [...unordered].sort(
      (a, b) => TYRE_AXLE_KEYS.indexOf(a.axleKey) - TYRE_AXLE_KEYS.indexOf(b.axleKey)
    )
    const [first] = axles
    let returnedAfterFix: TyreReturnedAfterFix | null = null
    for (const axle of axles) {
      const fix = axle.returnedAfterFix
      if (fix && (returnedAfterFix === null || fix.resetDate > returnedAfterFix.resetDate)) {
        returnedAfterFix = fix
      }
    }
    return {
      fleetId: first.fleetId,
      assetType: first.assetType,
      vehicleType: first.vehicleType,
      severity: axles.some((axle) => axle.severity === "RED") ? "RED" : "AMBER",
      axles,
      routes: TYRE_ROUTES.filter((route) => axles.some((axle) => axle.routeTo === route)),
      swapMismatch: axles.some((axle) => axle.swapMismatch),
      daysOpen: Math.max(...axles.map((axle) => axle.daysOpen)),
      returnedAfterFix,
      primaryAxleKey: (axles.find(isUndispatched) ?? first).axleKey,
    }
  })
}

/**
 * One label when every axle shares a status (`Open`, `In Workshop`), else a
 * compact count summary in first-seen order: `1 Open · 1 In Workshop`.
 */
export function groupInterventionStatusLabel(axles: readonly TyreQueueRow[]): string {
  const counts = new Map<string, number>()
  for (const axle of axles) {
    const label = interventionStatusLabelOf(axle.interventionStatus)
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  if (counts.size === 1) return [...counts.keys()][0]
  return [...counts].map(([label, count]) => `${count} ${label}`).join(" · ")
}

/** `Workshop`, `Tyre Bay` (+ swap suffix), or `Workshop & Tyre Bay` when mixed. */
export function groupRouteLabel(group: Pick<TyreVehicleQueueGroup, "routes" | "swapMismatch">): string {
  if (group.routes.length === 1) return routeLabelOf(group.routes[0], group.swapMismatch)
  return "Workshop & Tyre Bay"
}

/** `Drive 1, Drive 2` */
export function groupAxleLabels(group: Pick<TyreVehicleQueueGroup, "axles">): string {
  return group.axles.map((axle) => axle.axleLabel).join(", ")
}
