import { format } from "date-fns"

import {
  compareFleetIds,
  normalizeFleetId,
  PTT_SEVERITY_RANK,
  type PttFaultSeverity,
  type PttTruckGeneration,
} from "../ptt-diagnostics"
import {
  buildPttReportData,
  daysBetween,
  endOfDay,
  latestScanAt,
  newestVerificationFirst,
  resolvePttReportOptions,
  shortenDescription,
  startOfDay,
  type PttReportCase,
  type PttReportDataOptions,
  type PttReportFaultItem,
  type PttReportInput,
  type PttReportTruck,
} from "./report-data"
import {
  isResidualOutcome,
  resolveSweepStatus,
  type SweepOutcome,
  type SweepPrimary,
  type SweepStatus,
} from "./sweep-status"

// Fleet Diagnostic Works Tracker: one row per ACTIVE truck showing how far the
// diagnostic sweep has got (PENDING -> PARTIAL -> COMPLETE). Pure and
// client-safe, like `report-data.ts`, and built on top of it: every fault
// count and list comes from `buildPttReportData`, so the tracker can never
// disagree with the Fault Report, the Executive Directives or the workbook.
// The PDF and the Excel workbook both render the same `WorksTrackerData`.

/** A truck of the active fleet roster (the Fleet No. selector's source). */
export type PttWorksTrackerRosterTruck = {
  fleetId: string
  generation: PttTruckGeneration
}

export type PttWorksTrackerInput = PttReportInput & {
  /** Full active fleet; unioned with every `fleetId` that has a session. */
  roster: readonly PttWorksTrackerRosterTruck[]
}

/** The unified primary sweep status (`sweep-status.ts`). */
export type WorksTrackerStatus = SweepPrimary

/** The unified secondary outcome (`sweep-status.ts`). */
export type WorksTrackerOutcome = SweepOutcome

/** `FH V3` / `FH V4` / `\u2014` (not yet identified). */
export type WorksTrackerGeneration = "FH V3" | "FH V4" | "\u2014"

export const PENDING_RESIDUAL_TEXT = "Pending baseline scan"
export const PARTIAL_RESIDUAL_TEXT = "Awaiting final photo"
export const NONE_CLEARED_TRACKER_TEXT = "None cleared"
/** Residual Fault Codes placeholder when every actionable fault was cleared. */
export const NONE_RESIDUAL_TRACKER_TEXT = "None - All actionable faults cleared"

/** One cleared / residual fault line of a tracker row. */
export type WorksTrackerFaultItem = {
  /** `Code - Short Description` (ASCII hyphen, PDF safe). */
  text: string
  /** `MID128 PID94 FMI5` (FH V3) / `EMS P255800` (FH V4). */
  codeLabel: string
  ecuLabel: string
  severity: PttFaultSeverity
}

export type WorksTrackerRow = {
  fleetId: string
  generation: WorksTrackerGeneration
  trackerStatus: WorksTrackerStatus
  closureOutcome: WorksTrackerOutcome
  /** `<PRIMARY> - <Outcome>`, identical to the Fault Report / Directives. */
  statusLabel: string
  /** `YYYY-MM-DD` of the baseline scan, or `null` when there is none. */
  beforePhotoDate: string | null
  /** `YYYY-MM-DD` of the final verification scan, or `null`. */
  afterPhotoDate: string | null
  /** COMPLETE: baseline -> final photo. PARTIAL: days in the workshop. */
  turnaroundDays: number | null
  /** Actionable faults on the BEFORE photo; `null` when PENDING. */
  openingFaultsCount: number | null
  clearedFaultsCount: number | null
  residualFaultsCount: number | null
  /** Structured cleared faults (COMPLETE only), severity -> ECU -> code. */
  clearedFaultItems: WorksTrackerFaultItem[]
  /**
   * Newline-separated `Code - Short Description` (COMPLETE), `None cleared`
   * when nothing was cleared, `""` for PARTIAL / PENDING.
   */
  clearedFaultCodes: string
  /** Structured residual faults of the final photo (COMPLETE only). */
  residualFaultItems: WorksTrackerFaultItem[]
  /**
   * Newline-separated `Code - Short Description` (COMPLETE with residuals),
   * or a placeholder (none left / awaiting final photo / pending baseline).
   */
  residualFaultCodes: string
  /**
   * `<Reason label> - <manager's note>` (just the reason when there is no
   * note), ASCII hyphen, on one line; only on a COMPLETE row closed with
   * accepted residuals. The PDF prefixes it with a single `Note: `.
   */
  closureNote: string | null
}

