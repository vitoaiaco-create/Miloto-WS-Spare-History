import "server-only"

import { and, desc, eq, gte, inArray, max, ne, or, sql } from "drizzle-orm"
import type { BatchItem } from "drizzle-orm/batch"

import { db } from "@/db"
import {
  assetsTable,
  manualAlignmentEventsTable,
  mechanicalSparesTable,
  tyreDataAnomaliesTable,
  tyreMmInspectionsTable,
  tyreMovementsTable,
  tyreTreadInterventionsTable,
  tyreUploadLogsTable,
  workshopEvents,
} from "@/db/schema"
import { addWorkshopDays, toWorkshopDay, workshopDayStart } from "@/lib/workshop-events"

import {
  CONTEXT_WORKSHOP_EVENT_LABELS,
  VEHICLE_CONTEXT_DAYS,
  assetMatchesFleet,
  dedupeWorkshopEvents,
  groupSpares,
  workshopResultOf,
  type ContextWorkshopEvent,
  type TyreVehicleContext,
} from "./context"

import { isoOfUtcDate } from "./parsers"
import {
  analyzeFleet,
  analyzeVehicle,
  planInterventionSync,
  type TyreMovementInput,
  type TyreReadingInput,
  type VehicleAnalysis,
} from "./rules"
import {
  buildTyreHealthOverview,
  type TyreAnomalyRow,
  type TyreHealthOverview,
  type TyreInterventionRow,
} from "./overview"

// Server-only data access for the Tyre Tread Health module: loads the stored
// history, runs the deterministic rules engine and keeps the
// `tyre_tread_interventions` queue in step with it.

/** A single `db.batch` needs a non-empty tuple. */
export async function runBatch(statements: BatchItem<"pg">[]): Promise<void> {
  const [first, ...rest] = statements
  if (!first) return
  await db.batch([first, ...rest])
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size))
  return chunks
}

async function loadReadings(fleetId?: string): Promise<TyreReadingInput[]> {
  const rows = await db
    .select({
      fleetId: tyreMmInspectionsTable.fleetId,
      assetType: tyreMmInspectionsTable.assetType,
      vehicleType: tyreMmInspectionsTable.vehicleType,
      inspectionDate: tyreMmInspectionsTable.inspectionDate,
      position: tyreMmInspectionsTable.position,
      mmIn: tyreMmInspectionsTable.mmIn,
      mmOut: tyreMmInspectionsTable.mmOut,
    })
    .from(tyreMmInspectionsTable)
    .where(fleetId ? eq(tyreMmInspectionsTable.fleetId, fleetId) : undefined)
  return rows
}

async function loadMovements(fleetId?: string): Promise<TyreMovementInput[]> {
  const rows = await db
    .select({
      movementAt: tyreMovementsTable.movementAt,
      movementType: tyreMovementsTable.movementType,
      visualId: tyreMovementsTable.visualId,
      fromFleet: tyreMovementsTable.fromFleet,
      fromPosition: tyreMovementsTable.fromPosition,
      toFleet: tyreMovementsTable.toFleet,
      toPosition: tyreMovementsTable.toPosition,
    })
    .from(tyreMovementsTable)
    .where(
      fleetId
        ? or(eq(tyreMovementsTable.fromFleet, fleetId), eq(tyreMovementsTable.toFleet, fleetId))
        : or(
            sql`${tyreMovementsTable.fromPosition} is not null`,
            sql`${tyreMovementsTable.toPosition} is not null`
          )
    )
  return rows.map(({ movementAt, ...rest }) => ({
    ...rest,
    movementDate: isoOfUtcDate(movementAt),
  }))
}

type InterventionDbRow = typeof tyreTreadInterventionsTable.$inferSelect

function toInterventionRow(row: InterventionDbRow): TyreInterventionRow {
  return {
    id: row.id,
    fleetId: row.fleetId,
    assetType: row.assetType,
    axleKey: row.axleKey,
    routeTo: row.routeTo,
    severity: row.severity,
    status: row.status,
    issueSummary: row.issueSummary,
    dispatchedAt: row.dispatchedAt?.toISOString() ?? null,
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    resolutionNote: row.resolutionNote,
    baselineResetDate: row.baselineResetDate,
    createdAt: row.createdAt.toISOString(),
  }
}

