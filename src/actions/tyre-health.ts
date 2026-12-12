"use server"

import { currentUser } from "@clerk/nextjs/server"
import { eq, sql } from "drizzle-orm"
import type { BatchItem } from "drizzle-orm/batch"
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/db"
import {
  tyreDataAnomaliesTable,
  tyreMmInspectionsTable,
  tyreMovementsTable,
  tyreTreadInterventionsTable,
  tyreUploadLogsTable,
} from "@/db/schema"
import { requireTyreHealthAccess } from "@/lib/tyre-health/auth"
import {
  MM_MAX,
  MM_MIN,
  TYRE_ANOMALY_TYPES,
  TYRE_ASSET_TYPES,
  TYRE_AXLE_CONFIGS,
  TYRE_AXLE_KEYS,
  TYRE_ROUTES,
  TYRE_UPLOAD_CHUNK_SIZE,
  type TyreAxleKey,
  type TyreInterventionStatus,
  type TyreRoute,
} from "@/lib/tyre-health/constants"
import {
  analyzeOneVehicle,
  chunk,
  findActiveIntervention,
  latestInspectionDate,
  loadTyreVehicleContext,
  runBatch,
  syncTyreInterventions,
} from "@/lib/tyre-health/db"
import type { TyreVehicleContext } from "@/lib/tyre-health/context"

// Every action resolves to a plain `{ success, ... }` object. Raw Error
// instances must never cross the Server -> Client boundary.
export type TyreActionResult<T> =
  | { success: true; data: T }
  | { success: false; error: string }

const TYRE_PATH = "/tyre-tread-health"