export type WorksTrackerKpis = {
  totalFleet: number
  completeCount: number
  completePct: number
  partialCount: number
  partialPct: number
  pendingCount: number
  pendingPct: number
  /** COMPLETE rows whose outcome is Clean Closure. */
  cleanClosureCount: number
  /** COMPLETE rows a manager closed with accepted residual faults. */
  closedAcceptedResidualsCount: number
  /** COMPLETE rows Unresolved (No Progress) or Outstanding (Action Required). */
  residualFaultsTrucksCount: number
  totalClearedFaults: number
  totalResidualFaults: number
}

/** `STATUS`: Complete -> Partial -> Pending; `FLEET_NO`: strictly by Fleet No. */
export type WorksTrackerSortBy = "STATUS" | "FLEET_NO"

export type WorksTrackerOptions = {
  /** `ALL` or one normalized fleet number. */
  fleetId: string
  fromDate?: string
  toDate?: string
  /**
   * Always `true`: the director-facing tracker silently excludes approved
   * exceptions, whatever the UI toggle says.
   */
  excludeApprovedExceptions: boolean
  sortBy: WorksTrackerSortBy
}

/** The shared report options plus the tracker's row order. */
export type WorksTrackerBuildOptions = PttReportDataOptions & {
  sortBy?: WorksTrackerSortBy
}

export type WorksTrackerData = {
  options: WorksTrackerOptions
  generatedAt: Date
  rows: WorksTrackerRow[]
  kpis: WorksTrackerKpis
}

const STATUS_PRIORITY: Record<WorksTrackerStatus, number> = {
  COMPLETE: 0,
  PARTIAL: 1,
  PENDING: 2,
}

const GENERATION_DISPLAY: Record<PttTruckGeneration, WorksTrackerGeneration> = {
  FH_V3: "FH V3",
  FH_V4: "FH V4",
  UNKNOWN: "\u2014",
}

const formatDate = (date: Date): string => format(date, "yyyy-MM-dd")

const percentOf = (part: number, whole: number): number =>
  whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0

/** `Miloto_PTT_Works_Tracker_<YYYY-MM-DD>.<pdf|xlsx>`. */
export function pttWorksTrackerFileName(
  extension: "pdf" | "xlsx",
  generatedAt: Date
): string {
  return `Miloto_PTT_Works_Tracker_${formatDate(generatedAt)}.${extension}`
}

/** Active filters, as the PDF subtitle / Excel summary print them. */
export function describeWorksTrackerFilters(
  options: WorksTrackerOptions
): string {
  const fmt = (value: string) =>
    format(new Date(`${value}T00:00:00`), "dd MMM yyyy")
  const { fromDate, toDate } = options
  const scope =
    fromDate && toDate
      ? `${fmt(fromDate)} to ${fmt(toDate)}`
      : fromDate
        ? `From ${fmt(fromDate)}`
        : toDate
          ? `Up to ${fmt(toDate)}`
          : "All dates"
  return [
    `Date scope: ${scope}`,
    `Truck: ${options.fleetId === "ALL" ? "All active trucks" : options.fleetId}`,
  ].join("  |  ")
}

