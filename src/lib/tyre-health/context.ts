import { toCanonicalFleetNumber } from "@/lib/spreadsheet"

import {
  axleLabelOf,
  type TyreAxleKey,
  type TyreInterventionStatus,
  type TyreRoute,
} from "./constants"
import { formatShortDay } from "./messages"
import type { SwapEvent } from "./rules"

// Pure, client-safe shaping of a vehicle's cross-module history (tyre
// interventions, workshop checks, mechanical spares) for the vehicle drawer's
// Action & Log tab and the 30-Day History milestone rows. The server-side
// loader lives in `getTyreVehicleContext` (src/actions/tyre-health.ts).

/** Days of cross-module history loaded when a vehicle card opens. */
export const VEHICLE_CONTEXT_DAYS = 90

// ---------------------------------------------------------------------------
// Loaded context (serializable across the Server -> Client boundary)
// ---------------------------------------------------------------------------

export type ContextIntervention = {
  id: number
  axleKey: TyreAxleKey
  routeTo: TyreRoute
  status: TyreInterventionStatus
  issueSummary: string
  /** ISO timestamps. */
  createdAt: string
  dispatchedAt: string | null
  resolvedAt: string | null
  resolutionNote: string | null
  baselineResetDate: string | null
  /** Audit stamps: display names, null when unknown or automatic. */
  dispatchedBy: string | null
  resolvedBy: string | null
}

export const CONTEXT_WORKSHOP_EVENT_LABELS = ["Wheel Alignment"] as const
export type ContextWorkshopEventLabel = (typeof CONTEXT_WORKSHOP_EVENT_LABELS)[number]

export type ContextWorkshopEvent = {
  /** Stable across both source tables, e.g. `workshop-12` / `manual-4`. */
  id: string
  date: string
  label: ContextWorkshopEventLabel
  /** `OK` / `Failed`, when the outcome says so. */
  result: "OK" | "Failed" | null
  outcome: string | null
  notes: string | null
}

export const SPARES_SYSTEMS = ["Axle", "Suspension", "Brake / Valve"] as const
export type SparesSystem = (typeof SPARES_SYSTEMS)[number]

/** One `mechanical_spares` line, as loaded for classification. */
export type SpareLine = {
  outwardDate: string
  jobCardNo: string
  materialName: string
  quantity: number
  subEquipment: string | null
  category: string | null
  subCategory: string | null
  tier2: string | null
}

export type SpareGroupItem = { name: string; quantity: number }

/** Every Axle / Suspension / Brake / Valve line issued on one job card on one day. */
export type SparesGroup = {
  key: string
  date: string
  jobCardNo: string
  system: SparesSystem
  /** The headline part (fasteners and other hardware are skipped when possible). */
  primary: SpareGroupItem
  /** Every distinct part, primary first. */
  items: SpareGroupItem[]
}

export type TyreVehicleContext = {
  fleetId: string
  /** Inclusive start of the loaded window (`YYYY-MM-DD`). */
  since: string
  interventions: ContextIntervention[]
  workshopEvents: ContextWorkshopEvent[]
  spares: SparesGroup[]
}

// ---------------------------------------------------------------------------
// Matching & classification
// ---------------------------------------------------------------------------

/**
 * Whether an `assets.asset_name` is this tyre fleet id. Both sides go through
 * the ingestion canonicalizer, so `MT124(TRAILER124)`, ` mt124 ` and `MT124`
 * all match fleet `MT124` — while prime mover `MTL124` never matches trailer
 * `MT124`.
 */
export function assetMatchesFleet(assetName: string, fleetId: string): boolean {
  const fleet = fleetId.trim()
  if (fleet === "") return false
  return toCanonicalFleetNumber(assetName) === toCanonicalFleetNumber(fleet)
}

// Parts whose failure drags or locks a wheel and scrubs its tyre. Matched on
// the material name, because the ERP files them under a broad "Air System"
// alongside air dryers, silencers, hoses and fittings that never affect wear.
const BRAKE_VALVE_PATTERN =
  /brake\s*(booster|chamber)|spring\s*brake|relay\s*valve|quick\s*release\s*valve|slack\s*adjuster/i
const BOOSTER_PATTERN = /\bbooster\b/i
const BRAKE_AIR_CONTEXT_PATTERN = /\b(brake|air)\b/i
// Clutch servos are also sold as "air boosters"; they never drag a wheel.
const CLUTCH_PATTERN = /\bclutch\b/i