async function loadInterventions(fleetId?: string): Promise<InterventionDbRow[]> {
  return db
    .select()
    .from(tyreTreadInterventionsTable)
    .where(fleetId ? eq(tyreTreadInterventionsTable.fleetId, fleetId) : undefined)
}

export async function analyzeAllVehicles(): Promise<{
  vehicles: VehicleAnalysis[]
  interventions: InterventionDbRow[]
}> {
  const [readings, movements, interventions] = await Promise.all([
    loadReadings(),
    loadMovements(),
    loadInterventions(),
  ])
  return { vehicles: analyzeFleet(readings, movements, interventions), interventions }
}

export async function analyzeOneVehicle(fleetId: string): Promise<VehicleAnalysis | null> {
  const [readings, movements, interventions] = await Promise.all([
    loadReadings(fleetId),
    loadMovements(fleetId),
    loadInterventions(fleetId),
  ])
  if (readings.length === 0) return null
  return analyzeVehicle(fleetId, readings, movements, interventions)
}

/**
 * Brings the intervention queue in line with the engine: new findings open a
 * row, active rows get the latest severity / summary, and undispatched OPEN
 * rows whose axle is back within limits are auto-resolved. Bounce typos are
 * persisted to `tyre_data_anomalies` for the Data Check tab.
 */
export async function syncTyreInterventions(): Promise<VehicleAnalysis[]> {
  const { vehicles, interventions } = await analyzeAllVehicles()
  const findings = vehicles.flatMap((vehicle) => vehicle.findings)
  const plan = planInterventionSync(findings, interventions)
  const now = new Date()
  const statements: BatchItem<"pg">[] = []

  for (const finding of plan.create) {
    statements.push(
      db.insert(tyreTreadInterventionsTable).values({
        fleetId: finding.fleetId,
        assetType: finding.assetType,
        axleKey: finding.axleKey,
        routeTo: finding.routeTo,
        severity: finding.severity,
        status: "OPEN",
        issueSummary: finding.summary,
      })
    )
  }
  const statusById = new Map(interventions.map((row) => [row.id, row.status]))
  for (const { id, finding } of plan.refresh) {
    const isOpen = statusById.get(id) === "OPEN"
    statements.push(
      db
        .update(tyreTreadInterventionsTable)
        .set({
          severity: finding.severity,
          issueSummary: finding.summary,
          ...(isOpen ? { routeTo: finding.routeTo } : {}),
          updatedAt: now,
        })
        .where(eq(tyreTreadInterventionsTable.id, id))
    )
  }
  if (plan.autoResolve.length > 0) {
    statements.push(
      db
        .update(tyreTreadInterventionsTable)
        .set({
          status: "RESOLVED",
          resolvedAt: now,
          resolutionNote: "Auto-cleared: latest reading back within limits",
          updatedAt: now,
        })
        .where(inArray(tyreTreadInterventionsTable.id, plan.autoResolve))
    )
  }

  const bounces = vehicles.flatMap((vehicle) =>
    vehicle.dataChecks.filter((check) => check.kind === "BOUNCE_TYPO")
  )
  for (const group of chunk(bounces, 500)) {
    statements.push(
      db
        .insert(tyreDataAnomaliesTable)
        .values(
          group.map((check) => ({
            fleetId: check.fleetId,
            assetType: check.assetType,
            sourceFile: "Rules engine",
            rowNumber: 0,
            anomalyType: "BOUNCE_TYPO" as const,
            rawValue: `P${check.position} ${check.date}: ${check.rawValue}`,
            details: check.message,
          }))
        )
        .onConflictDoNothing()
    )
  }

  for (const group of chunk(statements, 50)) await runBatch(group)
  return vehicles
}