/** `Order: By Status` / `Order: Fleet No. (MTL01\u2013MTL149)`. */
export function describeWorksTrackerOrder(data: {
  options: Pick<WorksTrackerOptions, "sortBy">
  rows: readonly Pick<WorksTrackerRow, "fleetId">[]
}): string {
  if (data.options.sortBy === "STATUS") return "Order: By Status"
  const first = data.rows[0]
  const last = data.rows[data.rows.length - 1]
  return first && last
    ? `Order: Fleet No. (${first.fleetId}\u2013${last.fleetId})`
    : "Order: Fleet No."
}

/**
 * Natural Fleet No. comparator: numeric suffixes compare by value, with or
 * without leading zeros (`MTL01` < `MTL02` < `MTL09` < `MTL10` < `MTL100`).
 * Equal-valued ids (`MTL01` vs `MTL1`) fall back to the raw text so the order
 * is always deterministic.
 */
export function compareWorksTrackerFleetIds(a: string, b: string): number {
  return compareFleetIds(a, b) || (a < b ? -1 : a > b ? 1 : 0)
}

/** Compares by status priority, then natural Fleet No. (`MTL10` < `MTL100`). */
export function compareWorksTrackerRows(
  a: Pick<WorksTrackerRow, "trackerStatus" | "fleetId">,
  b: Pick<WorksTrackerRow, "trackerStatus" | "fleetId">
): number {
  return (
    STATUS_PRIORITY[a.trackerStatus] - STATUS_PRIORITY[b.trackerStatus] ||
    compareWorksTrackerFleetIds(a.fleetId, b.fleetId)
  )
}

/** Strictly by natural Fleet No., whatever the tracker status. */
export function compareWorksTrackerRowsByFleetNo(
  a: Pick<WorksTrackerRow, "fleetId">,
  b: Pick<WorksTrackerRow, "fleetId">
): number {
  return compareWorksTrackerFleetIds(a.fleetId, b.fleetId)
}

/** CRITICAL -> CALIBRATION_ONLY -> MONITOR, then ECU, then code. */
const compareFaultItems = (
  a: PttReportFaultItem,
  b: PttReportFaultItem
): number =>
  PTT_SEVERITY_RANK[b.severity] - PTT_SEVERITY_RANK[a.severity] ||
  a.ecuLabel.localeCompare(b.ecuLabel) ||
  a.canonicalKey.localeCompare(b.canonicalKey)

/** Typographic dashes -> ASCII hyphen, so the text is safe in any PDF font. */
const asciiDashes = (value: string): string =>
  value.replace(/[\u2013\u2014]/g, "-")

// A code the description repeats at its start: `PID 175: `, `PSID 214 - `,
// `MID128 PID175 FMI5: `, `C103715: `, `U002886 - `.
const LEADING_CODE_PREFIX =
  /^\s*(?:(?:MID\s*\d+\s*[,:]?\s*)?(?:PPID|PSID|PID|SID)\s*\.?\s*\d+(?:\s*FMI\s*\d+)?|[PCBU][0-9A-F]{6})\s*[:\u2013\u2014-]\s*/i

/** The description without any redundant leading fault-code prefix. */
export function stripLeadingCodePrefix(description: string): string {
  let text = description.trim()
  // At most two stacked prefixes (`MID128: PID 175: ...`), never the whole text.
  for (let pass = 0; pass < 2; pass += 1) {
    const stripped = text.replace(LEADING_CODE_PREFIX, "")
    if (stripped === text || stripped.trim() === "") break
    text = stripped
  }
  return text
}

const normalizeForCompare = (value: string): string =>
  value.toLowerCase().replace(/[^a-z0-9]+/g, "")

/** `Code - Short Description` (no repeat / regression / exception tags). */
function faultItemOf(item: PttReportFaultItem): WorksTrackerFaultItem {
  let shortDescription = shortenDescription(
    stripLeadingCodePrefix(item.description),
    item.ecuLabel
  )
  // Never `X - X`: a description that only repeats the code (or the ECU used
  // as the empty-description fallback of an unreadable code) says nothing.
  if (
    normalizeForCompare(shortDescription) === normalizeForCompare(item.codeLabel)
  ) {
    shortDescription = "Description not captured"
  }
  return {
    text: asciiDashes(`${item.codeLabel} - ${shortDescription}`),
    codeLabel: item.codeLabel,
    ecuLabel: item.ecuLabel,
    severity: item.severity,
  }
}