function toErrorMessage(error: unknown): string {
  if (error instanceof z.ZodError) return error.issues[0]?.message ?? "Invalid input"
  return error instanceof Error ? error.message : "Unknown error"
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Invalid date" })
const fleetIdSchema = z.string().trim().min(1).max(40).transform((value) => value.toUpperCase())
const fileNameSchema = z.string().trim().min(1).max(255)

const readingSchema = z.object({
  fleetId: fleetIdSchema,
  assetType: z.enum(TYRE_ASSET_TYPES),
  vehicleType: z.string().max(120),
  axleConfig: z.enum(TYRE_AXLE_CONFIGS),
  bushesType: z.string().max(120).nullable(),
  inspectionDate: isoDate,
  position: z.number().int().min(1).max(22),
  mmIn: z.number().min(MM_MIN).max(MM_MAX),
  mmOut: z.number().min(MM_MIN).max(MM_MAX),
  km: z.number().int().nullable(),
  driver: z.string().max(200).nullable(),
  rowNumber: z.number().int(),
})

const anomalySchema = z.object({
  fleetId: fleetIdSchema,
  assetType: z.enum(TYRE_ASSET_TYPES),
  rowNumber: z.number().int(),
  anomalyType: z.enum(TYRE_ANOMALY_TYPES),
  rawValue: z.string().max(500),
  details: z.string().max(2000),
})

const mmChunkSchema = z.object({
  fileName: fileNameSchema,
  readings: z.array(readingSchema).max(TYRE_UPLOAD_CHUNK_SIZE),
  anomalies: z.array(anomalySchema).max(TYRE_UPLOAD_CHUNK_SIZE),
})

/** Upserts one chunk of mm readings (+ quarantined anomalies). */
export async function importTyreMmChunk(
  input: z.input<typeof mmChunkSchema>
): Promise<TyreActionResult<{ readings: number; anomalies: number }>> {
  try {
    await requireTyreHealthAccess()
    const data = mmChunkSchema.parse(input)
    const now = new Date()
    const statements: BatchItem<"pg">[] = []

    // Large files arrive in several chunks; a later chunk re-upserts.
    for (const group of chunk(data.readings, 1000)) {
      statements.push(
        db
          .insert(tyreMmInspectionsTable)
          .values(
            group.map((reading) => ({
              fleetId: reading.fleetId,
              assetType: reading.assetType,
              vehicleType: reading.vehicleType,
              axleConfig: reading.axleConfig,
              bushesType: reading.bushesType,
              inspectionDate: reading.inspectionDate,
              position: reading.position,
              mmIn: reading.mmIn,
              mmOut: reading.mmOut,
              km: reading.km,
              driver: reading.driver,
              sourceFile: data.fileName,
              uploadedAt: now,
            }))
          )
          .onConflictDoUpdate({
            target: [
              tyreMmInspectionsTable.fleetId,
              tyreMmInspectionsTable.inspectionDate,
              tyreMmInspectionsTable.position,
            ],
            set: {
              assetType: sql`excluded.asset_type`,
              vehicleType: sql`excluded.vehicle_type`,
              axleConfig: sql`excluded.axle_config`,
              bushesType: sql`excluded.bushes_type`,
              mmIn: sql`excluded.mm_in`,
              mmOut: sql`excluded.mm_out`,
              km: sql`excluded.km`,
              driver: sql`excluded.driver`,
              sourceFile: sql`excluded.source_file`,
              uploadedAt: sql`excluded.uploaded_at`,
            },
          })
      )
    }
    for (const group of chunk(data.anomalies, 1000)) {
      statements.push(
        db
          .insert(tyreDataAnomaliesTable)
          .values(group.map((anomaly) => ({ ...anomaly, sourceFile: data.fileName })))
          .onConflictDoNothing()
      )
    }
    await runBatch(statements)
    return {
      success: true,
      data: { readings: data.readings.length, anomalies: data.anomalies.length },
    }
  } catch (error) {
    console.error("[tyre-health] importTyreMmChunk failed:", error)
    return { success: false, error: toErrorMessage(error) }
  }
}

const movementSchema = z.object({
  movementAt: z.iso.datetime(),
  movementType: z.string().trim().min(1).max(200),
  fromFleet: fleetIdSchema.nullable(),
  fromPosition: z.number().int().min(1).max(12).nullable(),
  toFleet: fleetIdSchema.nullable(),
  toPosition: z.number().int().min(1).max(12).nullable(),
  visualId: z.string().trim().min(1).max(120),
  brand: z.string().max(120).nullable(),
  tyreSize: z.string().max(120).nullable(),
  tyrePattern: z.string().max(120).nullable(),
  tdmInner: z.number().min(MM_MIN).max(MM_MAX).nullable(),
  tdmOuter: z.number().min(MM_MIN).max(MM_MAX).nullable(),
})

const movementChunkSchema = z.object({
  movements: z.array(movementSchema).max(TYRE_UPLOAD_CHUNK_SIZE),
})

/** Inserts one chunk of movements; overlapping rows are skipped by the dedupe index. */
export async function importTyreMovementsChunk(
  input: z.input<typeof movementChunkSchema>
): Promise<TyreActionResult<{ inserted: number }>> {
  try {
    await requireTyreHealthAccess()
    const data = movementChunkSchema.parse(input)
    let inserted = 0
    for (const group of chunk(data.movements, 1000)) {
      const rows = await db
        .insert(tyreMovementsTable)
        .values(group.map((movement) => ({ ...movement, movementAt: new Date(movement.movementAt) })))
        .onConflictDoNothing()
        .returning({ id: tyreMovementsTable.id })
      inserted += rows.length
    }
    return { success: true, data: { inserted } }
  } catch (error) {
    console.error("[tyre-health] importTyreMovementsChunk failed:", error)
    return { success: false, error: toErrorMessage(error) }
  }
}

const finalizeSchema = z.object({
  fileType: z.enum(["MM_FILE", "MOVEMENTS"]),
  fileName: fileNameSchema,
  rowsImported: z.number().int().min(0),
  rowsSkipped: z.number().int().min(0),
  anomaliesCount: z.number().int().min(0),
  maxRecordDate: isoDate.nullable(),
  /** Earliest record date in the file (swap-count window). */
  minRecordDate: isoDate.nullable(),
})

export type TyreUploadSummary = {
  rowsImported: number
  anomaliesQuarantined: number
  swapsMatched: number
  pullNow: number
  monitor: number
}

/** Logs the upload, re-syncs the intervention queue and summarises it. */
export async function finalizeTyreUpload(
  input: z.input<typeof finalizeSchema>
): Promise<TyreActionResult<TyreUploadSummary>> {
  try {
    await requireTyreHealthAccess()
    const data = finalizeSchema.parse(input)
    await db.insert(tyreUploadLogsTable).values({
      fileType: data.fileType,
      fileName: data.fileName,
      rowsImported: data.rowsImported,
      rowsSkipped: data.rowsSkipped,
      anomaliesCount: data.anomaliesCount,
      maxRecordDate: data.maxRecordDate,
    })

    const vehicles = await syncTyreInterventions()
    const from = data.minRecordDate ?? "0000-00-00"
    const to = data.maxRecordDate ?? "9999-99-99"
    const swapsMatched = vehicles
      .flatMap((vehicle) => vehicle.swaps)
      .filter((swap) => {
        const date = data.fileType === "MM_FILE" ? swap.currDate : swap.movementDate
        return date >= from && date <= to
      }).length
    const findings = vehicles.flatMap((vehicle) => vehicle.findings)

    revalidatePath(TYRE_PATH)
    return {
      success: true,
      data: {
        rowsImported: data.rowsImported,
        anomaliesQuarantined: data.anomaliesCount,
        swapsMatched,
        pullNow: findings.filter((finding) => finding.severity === "RED").length,
        monitor: findings.filter((finding) => finding.severity === "AMBER").length,
      },
    }
  } catch (error) {
    console.error("[tyre-health] finalizeTyreUpload failed:", error)
    return { success: false, error: toErrorMessage(error) }
  }
}

const axleRefSchema = z.object({
  fleetId: fleetIdSchema,
  axleKey: z.enum(TYRE_AXLE_KEYS),
})

const dispatchSchema = axleRefSchema.extend({ routeTo: z.enum(TYRE_ROUTES) })

export type TyreInterventionResult = {
  id: number
  status: TyreInterventionStatus
  baselineResetDate: string | null
}

/**
 * Clean display name for the audit stamp: full name, else primary email,
 * else the Clerk user id. Never throws: a lookup failure falls back to the id.
 */
async function actorName(userId: string): Promise<string> {
  try {
    const user = await currentUser()
    if (!user) return userId
    const name = [user.firstName, user.lastName].filter(Boolean).join(" ").trim()
    return name || user.emailAddresses[0]?.emailAddress || userId
  } catch (error) {
    console.warn("[tyre-health] could not resolve the acting user's name:", error)
    return userId
  }
}

async function findingFor(fleetId: string, axleKey: TyreAxleKey) {
  const vehicle = await analyzeOneVehicle(fleetId)
  if (!vehicle) throw new Error(`No mm readings found for ${fleetId}`)
  return { vehicle, finding: vehicle.findings.find((entry) => entry.axleKey === axleKey) ?? null }
}

/** Dispatch to the Workshop or Tyre Bay (status IN_WORKSHOP / IN_TYRE_BAY). */
export async function dispatchTyreIntervention(
  input: z.input<typeof dispatchSchema>
): Promise<TyreActionResult<TyreInterventionResult>> {
  try {
    const userId = await requireTyreHealthAccess()
    const data = dispatchSchema.parse(input)
    const dispatchedBy = await actorName(userId)
    const status: TyreInterventionStatus =
      data.routeTo === "TYRE_BAY" ? "IN_TYRE_BAY" : "IN_WORKSHOP"
    const now = new Date()
    const existing = await findActiveIntervention(data.fleetId, data.axleKey)

    let id: number
    if (existing) {
      await db
        .update(tyreTreadInterventionsTable)
        .set({ status, routeTo: data.routeTo, dispatchedAt: now, dispatchedBy, updatedAt: now })
        .where(eq(tyreTreadInterventionsTable.id, existing.id))
      id = existing.id
    } else {
      const { vehicle, finding } = await findingFor(data.fleetId, data.axleKey)
      const [row] = await db
        .insert(tyreTreadInterventionsTable)
        .values({
          fleetId: data.fleetId,
          assetType: vehicle.assetType,
          axleKey: data.axleKey,
          routeTo: data.routeTo,
          severity: finding?.severity ?? "AMBER",
          status,
          issueSummary: finding?.summary ?? "Manual check requested",
          dispatchedAt: now,
          dispatchedBy,
        })
        .returning({ id: tyreTreadInterventionsTable.id })
      id = row.id
    }
    revalidatePath(TYRE_PATH)
    return { success: true, data: { id, status, baselineResetDate: null } }
  } catch (error) {
    console.error("[tyre-health] dispatchTyreIntervention failed:", error)
    return { success: false, error: toErrorMessage(error) }
  }
}

/**
 * Undo Dispatch: returns an accidental IN_WORKSHOP / IN_TYRE_BAY dispatch to
 * OPEN, with `routeTo` reset to the engine's current suggestion.
 */
export async function cancelTyreDispatch(
  input: z.input<typeof axleRefSchema>
): Promise<TyreActionResult<TyreInterventionResult>> {
  try {
    await requireTyreHealthAccess()
    const data = axleRefSchema.parse(input)
    const existing = await findActiveIntervention(data.fleetId, data.axleKey)
    if (!existing || existing.status === "OPEN") {
      return { success: false, error: "No active dispatch to undo" }
    }

    let routeTo: TyreRoute = existing.routeTo
    try {
      const { finding } = await findingFor(data.fleetId, data.axleKey)
      if (finding) routeTo = finding.routeTo
    } catch (error) {
      // No mm readings to re-analyse: keep the stored route.
      console.warn("[tyre-health] cancelTyreDispatch kept the stored route:", error)
    }

    const now = new Date()
    await db
      .update(tyreTreadInterventionsTable)
      .set({ status: "OPEN", routeTo, dispatchedAt: null, dispatchedBy: null, updatedAt: now })
      .where(eq(tyreTreadInterventionsTable.id, existing.id))
    revalidatePath(TYRE_PATH)
    return { success: true, data: { id: existing.id, status: "OPEN", baselineResetDate: null } }
  } catch (error) {
    console.error("[tyre-health] cancelTyreDispatch failed:", error)
    return { success: false, error: toErrorMessage(error) }
  }
}

const resolveSchema = axleRefSchema.extend({
  note: z
    .string()
    .trim()
    .min(3, { error: "Add a short resolution note" })
    .max(300, { error: "Keep the note to one line (300 characters)" }),
})

/**
 * Mark Done: RESOLVED with `baselineResetDate` = the latest inspection date,
 * so the engine only evaluates readings taken after the fix.
 */
export async function resolveTyreIntervention(
  input: z.input<typeof resolveSchema>
): Promise<TyreActionResult<TyreInterventionResult>> {
  try {
    const userId = await requireTyreHealthAccess()
    const data = resolveSchema.parse(input)
    const resolvedBy = await actorName(userId)
    const baselineResetDate = await latestInspectionDate(data.fleetId)
    if (!baselineResetDate) throw new Error(`No mm readings found for ${data.fleetId}`)
    const now = new Date()
    const existing = await findActiveIntervention(data.fleetId, data.axleKey)

    let id: number
    if (existing) {
      await db
        .update(tyreTreadInterventionsTable)
        .set({
          status: "RESOLVED",
          resolvedAt: now,
          resolutionNote: data.note,
          resolvedBy,
          baselineResetDate,
          updatedAt: now,
        })
        .where(eq(tyreTreadInterventionsTable.id, existing.id))
      id = existing.id
    } else {
      const { vehicle, finding } = await findingFor(data.fleetId, data.axleKey)
      const routeTo: TyreRoute = finding?.routeTo ?? "WORKSHOP"
      const [row] = await db
        .insert(tyreTreadInterventionsTable)
        .values({
          fleetId: data.fleetId,
          assetType: vehicle.assetType,
          axleKey: data.axleKey,
          routeTo,
          severity: finding?.severity ?? "AMBER",
          status: "RESOLVED",
          issueSummary: finding?.summary ?? "Manual check",
          resolvedAt: now,
          resolutionNote: data.note,
          resolvedBy,
          baselineResetDate,
        })
        .returning({ id: tyreTreadInterventionsTable.id })
      id = row.id
    }
    revalidatePath(TYRE_PATH)
    return { success: true, data: { id, status: "RESOLVED", baselineResetDate } }
  } catch (error) {
    console.error("[tyre-health] resolveTyreIntervention failed:", error)
    return { success: false, error: toErrorMessage(error) }
  }
}

const anomalyIdSchema = z.number().int().positive()

/** Dismiss a quarantined row from the Data Check tab once it has been fixed at source. */
export async function dismissTyreAnomaly(
  anomalyId: number
): Promise<TyreActionResult<{ id: number }>> {
  try {
    await requireTyreHealthAccess()
    const id = anomalyIdSchema.parse(anomalyId)
    await db
      .update(tyreDataAnomaliesTable)
      .set({ resolved: true })
      .where(eq(tyreDataAnomaliesTable.id, id))
    revalidatePath(TYRE_PATH)
    return { success: true, data: { id } }
  } catch (error) {
    console.error("[tyre-health] dismissTyreAnomaly failed:", error)
    return { success: false, error: toErrorMessage(error) }
  }
}

/**
 * Last 90 days of cross-module history (tyre interventions, wheel alignments,
 * Axle / Suspension / Brake / Valve spares) for one vehicle.
 * Called when a vehicle card opens, so the overview page stays light.
 */
export async function getTyreVehicleContext(
  fleetId: string
): Promise<TyreActionResult<TyreVehicleContext>> {
  try {
    await requireTyreHealthAccess()
    const id = fleetIdSchema.parse(fleetId)
    return { success: true, data: await loadTyreVehicleContext(id) }
  } catch (error) {
    console.error("[tyre-health] getTyreVehicleContext failed:", error)
    return { success: false, error: toErrorMessage(error) }
  }
}