export async function latestSyncDates(): Promise<{
  mmFile: string | null
  movements: string | null
}> {
  const rows = await db
    .select({
      fileType: tyreUploadLogsTable.fileType,
      maxDate: max(tyreUploadLogsTable.maxRecordDate),
    })
    .from(tyreUploadLogsTable)
    .groupBy(tyreUploadLogsTable.fileType)
  return {
    mmFile: rows.find((row) => row.fileType === "MM_FILE")?.maxDate ?? null,
    movements: rows.find((row) => row.fileType === "MOVEMENTS")?.maxDate ?? null,
  }
}

export async function getTyreHealthOverview(): Promise<TyreHealthOverview> {
  const now = new Date()
  const resolvedSince = new Date(now.getTime() - 62 * 86_400_000)
  const [{ vehicles, interventions }, anomalies, syncedThrough] = await Promise.all([
    analyzeAllVehicles(),
    db
      .select()
      .from(tyreDataAnomaliesTable)
      .where(eq(tyreDataAnomaliesTable.resolved, false))
      .orderBy(desc(tyreDataAnomaliesTable.createdAt))
      .limit(500),
    latestSyncDates(),
  ])

  const relevant = interventions.filter(
    (row) => row.status !== "RESOLVED" || (row.resolvedAt !== null && row.resolvedAt >= resolvedSince)
  )
  const anomalyRows: TyreAnomalyRow[] = anomalies.map((row) => ({
    id: row.id,
    fleetId: row.fleetId,
    assetType: row.assetType,
    sourceFile: row.sourceFile,
    rowNumber: row.rowNumber,
    anomalyType: row.anomalyType,
    rawValue: row.rawValue,
    details: row.details,
    createdAt: row.createdAt.toISOString(),
  }))

  return buildTyreHealthOverview({
    now,
    vehicles,
    interventions: relevant.map(toInterventionRow),
    anomalies: anomalyRows,
    syncedThrough,
  })
}

export async function findActiveIntervention(
  fleetId: string,
  axleKey: InterventionDbRow["axleKey"]
): Promise<InterventionDbRow | null> {
  const [row] = await db
    .select()
    .from(tyreTreadInterventionsTable)
    .where(
      and(
        eq(tyreTreadInterventionsTable.fleetId, fleetId),
        eq(tyreTreadInterventionsTable.axleKey, axleKey),
        ne(tyreTreadInterventionsTable.status, "RESOLVED")
      )
    )
    .limit(1)
  return row ?? null
}

/** Latest stored inspection date for a fleet (the baseline-reset anchor). */
export async function latestInspectionDate(fleetId: string): Promise<string | null> {
  const [row] = await db
    .select({ latest: max(tyreMmInspectionsTable.inspectionDate) })
    .from(tyreMmInspectionsTable)
    .where(eq(tyreMmInspectionsTable.fleetId, fleetId))
  return row?.latest ?? null
}

const MANUAL_EVENT_LABEL = {
  WHEEL_ALIGNMENT: "Wheel Alignment",
  AIR_SYSTEM_OK: "Air System Check",
  AIR_SYSTEM_FAIL: "Air System Check",
} as const
type ContextManualEventType = keyof typeof MANUAL_EVENT_LABEL
const CONTEXT_MANUAL_EVENT_TYPES = Object.keys(MANUAL_EVENT_LABEL) as ContextManualEventType[]

function isContextManualEventType(value: string): value is ContextManualEventType {
  return value in MANUAL_EVENT_LABEL
}

/**
 * The last `VEHICLE_CONTEXT_DAYS` of cross-module history for one tyre fleet
 * id: its tyre interventions, wheel alignments / air system checks, and
 * Axle / Suspension / Air System spares. Loaded on demand when a vehicle card
 * opens, never with the overview.
 */
