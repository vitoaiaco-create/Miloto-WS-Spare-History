import type { CellValue } from "exceljs"

import {
  MM_MAX,
  MM_MIN,
  assetTypeOfFleet,
  normalizeTyreFleetId,
  type TyreAnomalyType,
  type TyreAssetType,
  type TyreAxleConfig,
} from "./constants"

// Native Excel parsers for the two tyre workbooks:
//
// 1. The director's monthly `mm File (.xlsx)` (sheets `Truck Entries` and
//    `Trailer Entries`, columns A..AK only).
// 2. `Consolidated tyre movements.xlsx` (sheet `Daily tyre movement updates`).
//
// Parsing is split in two layers so it is fully unit-testable:
// - `readWorkbookGrids` (ExcelJS, runs in the browser) turns a workbook into
//   plain `SheetGrid`s of primitive cell values.
// - `parseMmSheets` / `parseMovementSheets` are pure functions over grids.
//
// Columns are located by their header text, never by fixed letters, so a
// re-ordered column in next month's file does not shift every reading.

export type CellPrimitive = string | number | boolean | Date | null

export type SheetRow = {
  /** 1-based Excel row number (for anomaly reports). */
  rowNumber: number
  /** `cells[0]` is column A. */
  cells: CellPrimitive[]
}

export type SheetGrid = { name: string; rows: SheetRow[] }

/** The mm File keeps its data in A..AK; everything to the right is noise. */
export const MM_FILE_MAX_COLUMNS = 37
export const MOVEMENTS_MAX_COLUMNS = 40

// ---------------------------------------------------------------------------
// Cell helpers
// ---------------------------------------------------------------------------

export function toCellPrimitive(value: CellValue | undefined): CellPrimitive {
  if (value === null || value === undefined) return null
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value
  }
  if (value instanceof Date) return value
  if ("richText" in value) {
    return value.richText.map((part) => part.text).join("")
  }
  if ("formula" in value || "sharedFormula" in value) {
    const result = value.result
    if (result === undefined || result === null) return null
    if (typeof result === "object" && !(result instanceof Date)) return null
    return result
  }
  if ("hyperlink" in value) return value.text
  return null
}

function cellText(value: CellPrimitive | undefined): string {
  if (value === null || value === undefined) return ""
  if (value instanceof Date) return value.toISOString()
  return String(value).trim()
}

/** Lowercase, single-spaced, trailing `.`/`:` dropped: `"Fleet No."` -> `"fleet no"`. */
export function normalizeHeader(value: CellPrimitive | undefined): string {
  return cellText(value)
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.:]+$/, "")
    .trim()
}

function compactHeader(value: CellPrimitive | undefined): string {
  return normalizeHeader(value).replace(/[\s_\-./()]/g, "")
}

// ---------------------------------------------------------------------------
// Strict dates (never ambiguous US MM/DD parsing)
// ---------------------------------------------------------------------------

export type StrictDateResult =
  | { kind: "blank" }
  | { kind: "ok"; iso: string; date: Date }
  | { kind: "invalid"; raw: string }

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
}

/** Excel serials accepted as dates: 1982-02-17 .. 2119-01-10. */
const SERIAL_MIN = 30000
const SERIAL_MAX = 80000
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30)
const DAY_MS = 86_400_000

function pad2(value: number): string {
  return String(value).padStart(2, "0")
}