const sortedFaultItems = (
  items: readonly PttReportFaultItem[]
): WorksTrackerFaultItem[] =>
  [...items].sort(compareFaultItems).map(faultItemOf)

const joinLines = (items: readonly WorksTrackerFaultItem[]): string =>
  items.map((item) => item.text).join("\n")

/** The same case with its re-scans removed: what the BASELINE photo showed. */
function baselineView(session: PttReportCase): PttReportCase {
  return {
    ...session,
    verificationScans: [],
    verificationSummary: null,
    // The legacy re-scan flag must not hide a fault the baseline had open.
    faults: session.faults.map((fault) => ({ ...fault, resolvedOnRescan: false })),
  }
}

/**
 * Builds the tracker rows + KPIs.
 *
 * - The roster is unioned with every `fleetId` that has a session, so a scanned
 *   truck is never dropped; a `fleetId` filter narrows both.
 * - The `severity` filter never applies: PENDING trucks have no faults yet.
 * - With a date window, a truck's session is its newest one whose baseline OR
 *   latest verification scan falls inside it; none -> PENDING.
 * - Approved exceptions are ALWAYS silently excluded, whatever
 *   `excludeApprovedExceptions` says, so every count equals the number of
 *   fault lines printed next to it (never annotated).
 * - Residual faults are every active actionable fault of the final photo
 *   (regressions included, never labelled); cleared faults are the ones the
 *   final photo no longer shows. Both are sorted by severity, ECU, code.
 * - `sortBy` (default `STATUS`): status priority then natural Fleet No., or
 *   strictly natural Fleet No.
 */