/** Brake booster / chamber, relay or quick release valve, or slack adjuster. */
export function isBrakeValvePart(materialName: string): boolean {
  if (BRAKE_VALVE_PATTERN.test(materialName)) return true
  return (
    BOOSTER_PATTERN.test(materialName) &&
    BRAKE_AIR_CONTEXT_PATTERN.test(materialName) &&
    !CLUTCH_PATTERN.test(materialName)
  )
}

const SYSTEM_PATTERNS: readonly [SparesSystem, RegExp][] = [
  ["Suspension", /suspension/i],
  ["Axle", /\baxle/i],
]

function systemOf(value: string | null): SparesSystem | null {
  const text = value?.trim() ?? ""
  if (text === "") return null
  for (const [system, pattern] of SYSTEM_PATTERNS) {
    if (pattern.test(text)) return system
  }
  return null
}

/**
 * `Brake / Valve` when the material name is a brake-drag / lock-up part (see
 * `isBrakeValvePart`). Otherwise Axle / Suspension: the ERP Sub Equipment
 * cell (the system label the executive statement groups by) decides
 * whenever it is filled; a blank one falls back to the ERP Category /
 * Sub-Category cells, then the dictionary's Tier 2. Tier 1 is skipped:
 * "3. SUSPENSION, STEERING & AXLES" would pull steering parts in. Everything
 * else, including generic Air System dryers, hoses and fittings, is null.
 */
export function classifySpareSystem(
  line: Pick<SpareLine, "materialName" | "subEquipment" | "category" | "subCategory" | "tier2">
): SparesSystem | null {
  if (isBrakeValvePart(line.materialName)) return "Brake / Valve"
  if (line.subEquipment?.trim()) return systemOf(line.subEquipment)
  return systemOf(line.category) ?? systemOf(line.subCategory) ?? systemOf(line.tier2)
}

const HARDWARE_PATTERN =
  /\b(bolts?|nuts?|washers?|studs?|screws?|split\s*pins?|cotter\s*pins?|circlips?|clips?|grease|o[\s-]?rings?)\b/i

function formatQuantity(quantity: number): string {
  return Number.isInteger(quantity) ? String(quantity) : quantity.toFixed(1)
}

export function spareItemText(item: SpareGroupItem): string {
  return item.quantity > 1 ? `${item.name} (x${formatQuantity(item.quantity)})` : item.name
}

/**
 * Keeps only Axle / Suspension / Brake / Valve lines and collapses them by
 * `(outwardDate, jobCardNo, system)`, so one repair with eight washers and
 * bolts reads as a single entry. Newest first.
 */
export function groupSpares(lines: readonly SpareLine[]): SparesGroup[] {
  const groups = new Map<
    string,
    { date: string; jobCardNo: string; system: SparesSystem; items: Map<string, number> }
  >()
  for (const line of lines) {
    const system = classifySpareSystem(line)
    if (!system) continue
    const jobCardNo = line.jobCardNo.trim()
    const key = `${line.outwardDate}|${jobCardNo}|${system}`
    let group = groups.get(key)
    if (!group) {
      group = { date: line.outwardDate, jobCardNo, system, items: new Map() }
      groups.set(key, group)
    }
    const name = line.materialName.trim() || "Unnamed part"
    group.items.set(name, (group.items.get(name) ?? 0) + line.quantity)
  }

  const result: SparesGroup[] = []
  for (const [key, group] of groups) {
    const items = [...group.items].map(([name, quantity]) => ({ name, quantity }))
    const primary = items.find((item) => !HARDWARE_PATTERN.test(item.name)) ?? items[0]
    if (!primary) continue
    result.push({
      key,
      date: group.date,
      jobCardNo: group.jobCardNo,
      system: group.system,
      primary,
      items: [primary, ...items.filter((item) => item !== primary)],
    })
  }
  return result.sort((a, b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key))
}

/** `OK` / `Failed` from a stored outcome string, when it says either. */
export function workshopResultOf(outcome: string | null): ContextWorkshopEvent["result"] {
  const text = (outcome ?? "").toUpperCase()
  if (/\bFAIL(ED)?\b/.test(text)) return "Failed"
  if (/\b(OK|COMPLETED)\b/.test(text)) return "OK"
  return null
}