export async function loadTyreVehicleContext(fleetId: string): Promise<TyreVehicleContext> {
  const since = addWorkshopDays(toWorkshopDay(), -VEHICLE_CONTEXT_DAYS)
  const sinceInstant = workshopDayStart(since)
  if (!sinceInstant) throw new Error("Could not resolve the history window")

  const [interventionRows, assets] = await Promise.all([
    loadInterventions(fleetId),
    // The fleet list is small; matching in code reuses the ingestion
    // canonicalizer (`MT124(TRAILER124)` -> `MT124`).
    db.select({ id: assetsTable.id, assetName: assetsTable.assetName }).from(assetsTable),
  ])
  const assetIds = assets
    .filter((asset) => assetMatchesFleet(asset.assetName, fleetId))
    .map((asset) => asset.id)

  const interventions = interventionRows
    .filter(
      (row) =>
        row.status !== "RESOLVED" ||
        (row.resolvedAt !== null && row.resolvedAt >= sinceInstant) ||
        (row.baselineResetDate !== null && row.baselineResetDate >= since)
    )
    .map((row) => ({
      id: row.id,
      axleKey: row.axleKey,
      routeTo: row.routeTo,
      status: row.status,
      issueSummary: row.issueSummary,
      createdAt: row.createdAt.toISOString(),
      dispatchedAt: row.dispatchedAt?.toISOString() ?? null,
      resolvedAt: row.resolvedAt?.toISOString() ?? null,
      resolutionNote: row.resolutionNote,
      baselineResetDate: row.baselineResetDate,
    }))

  if (assetIds.length === 0) {
    return { fleetId, since, interventions, workshopEvents: [], spares: [] }
  }

  const [technicianEvents, manualEvents, spareRows] = await Promise.all([
    db
      .select({
        id: workshopEvents.id,
        eventCategory: workshopEvents.eventCategory,
        eventOutcome: workshopEvents.eventOutcome,
        eventDate: workshopEvents.eventDate,
      })
      .from(workshopEvents)
      .where(
        and(
          inArray(workshopEvents.assetId, assetIds),
          inArray(workshopEvents.eventCategory, [...CONTEXT_WORKSHOP_EVENT_LABELS]),
          gte(workshopEvents.eventDate, sinceInstant)
        )
      ),
    db
      .select({
        id: manualAlignmentEventsTable.id,
        date: manualAlignmentEventsTable.date,
        eventType: manualAlignmentEventsTable.eventType,
        notes: manualAlignmentEventsTable.notes,
      })
      .from(manualAlignmentEventsTable)
      .where(
        and(
          inArray(manualAlignmentEventsTable.assetId, assetIds),
          inArray(manualAlignmentEventsTable.eventType, CONTEXT_MANUAL_EVENT_TYPES),
          gte(manualAlignmentEventsTable.date, since)
        )
      ),
    db
      .select({
        outwardDate: mechanicalSparesTable.outwardDate,
        jobCardNo: mechanicalSparesTable.jobCardNo,
        materialName: mechanicalSparesTable.materialName,
        quantity: mechanicalSparesTable.quantity,
        subEquipment: mechanicalSparesTable.subEquipment,
        category: mechanicalSparesTable.category,
        subCategory: mechanicalSparesTable.subCategory,
        tier2: mechanicalSparesTable.tier2,
      })
      .from(mechanicalSparesTable)
      .where(
        and(
          inArray(mechanicalSparesTable.assetId, assetIds),
          gte(mechanicalSparesTable.outwardDate, since)
        )
      ),
  ])

  const events: ContextWorkshopEvent[] = []
  for (const event of technicianEvents) {
    const label = CONTEXT_WORKSHOP_EVENT_LABELS.find((entry) => entry === event.eventCategory)
    if (!label) continue
    events.push({
      id: `workshop-${event.id}`,
      date: toWorkshopDay(event.eventDate),
      label,
      result: workshopResultOf(event.eventOutcome),
      outcome: event.eventOutcome,
      notes: null,
    })
  }
  for (const event of manualEvents) {
    if (!isContextManualEventType(event.eventType)) continue
    events.push({
      id: `manual-${event.id}`,
      date: event.date,
      label: MANUAL_EVENT_LABEL[event.eventType],
      result:
        event.eventType === "AIR_SYSTEM_OK" ? "OK" : event.eventType === "AIR_SYSTEM_FAIL" ? "Failed" : null,
      outcome: null,
      notes: event.notes?.trim() || null,
    })
  }

  return {
    fleetId,
    since,
    interventions,
    workshopEvents: dedupeWorkshopEvents(events),
    spares: groupSpares(
      spareRows.map((row) => ({ ...row, quantity: Number(row.quantity) || 0 }))
    ),
  }
}
