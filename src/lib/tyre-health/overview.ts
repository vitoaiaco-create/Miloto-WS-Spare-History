import {
  TYRE_ACTIVE_INTERVENTION_STATUSES,
  axleLabelOf,
  type TyreAnomalyType,
  type TyreAssetType,
  type TyreAxleKey,
  type TyreInterventionStatus,
  type TyreRoute,
  type TyreSeverity,
} from "./constants"
import { daysBetweenIso, sortIssues, type SwapEvent, type VehicleAnalysis } from "./rules"

// Pure, client-safe shaping of the engine output into the workspace's
// overview (KPI strip, triage queue, swap log, data checks, report rows).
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
  latestDate: string
  interventionId: number | null
  interventionStatus: TyreInterventionStatus | null
  daysOpen: number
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
  pullNow: number
  monitor: number
  inWorkshopOrBay: number
  resolvedThisMonth: number
}

export type TyreHealthOverview = {
  generatedAt: string
  syncedThrough: { mmFile: string | null; movements: string | null }
  kpis: TyreKpis
  queue: TyreQueueRow[]
  swapLog: SwapEvent[]
  dataChecks: TyreDataCheckRow[]
  vehicles: VehicleAnalysis[]
  activeInterventions: TyreInterventionRow[]
  recentlyResolved: TyreInterventionRow[]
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

export function buildTyreHealthOverview(input: BuildOverviewInput): TyreHealthOverview {
  const today = isoDay(input.now)
  const activeByAxle = new Map<string, TyreInterventionRow>()
  for (const row of input.interventions) {
    if (TYRE_ACTIVE_INTERVENTION_STATUSES.includes(row.status)) {
      activeByAxle.set(`${row.fleetId}|${row.axleKey}`, row)
    }
  }

  const queue: TyreQueueRow[] = []
  const swapLog: SwapEvent[] = []
  const dataChecks: TyreDataCheckRow[] = []

  for (const vehicle of input.vehicles) {
    for (const finding of vehicle.findings) {
      const active = activeByAxle.get(`${finding.fleetId}|${finding.axleKey}`) ?? null
      const openedOn = active ? active.createdAt.slice(0, 10) : finding.latestDate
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
        latestDate: finding.latestDate,
        interventionId: active?.id ?? null,
        interventionStatus: active?.status ?? null,
        daysOpen: Math.max(0, daysBetweenIso(openedOn, today)),
      })
    }
    for (const swap of vehicle.swaps) {
      if (swap.balancedAfter) swapLog.push(swap)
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
  swapLog.sort((a, b) => b.currDate.localeCompare(a.currDate))
  dataChecks.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))

  const monthPrefix = today.slice(0, 7)
  const activeInterventions = input.interventions.filter((row) =>
    TYRE_ACTIVE_INTERVENTION_STATUSES.includes(row.status)
  )
  const resolved = input.interventions.filter((row) => row.status === "RESOLVED")

  return {
    generatedAt: input.now.toISOString(),
    syncedThrough: input.syncedThrough,
    kpis: {
      pullNow: queue.filter((row) => row.severity === "RED").length,
      monitor: queue.filter((row) => row.severity === "AMBER").length,
      inWorkshopOrBay: activeInterventions.filter(
        (row) => row.status === "IN_WORKSHOP" || row.status === "IN_TYRE_BAY"
      ).length,
      resolvedThisMonth: resolved.filter(
        (row) => row.resolvedAt !== null && row.resolvedAt.slice(0, 7) === monthPrefix
      ).length,
    },
    queue,
    swapLog,
    dataChecks,
    vehicles: input.vehicles,
    activeInterventions,
    recentlyResolved: resolved
      .filter((row) => row.resolvedAt !== null)
      .sort((a, b) => (b.resolvedAt ?? "").localeCompare(a.resolvedAt ?? "")),
  }
}

export function axleTitle(fleetId: string, axleKey: TyreAxleKey): string {
  return `${fleetId} · ${axleLabelOf(axleKey)}`
}