export function buildWorksTrackerData(
  input: PttWorksTrackerInput,
  options?: WorksTrackerBuildOptions,
  now: Date = new Date()
): WorksTrackerData {
  const resolved = resolvePttReportOptions(options)
  const trackerOptions: WorksTrackerOptions = {
    fleetId: resolved.fleetId,
    fromDate: resolved.fromDate,
    toDate: resolved.toDate,
    excludeApprovedExceptions: true,
    sortBy: options?.sortBy ?? "STATUS",
  }
  const fromMs = startOfDay(resolved.fromDate)
  const toMs = endOfDay(resolved.toDate)
  const inWindow = (date: Date): boolean => {
    const time = date.getTime()
    return (fromMs === null || time >= fromMs) && (toMs === null || time <= toMs)
  }

  // --- Master roster: active fleet + every scanned truck ---------------------
  const rosterGeneration = new Map<string, PttTruckGeneration>()
  for (const truck of input.roster) {
    const fleetId = normalizeFleetId(truck.fleetId)
    if (fleetId) rosterGeneration.set(fleetId, truck.generation)
  }
  const sessionsByFleet = new Map<string, PttReportCase[]>()
  for (const session of input.sessions) {
    const fleetId = normalizeFleetId(session.fleetId)
    if (!fleetId) continue
    const list = sessionsByFleet.get(fleetId)
    if (list) list.push(session)
    else sessionsByFleet.set(fleetId, [session])
  }
  const fleetIds = new Set<string>([
    ...rosterGeneration.keys(),
    ...sessionsByFleet.keys(),
  ])
  if (resolved.fleetId !== "ALL") {
    for (const fleetId of [...fleetIds]) {
      if (fleetId !== resolved.fleetId) fleetIds.delete(fleetId)
    }
  }

  // --- Pick each truck's session (newest inside the date window) ------------
  const newestFirst = (a: PttReportCase, b: PttReportCase): number =>
    latestScanAt(b).getTime() - latestScanAt(a).getTime() || b.id - a.id

  const chosen = new Map<string, PttReportCase>()
  const generationOf = new Map<string, PttTruckGeneration>()
  for (const fleetId of fleetIds) {
    const all = [...(sessionsByFleet.get(fleetId) ?? [])].sort(newestFirst)
    const inside = all.filter((session) => {
      const latestVerification = newestVerificationFirst(
        session.verificationScans
      )[0]
      return (
        inWindow(session.scannedAt) ||
        (latestVerification !== undefined &&
          inWindow(latestVerification.scannedAt))
      )
    })
    const session = inside[0]
    if (session) chosen.set(fleetId, session)

    // Generation: the chosen case, any other scan, then the roster.
    const known =
      [session, ...all].find(
        (candidate) =>
          candidate !== undefined && candidate.truckGeneration !== "UNKNOWN"
      )?.truckGeneration ?? rosterGeneration.get(fleetId)
    generationOf.set(fleetId, known ?? "UNKNOWN")
  }

  // --- Reuse the shared report engine for every number and fault list -------
  // `ALL_SCANS` + all severities + no date filter = exactly the chosen cases.
  const chosenSessions = [...chosen.values()]
  const engineOptions: PttReportDataOptions = {
    scope: "ALL_SCANS",
    fleetId: "ALL",
    excludeApprovedExceptions: true,
  }
  const finalTrucks = new Map<number, PttReportTruck>(
    buildPttReportData(
      { sessions: chosenSessions, ledger: input.ledger, exceptions: input.exceptions },
      engineOptions,
      now
    ).trucks.map((truck) => [truck.sessionId, truck])
  )
  const baselineTrucks = new Map<number, PttReportTruck>(
    buildPttReportData(
      {
        sessions: chosenSessions.map(baselineView),
        ledger: input.ledger,
        exceptions: input.exceptions,
      },
      engineOptions,
      now
    ).trucks.map((truck) => [truck.sessionId, truck])
  )

  const rows: WorksTrackerRow[] = []
  for (const fleetId of fleetIds) {
    const generation = GENERATION_DISPLAY[generationOf.get(fleetId) ?? "UNKNOWN"]
    const session = chosen.get(fleetId)

    if (!session) {
      const pending = resolveSweepStatus({
        hasBaseline: false,
        hasAfterScan: false,
        acceptedResiduals: false,
        clearedCount: 0,
        outstandingCount: 0,
      })
      rows.push({
        fleetId,
        generation,
        trackerStatus: pending.primary,
        closureOutcome: pending.outcome,
        statusLabel: pending.label,
        beforePhotoDate: null,
        afterPhotoDate: null,
        turnaroundDays: null,
        openingFaultsCount: null,
        clearedFaultsCount: null,
        residualFaultsCount: null,
        clearedFaultItems: [],
        clearedFaultCodes: "",
        residualFaultItems: [],
        residualFaultCodes: PENDING_RESIDUAL_TEXT,
        closureNote: null,
      })
      continue
    }

    const finalPhoto = newestVerificationFirst(session.verificationScans)[0]
    const finalTruck = finalTrucks.get(session.id)
    const openingFaultsCount =
      baselineTrucks.get(session.id)?.outstandingCount ?? 0
    const beforePhotoDate = formatDate(session.scannedAt)
    // One verdict for every surface: the engine's own `sweepStatus` (the
    // fallback only covers a case with no fault rows at all).
    const sweep: SweepStatus =
      finalTruck?.sweepStatus ??
      resolveSweepStatus({
        hasBaseline: true,
        hasAfterScan: finalPhoto !== undefined,
        acceptedResiduals: session.caseStatus === "CLOSED_ACCEPTED_RESIDUALS",
        clearedCount: 0,
        outstandingCount: 0,
      })

    if (sweep.primary === "PARTIAL") {
      rows.push({
        fleetId,
        generation,
        trackerStatus: sweep.primary,
        closureOutcome: sweep.outcome,
        statusLabel: sweep.label,
        beforePhotoDate,
        afterPhotoDate: null,
        turnaroundDays: Math.max(0, daysBetween(session.scannedAt, now)),
        openingFaultsCount,
        clearedFaultsCount: null,
        residualFaultsCount: null,
        clearedFaultItems: [],
        clearedFaultCodes: "",
        residualFaultItems: [],
        residualFaultCodes: PARTIAL_RESIDUAL_TEXT,
        closureNote: null,
      })
      continue
    }

    // COMPLETE: the latest verification scan is the final photo (none for a
    // baseline-only manager closure, whose residuals are the baseline's).
    // Counts are the lengths of the printed lists, so a number never
    // disagrees with the lines next to it (approved exceptions never appear).
    const clearedFaultItems = sortedFaultItems(finalTruck?.clearedItems ?? [])
    const residualFaultItems = sortedFaultItems(finalTruck?.outstandingItems ?? [])
    const clearedFaultsCount = clearedFaultItems.length
    const residualFaultsCount = residualFaultItems.length
    const acceptedResiduals = sweep.outcome === "Closed (Accepted Residuals)"
    const closedAt = finalPhoto?.scannedAt ?? session.closedAt ?? null
    const closureNote =
      acceptedResiduals && finalTruck
        ? [finalTruck.closureReasonLabel ?? "", finalTruck.closureNote ?? ""]
            .map((part) => asciiDashes(part).replace(/\s+/g, " ").trim())
            .filter(Boolean)
            .join(" - ")
        : null

    rows.push({
      fleetId,
      generation,
      trackerStatus: sweep.primary,
      closureOutcome: sweep.outcome,
      statusLabel: sweep.label,
      beforePhotoDate,
      afterPhotoDate: finalPhoto ? formatDate(finalPhoto.scannedAt) : null,
      turnaroundDays:
        closedAt === null
          ? null
          : Math.max(0, daysBetween(session.scannedAt, closedAt)),
      openingFaultsCount,
      clearedFaultsCount,
      residualFaultsCount,
      clearedFaultItems,
      clearedFaultCodes:
        clearedFaultsCount === 0
          ? NONE_CLEARED_TRACKER_TEXT
          : joinLines(clearedFaultItems),
      residualFaultItems,
      residualFaultCodes:
        residualFaultsCount === 0
          ? NONE_RESIDUAL_TRACKER_TEXT
          : joinLines(residualFaultItems),
      closureNote,
    })
  }

  rows.sort(
    trackerOptions.sortBy === "FLEET_NO"
      ? compareWorksTrackerRowsByFleetNo
      : compareWorksTrackerRows
  )

  const count = (status: WorksTrackerStatus) =>
    rows.filter((row) => row.trackerStatus === status).length
  const complete = rows.filter((row) => row.trackerStatus === "COMPLETE")
  const totalFleet = rows.length
  const completeCount = count("COMPLETE")
  const partialCount = count("PARTIAL")
  const pendingCount = count("PENDING")
  const sum = (pick: (row: WorksTrackerRow) => number | null) =>
    rows.reduce((total, row) => total + (pick(row) ?? 0), 0)

  const kpis: WorksTrackerKpis = {
    totalFleet,
    completeCount,
    completePct: percentOf(completeCount, totalFleet),
    partialCount,
    partialPct: percentOf(partialCount, totalFleet),
    pendingCount,
    pendingPct: percentOf(pendingCount, totalFleet),
    // Clean + Closed (Accepted Residuals) + Unresolved / Outstanding always
    // add up to Complete (the Excel summary uses the same outcome criteria).
    cleanClosureCount: complete.filter(
      (row) => row.closureOutcome === "Clean Closure"
    ).length,
    closedAcceptedResidualsCount: complete.filter(
      (row) => row.closureOutcome === "Closed (Accepted Residuals)"
    ).length,
    residualFaultsTrucksCount: complete.filter((row) =>
      isResidualOutcome(row.closureOutcome)
    ).length,
    totalClearedFaults: sum((row) => row.clearedFaultsCount),
    totalResidualFaults: sum((row) => row.residualFaultsCount),
  }

  return { options: trackerOptions, generatedAt: now, rows, kpis }
}