/**
 * One event per `(date, label)`: a check logged both from the Workshop
 * Events page and as a statement event shows once, keeping the first
 * (callers pass technician-logged events first). Newest first.
 */
export function dedupeWorkshopEvents(events: readonly ContextWorkshopEvent[]): ContextWorkshopEvent[] {
  const seen = new Set<string>()
  const result: ContextWorkshopEvent[] = []
  for (const event of events) {
    const key = `${event.date}|${event.label}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push(event)
  }
  return result.sort((a, b) => b.date.localeCompare(a.date))
}

// ---------------------------------------------------------------------------
// Unified activity log
// ---------------------------------------------------------------------------

export type ActivityKind = "BASELINE_RESET" | "SWAP" | "WORKSHOP_EVENT" | "SPARES"

export type ActivityEntry = {
  key: string
  kind: ActivityKind
  date: string
  /** Null for vehicle-wide entries (workshop events, spares). */
  axleKey: TyreAxleKey | null
  /** Short headline, e.g. `Wheel Alignment` or `Suspension Spares`. */
  title: string
  /** One line for the log. */
  summary: string
  /** Compact text for the 30-day history milestone row. */
  milestone: string
  /** Extra lines (full spares list, outcome, notes). */
  detail: string[]
}

export const ACTIVITY_KIND_LABEL: Record<ActivityKind, string> = {
  BASELINE_RESET: "Baseline Reset",
  SWAP: "Swap",
  WORKSHOP_EVENT: "Workshop Event",
  SPARES: "Spares",
}

function baselineEntries(interventions: readonly ContextIntervention[]): ActivityEntry[] {
  return interventions.flatMap((row) => {
    if (row.status !== "RESOLVED" || row.baselineResetDate === null) return []
    const note = row.resolutionNote?.trim() || "Marked done"
    const axleLabel = axleLabelOf(row.axleKey)
    const by = row.resolvedBy?.trim() ? ` · by ${row.resolvedBy.trim()}` : ""
    return [
      {
        key: `reset-${row.id}`,
        kind: "BASELINE_RESET" as const,
        date: row.baselineResetDate,
        axleKey: row.axleKey,
        title: "Baseline Reset",
        summary: `${axleLabel} · ${note}${by}`,
        milestone: `Baseline Reset · ${formatShortDay(row.baselineResetDate)} · ${note}`,
        detail: [row.issueSummary],
      },
    ]
  })
}

function swapEntries(swaps: readonly SwapEvent[]): ActivityEntry[] {
  return swaps.map((swap) => {
    const arrow = swap.direction === "UP" ? "↑" : "↓"
    const summary = [
      `${swap.axleLabel} · P${swap.position} ${arrow} ${swap.prevAvg.toFixed(1)} → ${swap.currAvg.toFixed(1)} mm`,
      swap.visualId || null,
      swap.balancedAfter ? "axle stayed balanced" : "left axle imbalanced",
    ]
      .filter(Boolean)
      .join(" · ")
    return {
      key: `swap-${swap.axleKey}-${swap.position}-${swap.currDate}`,
      kind: "SWAP" as const,
      date: swap.movementDate,
      axleKey: swap.axleKey,
      title: "Swap",
      summary,
      milestone: `Swap · ${formatShortDay(swap.movementDate)} · P${swap.position}`,
      detail: [`${swap.movementType} logged ${formatShortDay(swap.movementDate)}, measured ${formatShortDay(swap.currDate)}`],
    }
  })
}

function workshopEntries(events: readonly ContextWorkshopEvent[]): ActivityEntry[] {
  return events.map((event) => {
    const withResult = event.result ? `${event.label} · ${event.result}` : event.label
    return {
      key: `event-${event.id}`,
      kind: "WORKSHOP_EVENT" as const,
      date: event.date,
      axleKey: null,
      title: event.label,
      summary: event.notes ? `${withResult} · ${event.notes}` : withResult,
      milestone: [event.label, formatShortDay(event.date), event.result === "Failed" ? "Failed" : null]
        .filter(Boolean)
        .join(" · "),
      detail: [event.outcome, event.notes].filter((line): line is string => Boolean(line)),
    }
  })
}

function sparesEntries(groups: readonly SparesGroup[]): ActivityEntry[] {
  return groups.map((group) => {
    const extra = group.items.length - 1
    const title = `${group.system} Spares`
    const plural = extra === 1 ? "item" : "items"
    return {
      key: `spares-${group.key}`,
      kind: "SPARES" as const,
      date: group.date,
      axleKey: null,
      title,
      summary: `${title} · ${spareItemText(group.primary)}${extra > 0 ? ` + ${extra} ${plural}` : ""}`,
      milestone: `${title} · ${formatShortDay(group.date)} · ${group.primary.name}${
        extra > 0 ? ` (+${extra} ${plural})` : ""
      }`,
      detail: [`Job card ${group.jobCardNo}`, ...group.items.map(spareItemText)],
    }
  })
}

const KIND_ORDER: Record<ActivityKind, number> = {
  BASELINE_RESET: 0,
  WORKSHOP_EVENT: 1,
  SPARES: 2,
  SWAP: 3,
}

/**
 * Merges baseline resets, swaps, workshop checks and grouped spares into one
 * newest-first timeline. Swaps are limited to the context window (`since`).
 */
export function buildVehicleActivityLog({
  context,
  swaps,
}: {
  context: Pick<TyreVehicleContext, "since" | "interventions" | "workshopEvents" | "spares">
  swaps: readonly SwapEvent[]
}): ActivityEntry[] {
  const entries = [
    ...baselineEntries(context.interventions),
    ...swapEntries(swaps.filter((swap) => swap.movementDate >= context.since)),
    ...workshopEntries(context.workshopEvents),
    ...sparesEntries(context.spares),
  ]
  return entries.sort(
    (a, b) =>
      b.date.localeCompare(a.date) ||
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
      a.key.localeCompare(b.key)
  )
}

export type ActivityScope = "ALL" | "AXLE"

/** `AXLE`: only the selected axle's baseline resets and swaps. */
export function filterActivityLog(
  entries: readonly ActivityEntry[],
  scope: ActivityScope,
  axleKey: TyreAxleKey | null
): ActivityEntry[] {
  if (scope === "ALL") return [...entries]
  return entries.filter((entry) => entry.axleKey !== null && entry.axleKey === axleKey)
}

// ---------------------------------------------------------------------------
// 30-day history milestones
// ---------------------------------------------------------------------------

/**
 * Slots milestone entries between the newest-first inspection rows.
 * `result[i]` holds the milestones drawn directly above row `i`: dated on or
 * after that row's inspection and before the next newer one, so the readings
 * above a milestone were taken after it. Only baseline resets on `axleKey`
 * and vehicle-wide workshop events / spares dated on or after the oldest row
 * are kept. Anything newer than the newest reading (e.g. a repair logged after
 * the last inspection) lands in `result[0]`, above the newest row.
 */
export function placeMilestones(
  rowDatesNewestFirst: readonly string[],
  entries: readonly ActivityEntry[],
  axleKey: TyreAxleKey
): ActivityEntry[][] {
  const slots: ActivityEntry[][] = rowDatesNewestFirst.map(() => [])
  const oldest = rowDatesNewestFirst.at(-1)
  if (oldest === undefined) return slots

  for (const entry of entries) {
    if (!isAxleMilestone(entry, axleKey) || entry.date < oldest) continue
    const index = rowDatesNewestFirst.findIndex((date) => date <= entry.date)
    slots[index]?.push(entry)
  }
  for (const slot of slots) slot.sort((a, b) => b.date.localeCompare(a.date))
  return slots
}

/** Baseline resets on `axleKey`, plus vehicle-wide workshop events and spares. */
function isAxleMilestone(entry: ActivityEntry, axleKey: TyreAxleKey): boolean {
  return (
    (entry.kind === "BASELINE_RESET" && entry.axleKey === axleKey) ||
    entry.kind === "WORKSHOP_EVENT" ||
    entry.kind === "SPARES"
  )
}

/**
 * Milestones dated strictly before the oldest row of the 30-day history table
 * (the context window reaches back further), newest-first, for the
 * "Earlier (31–90d)" strip. Empty when the table has no rows.
 */
export function earlierMilestones(
  oldestDisplayedDate: string | null,
  entries: readonly ActivityEntry[],
  axleKey: TyreAxleKey
): ActivityEntry[] {
  if (oldestDisplayedDate === null) return []
  return entries
    .filter((entry) => entry.date < oldestDisplayedDate && isAxleMilestone(entry, axleKey))
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
        a.key.localeCompare(b.key)
    )
}