export function isoOfUtcDate(date: Date): string {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`
}

function buildUtc(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0
): Date | null {
  if (year < 2000 || year > 2100) return null
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  if (hour > 23 || minute > 59 || second > 59) return null
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second))
  // Round-trip guard rejects 31.02.2026 and friends.
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null
  }
  return date
}

function okDate(date: Date): StrictDateResult {
  return { kind: "ok", iso: isoOfUtcDate(date), date }
}

function fromSerial(serial: number): Date | null {
  if (!Number.isFinite(serial) || serial < SERIAL_MIN || serial > SERIAL_MAX) {
    return null
  }
  // Keep the time of day (movements), rounded to the second.
  const ms = Math.round((serial * DAY_MS) / 1000) * 1000
  return new Date(EXCEL_EPOCH_MS + ms)
}

const DMY_RE =
  /^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
const ISO_RE =
  /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?Z?)?$/
const NAMED_RE =
  /^(\d{1,2})[ -]([A-Za-z]{3,9})[ -](\d{4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/

function intOrZero(value: string | undefined): number {
  return value ? Number(value) : 0
}

/**
 * Accepts `DD.MM.YYYY`, `DD/MM/YYYY`, `DD-MM-YYYY`, `YYYY-MM-DD`, `02 Nov 2026`
 * (optionally followed by a time), real Excel date cells and Excel serial
 * numbers. Anything else, e.g. the float `27.202`, is `invalid`.
 */
export function parseStrictDate(value: CellPrimitive | undefined): StrictDateResult {
  if (value === null || value === undefined) return { kind: "blank" }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return { kind: "invalid", raw: "Invalid Date" }
    const year = value.getUTCFullYear()
    if (year < 2000 || year > 2100) {
      return { kind: "invalid", raw: value.toISOString() }
    }
    return okDate(value)
  }
  if (typeof value === "boolean") return { kind: "invalid", raw: String(value) }
  if (typeof value === "number") {
    const date = fromSerial(value)
    return date ? okDate(date) : { kind: "invalid", raw: String(value) }
  }

  const text = value.trim()
  if (text === "") return { kind: "blank" }

  const dmy = DMY_RE.exec(text)
  if (dmy) {
    const rawYear = Number(dmy[3])
    const year = dmy[3].length === 2 ? 2000 + rawYear : rawYear
    const date = buildUtc(
      year,
      Number(dmy[2]),
      Number(dmy[1]),
      intOrZero(dmy[4]),
      intOrZero(dmy[5]),
      intOrZero(dmy[6])
    )
    return date ? okDate(date) : { kind: "invalid", raw: text }
  }

  const iso = ISO_RE.exec(text)
  if (iso) {
    const date = buildUtc(
      Number(iso[1]),
      Number(iso[2]),
      Number(iso[3]),
      intOrZero(iso[4]),
      intOrZero(iso[5]),
      intOrZero(iso[6])
    )
    return date ? okDate(date) : { kind: "invalid", raw: text }
  }

  const named = NAMED_RE.exec(text)
  if (named) {
    const month = MONTHS[named[2].slice(0, 3).toLowerCase()]
    const date = month
      ? buildUtc(
          Number(named[3]),
          month,
          Number(named[1]),
          intOrZero(named[4]),
          intOrZero(named[5]),
          intOrZero(named[6])
        )
      : null
    return date ? okDate(date) : { kind: "invalid", raw: text }
  }

  // A pure number typed as text: only an in-range Excel serial counts.
  if (/^\d+(\.\d+)?$/.test(text)) {
    const date = fromSerial(Number(text))
    return date ? okDate(date) : { kind: "invalid", raw: text }
  }

  return { kind: "invalid", raw: text }
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

export type MmCellResult =
  | { kind: "blank" }
  | { kind: "ok"; value: number }
  | { kind: "impossible"; value: number; raw: string }

/**
 * A tread-depth cell. Text that is not a number (`-`, `N/A`) counts as blank;
 * a number outside 0..25 mm is `impossible` and gets quarantined.
 */
export function parseMmCell(value: CellPrimitive | undefined): MmCellResult {
  const parsed = parseLooseNumber(value)
  if (parsed === null) return { kind: "blank" }
  if (parsed < MM_MIN || parsed > MM_MAX) {
    return { kind: "impossible", value: parsed, raw: cellText(value ?? null) }
  }
  return { kind: "ok", value: parsed }
}

/** `10.4`, `"10.4 mm"`, `"10,4"` -> 10.4; blank / non-numeric -> null. */
export function parseLooseNumber(value: CellPrimitive | undefined): number | null {
  if (value === null || value === undefined) return null
  if (typeof value === "number") return Number.isFinite(value) ? value : null
  if (typeof value === "boolean" || value instanceof Date) return null
  const match = /^(-?\d+(?:[.,]\d+)?)\s*(?:mm)?$/i.exec(value.trim())
  if (!match) return null
  return Number(match[1].replace(",", "."))
}

/** `"10.4 mm"` -> 10.4 (null when missing or outside the 0..25 mm gate). */
export function parseTdm(value: CellPrimitive | undefined): number | null {
  const parsed = parseLooseNumber(value)
  if (parsed === null || parsed < MM_MIN || parsed > MM_MAX) return null
  return parsed
}

function parseKm(value: CellPrimitive | undefined): number | null {
  if (value === null || value === undefined) return null
  const text =
    typeof value === "number" ? String(value) : cellText(value).replace(/[\s,]/g, "")
  if (!/^\d+(\.\d+)?$/.test(text)) return null
  const km = Math.round(Number(text))
  return km > 0 && km < 100_000_000 ? km : null
}

function optionalText(value: CellPrimitive | undefined): string | null {
  const text = cellText(value ?? null)
  return text === "" ? null : text
}

// ---------------------------------------------------------------------------
// mm File parser
// ---------------------------------------------------------------------------

export type ParsedMmReading = {
  fleetId: string
  assetType: TyreAssetType
  vehicleType: string
  axleConfig: TyreAxleConfig
  bushesType: string | null
  inspectionDate: string
  position: number
  mmIn: number
  mmOut: number
  km: number | null
  driver: string | null
  rowNumber: number
}

export type ParsedAnomaly = {
  fleetId: string
  assetType: TyreAssetType
  rowNumber: number
  anomalyType: TyreAnomalyType
  rawValue: string
  details: string
}

export type MmParseResult = {
  readings: ParsedMmReading[]
  anomalies: ParsedAnomaly[]
  /** `mm` rows read from the entry sheets. */
  rowsRead: number
  /** `mm` rows that produced no reading (quarantined date, blank, ...). */
  rowsSkipped: number
  maxRecordDate: string | null
  warnings: string[]
}

type PositionColumns = { inCol: number | null; outCol: number | null; combinedCol: number | null }

type MmLayout = {
  headerIndex: number
  fleetCol: number
  rowTypeCol: number
  dateCol: number
  vehicleTypeCol: number | null
  bushesCol: number | null
  kmCol: number | null
  driverCol: number | null
  positions: Map<number, PositionColumns>
}

const FLEET_HEADERS = new Set([
  "fleet",
  "fleetno",
  "fleetid",
  "fleetnumber",
  "fleetnum",
  "unit",
  "unitno",
  "truck",
  "truckno",
  "trailer",
  "trailerno",
  "asset",
  "assetno",
  "horse",
  "horseno",
])
const VEHICLE_TYPE_HEADERS = new Set(["vehicletype", "type", "vehicle", "make", "model", "trailertype", "trucktype"])
const BUSHES_HEADERS = new Set(["bushes", "bush", "bushestype", "bushtype"])
const ROW_TYPE_HEADERS = new Set(["rowtype"])
const DATE_HEADERS = new Set(["date", "inspectiondate", "checkdate", "datechecked"])
const KM_HEADERS = new Set(["km", "kms", "odometer", "odo", "mileage", "kmreading"])
const DRIVER_HEADERS = new Set(["driver", "drivername", "drivers"])

function findColumn(cells: readonly CellPrimitive[], names: ReadonlySet<string>): number | null {
  for (let c = 0; c < cells.length; c++) {
    if (names.has(compactHeader(cells[c]))) return c
  }
  return null
}

const POSITION_SIDE_RE =
  /^(?:p|pos|position)?\s*0*(\d{1,2})\s*[-_/ ]*\s*(in|out|inner|outer)$/
const POSITION_ONLY_RE = /^(?:p|pos|position)\s*0*(\d{1,2})$/
const NUMBER_ONLY_RE = /^0*(\d{1,2})$/

function sideOf(value: CellPrimitive | undefined): "in" | "out" | null {
  const header = normalizeHeader(value)
  if (header === "in" || header === "inner" || header === "i") return "in"
  if (header === "out" || header === "outer" || header === "o") return "out"
  return null
}

function positionEntry(map: Map<number, PositionColumns>, position: number): PositionColumns {
  const existing = map.get(position)
  if (existing) return existing
  const entry: PositionColumns = { inCol: null, outCol: null, combinedCol: null }
  map.set(position, entry)
  return entry
}

/** Reads position columns from a header row plus an optional IN/OUT sub-row. */
function detectPositions(
  top: readonly CellPrimitive[],
  bottom: readonly CellPrimitive[] | null
): Map<number, PositionColumns> {
  const map = new Map<number, PositionColumns>()
  let carried: number | null = null
  for (let c = 0; c < MM_FILE_MAX_COLUMNS; c++) {
    const header = normalizeHeader(top[c])
    const sub = bottom ? sideOf(bottom[c]) : null

    const sided = POSITION_SIDE_RE.exec(header)
    if (sided) {
      const entry = positionEntry(map, Number(sided[1]))
      if (sided[2].startsWith("in")) entry.inCol = c
      else entry.outCol = c
      carried = null
      continue
    }

    const positionOnly =
      POSITION_ONLY_RE.exec(header) ?? (sub ? NUMBER_ONLY_RE.exec(header) : null)
    if (positionOnly) {
      carried = Number(positionOnly[1])
      const entry = positionEntry(map, carried)
      if (sub === "in") entry.inCol = c
      else if (sub === "out") entry.outCol = c
      else entry.combinedCol = c
      continue
    }

    if (header === "" && carried !== null && sub) {
      const entry = positionEntry(map, carried)
      if (sub === "in") entry.inCol = c
      else entry.outCol = c
      continue
    }

    if (header !== "") carried = null
  }
  // A position with separate IN/OUT columns never uses the merged one.
  for (const entry of map.values()) {
    if (entry.inCol !== null || entry.outCol !== null) entry.combinedCol = null
  }
  return map
}

function sidedCount(map: Map<number, PositionColumns>): number {
  let count = 0
  for (const entry of map.values()) {
    if (entry.inCol !== null && entry.outCol !== null) count += 2
    else if (entry.combinedCol !== null) count += 1
  }
  return count
}

function detectMmLayout(grid: SheetGrid): MmLayout | null {
  const scan = Math.min(grid.rows.length, 40)
  for (let i = 0; i < scan; i++) {
    const cells = grid.rows[i].cells
    const rowTypeCol = findColumn(cells, ROW_TYPE_HEADERS)
    if (rowTypeCol === null) continue
    const fleetCol = findColumn(cells, FLEET_HEADERS)
    const dateCol = findColumn(cells, DATE_HEADERS)
    if (fleetCol === null || dateCol === null) continue

    const above = i > 0 ? grid.rows[i - 1].cells : null
    const below = i + 1 < grid.rows.length ? grid.rows[i + 1].cells : null
    const candidates = [
      detectPositions(cells, below),
      detectPositions(cells, null),
      above ? detectPositions(above, cells) : new Map<number, PositionColumns>(),
    ]
    const positions = candidates.reduce((best, next) =>
      sidedCount(next) > sidedCount(best) ? next : best
    )

    return {
      headerIndex: i,
      fleetCol,
      rowTypeCol,
      dateCol,
      vehicleTypeCol: findColumn(cells, VEHICLE_TYPE_HEADERS),
      bushesCol: findColumn(cells, BUSHES_HEADERS),
      kmCol: findColumn(cells, KM_HEADERS),
      driverCol: findColumn(cells, DRIVER_HEADERS),
      positions,
    }
  }
  return null
}

function sheetAssetType(name: string): TyreAssetType | null {
  const compact = name.toLowerCase().replace(/\s+/g, " ")
  if (!compact.includes("entr")) return null
  if (compact.includes("trailer")) return "TRAILER"
  if (compact.includes("truck")) return "TRUCK"
  return null
}

type RawSide = { kind: "blank" } | { kind: "ok"; value: number } | { kind: "impossible"; raw: string }

function readSides(cells: readonly CellPrimitive[], columns: PositionColumns): [RawSide, RawSide] {
  const side = (col: number | null): RawSide => {
    if (col === null) return { kind: "blank" }
    const parsed = parseMmCell(cells[col])
    return parsed.kind === "impossible" ? { kind: "impossible", raw: parsed.raw } : parsed
  }
  if (columns.combinedCol !== null) {
    const text = cellText(cells[columns.combinedCol] ?? null)
    const parts = /^(\S+)\s*[/|]\s*(\S+)$/.exec(text)
    if (!parts) return [{ kind: "blank" }, { kind: "blank" }]
    const parse = (raw: string): RawSide => {
      const parsed = parseMmCell(raw)
      return parsed.kind === "impossible" ? { kind: "impossible", raw: parsed.raw } : parsed
    }
    return [parse(parts[1]), parse(parts[2])]
  }
  return [side(columns.inCol), side(columns.outCol)]
}

type PendingReading = Omit<ParsedMmReading, "axleConfig">

export function parseMmSheets(sheets: readonly SheetGrid[]): MmParseResult {
  const warnings: string[] = []
  const anomalies: ParsedAnomaly[] = []
  // Same-day duplicates: the LAST row in the sheet wins.
  const byKey = new Map<string, PendingReading>()
  let rowsRead = 0
  let rowsSkipped = 0
  let sawEntrySheet = false

  for (const sheet of sheets) {
    const assetType = sheetAssetType(sheet.name)
    if (!assetType) continue
    sawEntrySheet = true
    const layout = detectMmLayout(sheet)
    if (!layout) {
      warnings.push(`${sheet.name}: could not find the RowType / Fleet / DATE header row.`)
      continue
    }
    if (layout.positions.size === 0) {
      warnings.push(`${sheet.name}: no P1..P22 IN/OUT columns were recognised.`)
      continue
    }

    // Trailer sheets that number positions 1..12 are shifted to 11..22.
    const maxPosition = Math.max(...layout.positions.keys())
    const offset = assetType === "TRAILER" && maxPosition <= 12 ? 10 : 0
    const validRange: [number, number] = assetType === "TRUCK" ? [1, 10] : [11, 22]

    let lastFleet = ""
    let lastVehicleType = ""
    let lastBushes: string | null = null

    for (let i = layout.headerIndex + 1; i < sheet.rows.length; i++) {
      const row = sheet.rows[i]
      const cells = row.cells
      const fleetText = normalizeTyreFleetId(cellText(cells[layout.fleetCol] ?? null))
      const vehicleType =
        layout.vehicleTypeCol === null ? "" : cellText(cells[layout.vehicleTypeCol] ?? null)
      const bushes =
        layout.bushesCol === null ? null : optionalText(cells[layout.bushesCol])
      if (fleetText !== "") {
        if (fleetText !== lastFleet) {
          lastVehicleType = ""
          lastBushes = null
        }
        lastFleet = fleetText
      }
      if (vehicleType !== "") lastVehicleType = vehicleType
      if (bushes !== null) lastBushes = bushes

      const rowType = cellText(cells[layout.rowTypeCol] ?? null).toLowerCase()
      if (rowType !== "mm") continue
      rowsRead++

      const fleetId = fleetText || lastFleet
      const sides: { position: number; values: [RawSide, RawSide] }[] = []
      for (const [rawPosition, columns] of layout.positions) {
        const position = rawPosition + offset
        if (position < validRange[0] || position > validRange[1]) continue
        sides.push({ position, values: readSides(cells, columns) })
      }
      const hasAnyMm = sides.some(
        (entry) => entry.values[0].kind !== "blank" || entry.values[1].kind !== "blank"
      )

      if (fleetId === "") {
        rowsSkipped++
        continue
      }

      const dateCell = cells[layout.dateCol]
      const date = parseStrictDate(dateCell)
      if (date.kind === "blank") {
        rowsSkipped++
        if (hasAnyMm) {
          anomalies.push({
            fleetId,
            assetType,
            rowNumber: row.rowNumber,
            anomalyType: "INVALID_DATE",
            rawValue: "",
            details: `${sheet.name} row ${row.rowNumber}: mm readings recorded with a blank DATE.`,
          })
        }
        continue
      }
      if (date.kind === "invalid") {
        rowsSkipped++
        anomalies.push({
          fleetId,
          assetType,
          rowNumber: row.rowNumber,
          anomalyType: "INVALID_DATE",
          rawValue: date.raw,
          details: `${sheet.name} row ${row.rowNumber}: DATE "${date.raw}" is not a valid DD.MM.YYYY date.`,
        })
        continue
      }

      let produced = 0
      for (const { position, values } of sides) {
        const [inSide, outSide] = values
        if (inSide.kind === "impossible" || outSide.kind === "impossible") {
          const raw = [
            inSide.kind === "impossible" ? `IN=${inSide.raw}` : null,
            outSide.kind === "impossible" ? `OUT=${outSide.raw}` : null,
          ]
            .filter(Boolean)
            .join(" ")
          anomalies.push({
            fleetId,
            assetType,
            rowNumber: row.rowNumber,
            anomalyType: "IMPOSSIBLE_MM",
            rawValue: `P${position} ${raw}`,
            details: `${sheet.name} row ${row.rowNumber} (${date.iso}): P${position} ${raw} mm is outside ${MM_MIN}-${MM_MAX} mm.`,
          })
          continue
        }
        if (inSide.kind !== "ok" || outSide.kind !== "ok") continue
        byKey.set(`${fleetId}|${date.iso}|${position}`, {
          fleetId,
          assetType,
          vehicleType: lastVehicleType,
          bushesType: lastBushes,
          inspectionDate: date.iso,
          position,
          mmIn: inSide.value,
          mmOut: outSide.value,
          km: layout.kmCol === null ? null : parseKm(cells[layout.kmCol]),
          driver: layout.driverCol === null ? null : optionalText(cells[layout.driverCol]),
          rowNumber: row.rowNumber,
        })
        produced++
      }
      if (produced === 0) rowsSkipped++
    }
  }

  if (!sawEntrySheet) {
    warnings.push("No 'Truck Entries' or 'Trailer Entries' sheet was found in this workbook.")
  }

  const pending = [...byKey.values()]
  const configs = detectAxleConfigs(pending)
  const readings: ParsedMmReading[] = pending.map((reading) => ({
    ...reading,
    axleConfig: configs.get(reading.fleetId) ?? "TRUCK_10",
  }))

  let maxRecordDate: string | null = null
  for (const reading of readings) {
    if (maxRecordDate === null || reading.inspectionDate > maxRecordDate) {
      maxRecordDate = reading.inspectionDate
    }
  }

  return { readings, anomalies, rowsRead, rowsSkipped, maxRecordDate, warnings }
}

/**
 * Trucks are always `TRUCK_10`. A trailer is `TRAILER_12` when ANY of
 * P17..P22 carries a valid reading, otherwise `TRAILER_6` (the free-text
 * `S Trailer` / `D Trailer` label is not trusted).
 */
export function detectAxleConfigs(
  readings: readonly Pick<ParsedMmReading, "fleetId" | "assetType" | "position">[]
): Map<string, TyreAxleConfig> {
  const configs = new Map<string, TyreAxleConfig>()
  for (const reading of readings) {
    if (reading.assetType === "TRUCK") {
      configs.set(reading.fleetId, "TRUCK_10")
      continue
    }
    if (reading.position >= 17) configs.set(reading.fleetId, "TRAILER_12")
    else if (!configs.has(reading.fleetId)) configs.set(reading.fleetId, "TRAILER_6")
  }
  return configs
}

// ---------------------------------------------------------------------------
// Tyre movements parser
// ---------------------------------------------------------------------------

export type ParsedMovement = {
  /** Wall-clock time stored as UTC (the workbook has no timezone). */
  movementAt: Date
  movementType: string
  fromFleet: string | null
  fromPosition: number | null
  toFleet: string | null
  toPosition: number | null
  visualId: string
  brand: string | null
  tyreSize: string | null
  tyrePattern: string | null
  tdmInner: number | null
  tdmOuter: number | null
}

export type MovementParseResult = {
  movements: ParsedMovement[]
  rowsRead: number
  rowsSkipped: number
  maxRecordDate: string | null
  warnings: string[]
}

/** pandas-style de-duplication: the second `fleet no` becomes `fleet no.1`. */
export function dedupeHeaders(headers: readonly string[]): string[] {
  const seen = new Map<string, number>()
  return headers.map((header) => {
    if (header === "") return ""
    const count = seen.get(header) ?? 0
    seen.set(header, count + 1)
    return count === 0 ? header : `${header}.${count}`
  })
}

const MOVEMENT_DATE_HEADERS = [
  "date",
  "movement date",
  "date time",
  "datetime",
  "date/time",
  "date & time",
  "movement at",
  "timestamp",
  "transaction date",
  // Real `Daily tyre movement updates` sheet: column B `Movement` holds the
  // timestamp (e.g. `2026-11-02 11:00:36`); the type is in `Movement Type`.
  "movement",
]
const MOVEMENT_TIME_HEADERS = ["time", "movement time"]
const MOVEMENT_TYPE_HEADERS = [
  "movement type",
  "type",
  "action",
  "transaction type",
  "event",
  "movement description",
]
const VISUAL_HEADERS = [
  "visual id",
  "visual no",
  "visual number",
  "visual",
  "tyre no",
  "tyre number",
  "tyre id",
  "tyre serial",
  "serial no",
  "serial number",
]
const BRAND_HEADERS = ["brand", "tyre brand", "make"]
const SIZE_HEADERS = ["tyre size", "size"]
const PATTERN_HEADERS = ["tyre pattern", "pattern"]
const TDM_INNER_HEADERS = ["tdm inner", "tdm in", "inner tdm", "tdm (inner)"]
const TDM_OUTER_HEADERS = ["tdm outer", "tdm out", "outer tdm", "tdm (outer)"]
const FROM_FLEET_HEADERS = ["fleet no", "from fleet", "from fleet no", "fleet no (from)"]
const TO_FLEET_HEADERS = ["fleet no.1", "to fleet", "to fleet no", "fleet no (to)"]
const FROM_POSITION_HEADERS = ["from position", "from pos", "position (from)"]
const TO_POSITION_HEADERS = ["to position", "to pos", "position (to)"]
// Raw TyreExplor exports carry `Moved From` / `Moved To` cells such as
// `BCF4193 / MT17 / 8` (registration / fleet / position) instead of separate
// Fleet No + Position columns.
const FROM_LOCATION_HEADERS = ["moved from", "from location", "location from"]
const TO_LOCATION_HEADERS = ["moved to", "to location", "location to"]

function isPositionHeader(header: string): boolean {
  return /^(?:tyre |wheel )?(?:position|pos)(?: no)?(?:\.\d+)?$/.test(header)
}

function indexOfAny(headers: readonly string[], names: readonly string[]): number | null {
  for (const name of names) {
    const index = headers.indexOf(name)
    if (index >= 0) return index
  }
  return null
}

type MovementLayout = {
  headerIndex: number
  date: number
  time: number | null
  type: number | null
  fromFleet: number | null
  toFleet: number | null
  fromPosition: number | null
  toPosition: number | null
  fromLocation: number | null
  toLocation: number | null
  visual: number
  brand: number | null
  size: number | null
  pattern: number | null
  tdmInner: number | null
  tdmOuter: number | null
}

function detectMovementLayout(grid: SheetGrid): MovementLayout | null {
  const scan = Math.min(grid.rows.length, 20)
  for (let i = 0; i < scan; i++) {
    const headers = dedupeHeaders(
      grid.rows[i].cells.slice(0, MOVEMENTS_MAX_COLUMNS).map((cell) => normalizeHeader(cell))
    )
    const date = indexOfAny(headers, MOVEMENT_DATE_HEADERS)
    const visual = indexOfAny(headers, VISUAL_HEADERS)
    const fromFleet = indexOfAny(headers, FROM_FLEET_HEADERS)
    const toFleet = indexOfAny(headers, TO_FLEET_HEADERS)
    const fromLocation = indexOfAny(headers, FROM_LOCATION_HEADERS)
    const toLocation = indexOfAny(headers, TO_LOCATION_HEADERS)
    const hasFleetSource =
      fromFleet !== null || toFleet !== null || fromLocation !== null || toLocation !== null
    if (date === null || visual === null || !hasFleetSource) {
      continue
    }

    const firstPositionAfter = (start: number | null, end: number | null) => {
      if (start === null) return null
      for (let c = start + 1; c < headers.length; c++) {
        if (end !== null && end > start && c >= end) break
        if (isPositionHeader(headers[c])) return c
      }
      return null
    }

    return {
      headerIndex: i,
      date,
      time: indexOfAny(headers, MOVEMENT_TIME_HEADERS),
      type: indexOfAny(headers, MOVEMENT_TYPE_HEADERS),
      fromFleet,
      toFleet,
      fromPosition:
        indexOfAny(headers, FROM_POSITION_HEADERS) ?? firstPositionAfter(fromFleet, toFleet),
      toPosition: indexOfAny(headers, TO_POSITION_HEADERS) ?? firstPositionAfter(toFleet, null),
      fromLocation,
      toLocation,
      visual,
      brand: indexOfAny(headers, BRAND_HEADERS),
      size: indexOfAny(headers, SIZE_HEADERS),
      pattern: indexOfAny(headers, PATTERN_HEADERS),
      tdmInner: indexOfAny(headers, TDM_INNER_HEADERS),
      tdmOuter: indexOfAny(headers, TDM_OUTER_HEADERS),
    }
  }
  return null
}

/**
 * Numeric wheel positions only (`1..10` for `MTL` trucks, `1..12` for `MT`
 * trailers). Spare / storage slots such as `S1`, `B2` or `T2` map to null.
 */
export function parseMovementPosition(
  value: CellPrimitive | undefined,
  fleetId: string | null
): number | null {
  if (value === null || value === undefined || fleetId === null) return null
  const text = typeof value === "number" ? String(value) : cellText(value)
  if (!/^\d{1,2}(\.0+)?$/.test(text)) return null
  const position = Number(text)
  const max = assetTypeOfFleet(fleetId) === "TRUCK" ? 10 : 12
  return position >= 1 && position <= max ? position : null
}

function fleetOrNull(value: CellPrimitive | undefined): string | null {
  const id = normalizeTyreFleetId(cellText(value ?? null))
  return id === "" ? null : id
}

export type MovementLocation = {
  fleet: string | null
  position: number | null
}

const MOVEMENT_FLEET_RE = /^MT/

/**
 * A raw TyreExplor `Moved From` / `Moved To` cell: `BCF4193 / MT17 / 8`
 * (registration / fleet / position) or `MT17 / 8`. The fleet is the `MT..`
 * segment (else the middle one of three, else the first) and the position is
 * the segment after it. A cell without `/` (e.g. `Tyre Store`) is a plain
 * location with no wheel position.
 */
export function parseMovementLocation(value: CellPrimitive | undefined): MovementLocation {
  const text = cellText(value ?? null)
  if (text === "") return { fleet: null, position: null }
  if (!text.includes("/")) return { fleet: fleetOrNull(text), position: null }

  const parts = text
    .split("/")
    .map((part) => normalizeTyreFleetId(part))
    .filter((part) => part !== "")
  if (parts.length === 0) return { fleet: null, position: null }

  let fleetIndex = parts.findIndex((part) => MOVEMENT_FLEET_RE.test(part))
  if (fleetIndex < 0) fleetIndex = parts.length >= 3 ? 1 : 0
  const fleet = parts[fleetIndex]
  const positionText = parts[fleetIndex + 1]
  return {
    fleet,
    position: positionText === undefined ? null : parseMovementPosition(positionText, fleet),
  }
}

function timeOfDayMs(value: CellPrimitive | undefined): number {
  if (value instanceof Date) {
    return (
      (value.getUTCHours() * 3600 + value.getUTCMinutes() * 60 + value.getUTCSeconds()) * 1000
    )
  }
  if (typeof value === "number" && value >= 0 && value < 1) {
    return Math.round(value * DAY_MS)
  }
  if (typeof value === "string") {
    const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim())
    if (match) {
      return (Number(match[1]) * 3600 + Number(match[2]) * 60 + intOrZero(match[3])) * 1000
    }
  }
  return 0
}

export function movementKey(movement: ParsedMovement): string {
  return [
    movement.movementAt.toISOString(),
    movement.visualId,
    movement.movementType,
    movement.toFleet ?? "",
    movement.toPosition ?? "",
    movement.fromFleet ?? "",
    movement.fromPosition ?? "",
  ].join("|")
}

function findMovementSheet(sheets: readonly SheetGrid[]): SheetGrid | null {
  const named = sheets.find((sheet) =>
    sheet.name.toLowerCase().includes("daily tyre movement")
  )
  if (named) return named
  const movement = sheets.find((sheet) => sheet.name.toLowerCase().includes("movement"))
  if (movement) return movement
  // Raw TyreExplor exports keep the default sheet name (e.g. `Sheet1`).
  return sheets.find((sheet) => detectMovementLayout(sheet) !== null) ?? null
}

export function parseMovementSheets(sheets: readonly SheetGrid[]): MovementParseResult {
  const warnings: string[] = []
  const sheet = findMovementSheet(sheets)
  if (!sheet) {
    return {
      movements: [],
      rowsRead: 0,
      rowsSkipped: 0,
      maxRecordDate: null,
      warnings: [
        "No 'Daily tyre movement updates' sheet or TyreExplor movement export was found in this workbook.",
      ],
    }
  }
  const layout = detectMovementLayout(sheet)
  if (!layout) {
    return {
      movements: [],
      rowsRead: 0,
      rowsSkipped: 0,
      maxRecordDate: null,
      warnings: [`${sheet.name}: could not find the Date / Fleet No (or Moved From / Moved To) / Visual ID header row.`,
      ],
    }
  }

  const byKey = new Map<string, ParsedMovement>()
  let rowsRead = 0
  let rowsSkipped = 0
  let maxRecordDate: string | null = null

  for (let i = layout.headerIndex + 1; i < sheet.rows.length; i++) {
    const cells = sheet.rows[i].cells
    if (cells.every((cell) => cellText(cell ?? null) === "")) continue
    rowsRead++

    const visualId = cellText(cells[layout.visual] ?? null).toUpperCase()
    const date = parseStrictDate(cells[layout.date])
    if (visualId === "" || date.kind !== "ok") {
      rowsSkipped++
      continue
    }
    // A separate Time column only applies when the Date cell has no time.
    const isMidnight = date.date.getTime() % DAY_MS === 0
    const movementAt =
      layout.time !== null && isMidnight
        ? new Date(date.date.getTime() + timeOfDayMs(cells[layout.time]))
        : date.date

    const fromLocation =
      layout.fromLocation === null ? null : parseMovementLocation(cells[layout.fromLocation])
    const toLocation =
      layout.toLocation === null ? null : parseMovementLocation(cells[layout.toLocation])
    // Explicit Fleet No / Position columns win; `Moved From` / `Moved To` fill gaps.
    const fromFleet =
      (layout.fromFleet === null ? null : fleetOrNull(cells[layout.fromFleet])) ??
      fromLocation?.fleet ??
      null
    const toFleet =
      (layout.toFleet === null ? null : fleetOrNull(cells[layout.toFleet])) ??
      toLocation?.fleet ??
      null
    const movement: ParsedMovement = {
      movementAt,
      movementType:
        layout.type === null ? "MOVEMENT" : cellText(cells[layout.type] ?? null) || "MOVEMENT",
      fromFleet,
      fromPosition:
        (layout.fromPosition === null
          ? null
          : parseMovementPosition(cells[layout.fromPosition], fromFleet)) ??
        (fromLocation?.fleet === fromFleet ? fromLocation?.position ?? null : null),
      toFleet,
      toPosition:
        (layout.toPosition === null
          ? null
          : parseMovementPosition(cells[layout.toPosition], toFleet)) ??
        (toLocation?.fleet === toFleet ? toLocation?.position ?? null : null),
      visualId,
      brand: layout.brand === null ? null : optionalText(cells[layout.brand]),
      tyreSize: layout.size === null ? null : optionalText(cells[layout.size]),
      tyrePattern: layout.pattern === null ? null : optionalText(cells[layout.pattern]),
      tdmInner: layout.tdmInner === null ? null : parseTdm(cells[layout.tdmInner]),
      tdmOuter: layout.tdmOuter === null ? null : parseTdm(cells[layout.tdmOuter]),
    }
    byKey.set(movementKey(movement), movement)
    const iso = isoOfUtcDate(movementAt)
    if (maxRecordDate === null || iso > maxRecordDate) maxRecordDate = iso
  }

  if (
    layout.fromPosition === null &&
    layout.toPosition === null &&
    layout.fromLocation === null &&
    layout.toLocation === null
  ) {
    warnings.push(`${sheet.name}: no Position columns were recognised; swaps cannot be matched.`)
  }

  return { movements: [...byKey.values()], rowsRead, rowsSkipped, maxRecordDate, warnings }
}

// ---------------------------------------------------------------------------
// ExcelJS loader (browser)
// ---------------------------------------------------------------------------

/**
 * Loads a workbook and returns each wanted sheet as primitive cells, reading
 * only the first `maxColumns` columns (the mm File carries 16,384 trailing
 * blank columns that must never be iterated).
 */
export async function readWorkbookGrids(
  buffer: ArrayBuffer,
  maxColumns: number,
  wantSheet: (name: string) => boolean
): Promise<SheetGrid[]> {
  const { default: ExcelJS } = await import("exceljs")
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(buffer)
  const grids: SheetGrid[] = []
  workbook.eachSheet((worksheet) => {
    if (!wantSheet(worksheet.name)) return
    const rows: SheetRow[] = []
    worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      const cells: CellPrimitive[] = []
      for (let c = 1; c <= maxColumns; c++) {
        cells.push(toCellPrimitive(row.getCell(c).value))
      }
      rows.push({ rowNumber, cells })
    })
    grids.push({ name: worksheet.name, rows })
  })
  return grids
}

export function isMmFileSheet(name: string): boolean {
  return sheetAssetType(name) !== null
}

export function isMovementSheet(name: string): boolean {
  return name.toLowerCase().includes("movement")
}
