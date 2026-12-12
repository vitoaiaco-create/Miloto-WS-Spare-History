import { describe, expect, it } from "vitest"

import {
  parseMmSheets,
  parseMovementLocation,
  parseMovementPosition,
  parseMovementSheets,
  parseStrictDate,
  parseTdm,
  type CellPrimitive,
  type SheetGrid,
} from "./parsers"
import {
  analyzeVehicle,
  planInterventionSync,
  type TyreInterventionInput,
  type TyreMovementInput,
  type SwapEvent,
  type TyreReadingInput,
  type VehicleAnalysis,
} from "./rules"
import { hasTyreHealthAccess, isTyreOnlyUser } from "./access"
import type { TyreAssetType, TyreAxleKey } from "./constants"
import { buildDispatchMessage, formatIsoDay, swapTriggerText } from "./messages"
import {
  buildTyreHealthOverview,
  diaryRows,
  groupInterventionStatusLabel,
  groupQueueByVehicle,
  groupRouteLabel,
  isDispatched,
  type TyreInterventionRow,
  type TyreQueueRow,
} from "./overview"
import {
  TYRE_PDF_FILTERS,
  buildTyreCheckSlipPdf,
  buildTyreWeeklyReportPdf,
  type TyrePdfReportFilter,
} from "./report-pdf"
import {
  assetMatchesFleet,
  buildVehicleActivityLog,
  classifySpareSystem,
  dedupeWorkshopEvents,
  filterActivityLog,
  groupSpares,
  earlierMilestones,
  placeMilestones,
  workshopResultOf,
  type ActivityEntry,
  type ContextIntervention,
  type SpareLine,
} from "./context"

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const META_HEADERS = ["Fleet No", "Vehicle Type", "Bushes", "RowType", "DATE", "KM", "Driver"]

function positionHeaders(from: number, to: number): string[] {
  const headers: string[] = []
  for (let p = from; p <= to; p++) headers.push(`P${p} IN`, `P${p} OUT`)
  return headers
}

function grid(name: string, header: CellPrimitive[], rows: CellPrimitive[][]): SheetGrid {
  return {
    name,
    rows: [
      { rowNumber: 1, cells: header },
      ...rows.map((cells, index) => ({ rowNumber: index + 2, cells })),
    ],
  }
}

/** One mm row: meta columns + IN/OUT pairs (same value for IN and OUT when a number). */
function mmRow(
  fleet: string,
  date: CellPrimitive,
  values: (number | [CellPrimitive, CellPrimitive] | null)[],
  rowType = "mm",
  vehicleType = "Volvo"
): CellPrimitive[] {
  const cells: CellPrimitive[] = [fleet, vehicleType, "EU", rowType, date, 120000, "J. Banda"]
  for (const value of values) {
    if (value === null) cells.push(null, null)
    else if (typeof value === "number") cells.push(value, value)
    else cells.push(value[0], value[1])
  }
  return cells
}

type Wheels = Record<number, number | [number, number]>

function readingsAt(
  fleetId: string,
  assetType: TyreAssetType,
  date: string,
  wheels: Wheels
): TyreReadingInput[] {
  return Object.entries(wheels).map(([position, value]) => ({
    fleetId,
    assetType,
    vehicleType: assetType === "TRUCK" ? "Volvo" : "D Trailer",
    inspectionDate: date,
    position: Number(position),
    mmIn: typeof value === "number" ? value : value[0],
    mmOut: typeof value === "number" ? value : value[1],
  }))
}

function truckWheels(overrides: Wheels = {}, base = 12): Wheels {
  const wheels: Wheels = {}
  for (let p = 1; p <= 10; p++) wheels[p] = base
  return { ...wheels, ...overrides }
}

function trailer12Wheels(overrides: Wheels = {}, base = 12): Wheels {
  const wheels: Wheels = {}
  for (let p = 11; p <= 22; p++) wheels[p] = base
  return { ...wheels, ...overrides }
}

function trailer6Wheels(overrides: Wheels = {}, base = 12): Wheels {
  const wheels: Wheels = {}
  for (let p = 11; p <= 16; p++) wheels[p] = base
  return { ...wheels, ...overrides }
}

function axle(analysis: VehicleAnalysis, key: TyreAxleKey) {
  const state = analysis.axles.find((entry) => entry.key === key)
  if (!state) throw new Error(`axle ${key} missing`)
  return state
}

function codes(analysis: VehicleAnalysis, key: TyreAxleKey): string[] {
  return axle(analysis, key).issues.map((issue) => `${issue.code}:${issue.severity}`)
}

function movement(partial: Partial<TyreMovementInput> & { movementDate: string }): TyreMovementInput {
  return {
    movementType: "Swap",
    visualId: "V123",
    fromFleet: null,
    fromPosition: null,
    toFleet: null,
    toPosition: null,
    ...partial,
  }
}

// ---------------------------------------------------------------------------
// 1. Parsing
// ---------------------------------------------------------------------------

describe("parseStrictDate", () => {
  it("parses DD.MM.YYYY as day-first", () => {
    expect(parseStrictDate("02.11.2026")).toMatchObject({ kind: "ok", iso: "2026-11-02" })
  })

  it("never reads DD/MM/YYYY as US month-first", () => {
    expect(parseStrictDate("02/11/2026")).toMatchObject({ kind: "ok", iso: "2026-11-02" })
    expect(parseStrictDate("13/11/2026")).toMatchObject({ kind: "ok", iso: "2026-11-13" })
  })

  it("parses ISO dates, Excel date cells and Excel serials", () => {
    expect(parseStrictDate("2026-11-25")).toMatchObject({ iso: "2026-11-25" })
    expect(parseStrictDate(new Date(Date.UTC(2026, 10, 17)))).toMatchObject({ iso: "2026-11-17" })
    const serial = (Date.UTC(2026, 10, 2) - Date.UTC(1899, 11, 30)) / 86_400_000
    expect(parseStrictDate(serial)).toMatchObject({ kind: "ok", iso: "2026-11-02" })
  })

  it("rejects malformed values such as the float 27.202", () => {
    expect(parseStrictDate(27.202)).toEqual({ kind: "invalid", raw: "27.202" })
    expect(parseStrictDate("27.202")).toEqual({ kind: "invalid", raw: "27.202" })
    expect(parseStrictDate("31.02.2026")).toMatchObject({ kind: "invalid" })
    expect(parseStrictDate("next week")).toMatchObject({ kind: "invalid" })
  })

  it("treats empty cells as blank", () => {
    expect(parseStrictDate(null)).toEqual({ kind: "blank" })
    expect(parseStrictDate("   ")).toEqual({ kind: "blank" })
  })
})

describe("parseMmSheets", () => {
  const truckHeader = [...META_HEADERS, ...positionHeaders(1, 10)]
  const trailerHeader = [...META_HEADERS, ...positionHeaders(11, 22)]

  it("reads only RowType mm rows, skipping Brand rows and unrelated sheets", () => {
    const result = parseMmSheets([
      grid("Truck Entries", truckHeader, [
        mmRow("mtl01 ", "Brand", Array(10).fill(null), "Brand"),
        mmRow(" mtl01", "17.11.2026", Array(10).fill(12)),
      ]),
      grid("Summary", ["anything"], [["x"]]),
    ])
    expect(result.readings).toHaveLength(10)
    expect(result.readings.every((r) => r.fleetId === "MTL01")).toBe(true)
    expect(result.readings[0]).toMatchObject({
      assetType: "TRUCK",
      axleConfig: "TRUCK_10",
      inspectionDate: "2026-11-17",
      vehicleType: "Volvo",
      bushesType: "EU",
      km: 120000,
      driver: "J. Banda",
    })
    expect(result.anomalies).toHaveLength(0)
  })

  it("keeps out-of-order rows (25 Nov above 17 Nov) and reports the max date", () => {
    const result = parseMmSheets([
      grid("Truck Entries", truckHeader, [
        mmRow("MTL01", "25.11.2026", Array(10).fill(11)),
        mmRow("MTL01", "17.11.2026", Array(10).fill(12)),
      ]),
    ])
    expect(new Set(result.readings.map((r) => r.inspectionDate))).toEqual(
      new Set(["2026-11-25", "2026-11-17"])
    )
    expect(result.maxRecordDate).toBe("2026-11-25")
  })

  it("quarantines an invalid DATE (27.202) without failing the upload", () => {
    const result = parseMmSheets([
      grid("Truck Entries", truckHeader, [
        mmRow("MTL02", 27.202, Array(10).fill(12)),
        mmRow("MTL02", "02.11.2026", Array(10).fill(12)),
      ]),
    ])
    expect(result.readings).toHaveLength(10)
    expect(result.anomalies).toEqual([
      expect.objectContaining({
        fleetId: "MTL02",
        anomalyType: "INVALID_DATE",
        rawValue: "27.202",
        rowNumber: 2,
      }),
    ])
    expect(result.rowsSkipped).toBe(1)
  })

  it("skips a blank DATE with empty mm cells silently", () => {
    const result = parseMmSheets([
      grid("Truck Entries", truckHeader, [mmRow("MTL03", null, Array(10).fill(null))]),
    ])
    expect(result.readings).toHaveLength(0)
    expect(result.anomalies).toHaveLength(0)
  })

  it("quarantines an impossible 111 mm reading but keeps the other wheels", () => {
    const values: (number | [CellPrimitive, CellPrimitive])[] = Array(10).fill(12)
    values[4] = [111, 12]
    const result = parseMmSheets([
      grid("Truck Entries", truckHeader, [mmRow("MTL04", "02.11.2026", values)]),
    ])
    expect(result.readings).toHaveLength(9)
    expect(result.readings.some((r) => r.position === 5)).toBe(false)
    expect(result.anomalies).toEqual([
      expect.objectContaining({ anomalyType: "IMPOSSIBLE_MM", rawValue: "P5 IN=111" }),
    ])
  })

  it("auto-detects TRAILER_12 vs TRAILER_6 from P17..P22, ignoring the label", () => {
    const six: (number | null)[] = [...Array(6).fill(12), ...Array(6).fill(null)]
    const result = parseMmSheets([
      grid("Trailer Entries", trailerHeader, [
        // Labelled S Trailer but has readings on P17..P22 -> TRAILER_12.
        mmRow("MT01", "02.11.2026", Array(12).fill(12), "mm", "S Trailer"),
        // Labelled D Trailer but only P11..P16 -> TRAILER_6.
        mmRow("MT02", "02.11.2026", six, "mm", "D Trailer"),
      ]),
    ])
    const configOf = (fleet: string) =>
      result.readings.find((r) => r.fleetId === fleet)?.axleConfig
    expect(configOf("MT01")).toBe("TRAILER_12")
    expect(configOf("MT02")).toBe("TRAILER_6")
    expect(result.readings.filter((r) => r.fleetId === "MT02")).toHaveLength(6)
  })

  it("dedupes same-day rows per (fleet, date, position), keeping the last row", () => {
    const result = parseMmSheets([
      grid("Truck Entries", truckHeader, [
        mmRow("MTL05", "02.11.2026", Array(10).fill(12)),
        mmRow("MTL05", "02.11.2026", Array(10).fill(10)),
      ]),
    ])
    expect(result.readings).toHaveLength(10)
    expect(result.readings.every((r) => r.mmIn === 10)).toBe(true)
  })

  it("supports a two-row header (merged P1 over IN / OUT)", () => {
    const top: CellPrimitive[] = [...META_HEADERS]
    const sub: CellPrimitive[] = Array(META_HEADERS.length).fill(null)
    for (let p = 1; p <= 10; p++) {
      top.push(`P${p}`, null)
      sub.push("IN", "OUT")
    }
    const sheet: SheetGrid = {
      name: "Truck Entries",
      rows: [
        { rowNumber: 1, cells: top },
        { rowNumber: 2, cells: sub },
        { rowNumber: 3, cells: mmRow("MTL06", "02.11.2026", Array(10).fill([13, 11])) },
      ],
    }
    const result = parseMmSheets([sheet])
    expect(result.readings).toHaveLength(10)
    expect(result.readings[0]).toMatchObject({ position: 1, mmIn: 13, mmOut: 11 })
  })

  it("never reads beyond column AK", () => {
    const header = [...truckHeader]
    const row = mmRow("MTL07", "02.11.2026", Array(10).fill(12))
    // Junk at column AL (index 37) must be ignored.
    header[37] = "P1 IN"
    row[37] = 999
    const result = parseMmSheets([grid("Truck Entries", header, [row])])
    expect(result.anomalies).toHaveLength(0)
    expect(result.readings.find((r) => r.position === 1)?.mmIn).toBe(12)
  })
})

describe("parseMovementSheets", () => {
  const header: CellPrimitive[] = [
    "Date",
    "Movement Type",
    "Fleet No",
    "Position",
    "Fleet No",
    "Position",
    "Visual ID",
    "Brand",
    "Tyre Size",
    "Tyre Pattern",
    "TDM Inner",
    "TDM Outer",
  ]

  it("trims fleets, maps duplicate Fleet No columns and parses TDM strings", () => {
    const result = parseMovementSheets([
      grid("Daily tyre movement updates", header, [
        [
          "02.11.2026",
          "Swap",
          " MT42 ",
          "3",
          "mt42",
          4,
          "v-100",
          "Bridgestone",
          "315/80R22.5",
          "M729",
          "10.4 mm",
          "9,8",
        ],
      ]),
    ])
    expect(result.movements).toEqual([
      expect.objectContaining({
        fromFleet: "MT42",
        fromPosition: 3,
        toFleet: "MT42",
        toPosition: 4,
        visualId: "V-100",
        tdmInner: 10.4,
        tdmOuter: 9.8,
      }),
    ])
    expect(result.maxRecordDate).toBe("2026-11-02")
  })

  it("ignores spare / storage positions and out-of-range numbers", () => {
    expect(parseMovementPosition("S1", "MTL01")).toBeNull()
    expect(parseMovementPosition("B2", "MT01")).toBeNull()
    expect(parseMovementPosition("T2", "MT01")).toBeNull()
    expect(parseMovementPosition(11, "MTL01")).toBeNull()
    expect(parseMovementPosition(12, "MT01")).toBe(12)
    expect(parseMovementPosition("10", "MTL01")).toBe(10)
  })

  it("dedupes identical rows from overlapping uploads", () => {
    const row: CellPrimitive[] = ["02.11.2026", "Swap", "MT42", 3, "MT42", 4, "V1", null, null, null, null, null]
    const result = parseMovementSheets([
      grid("Daily tyre movement updates", header, [row, [...row]]),
    ])
    expect(result.movements).toHaveLength(1)
  })

  it("reads the real sheet: `Movement` is the timestamp, `Movement Type` the type", () => {
    const realHeader: CellPrimitive[] = [
      null,
      "Movement",
      "Movement Type",
      "Fleet No",
      "Position",
      "Fleet No",
      "Position",
      "Visual Id",
      "TDM Inner",
      "TDM Outer",
    ]
    const result = parseMovementSheets([
      grid("Daily tyre movement updates", realHeader, [
        [null, "2026-11-02 11:00:36", "Swap", " MT42 ", 3, "MT42", 4, "v-200", "10.4 mm", "9.8 mm"],
      ]),
    ])
    expect(result.warnings).toEqual([])
    expect(result.rowsSkipped).toBe(0)
    expect(result.movements).toEqual([
      expect.objectContaining({
        movementAt: new Date(Date.UTC(2026, 10, 2, 11, 0, 36)),
        movementType: "Swap",
        fromFleet: "MT42",
        fromPosition: 3,
        toFleet: "MT42",
        toPosition: 4,
        visualId: "V-200",
        tdmInner: 10.4,
        tdmOuter: 9.8,
      }),
    ])
    expect(result.maxRecordDate).toBe("2026-11-02")
  })

  it("reads a raw TyreExplor export: Moved From / Moved To, no Fleet No column", () => {
    const rawHeader: CellPrimitive[] = [
      "SNo",
      "Movement Date",
      "Movement Type",
      "Moved From",
      "Moved To",
      "RFID Tag",
      "Visual Id",
      "Brand",
      "Tyre Size",
      "Tyre Pattern",
      "TDM Inner",
      "TDM Center",
      "TDM Outer",
    ]
    const at = new Date(Date.UTC(2026, 11, 7, 9, 43, 9))
    // The same instant as an Excel serial (cell formatted `m/d/yy h:mm`).
    const serial = (at.getTime() - Date.UTC(1899, 11, 30)) / 86_400_000
    const result = parseMovementSheets([
      grid("Sheet1", rawHeader, [
        [1, at, "Swap", "BCF4193 / MT17 / 8", "BCG9080 / MTL98 / 8", "E200", "v-300", "Bridgestone", "315/80R22.5", "M729", 10.4, 10.1, 9.8],
        [2, serial, "Swap", "BCG9080 / MTL98 / 8", "BCF4193 / MT17 / 8", "E201", "v-301", null, null, null, "11 mm", null, "10,5"],
      ]),
    ])
    expect(result.warnings).toEqual([])
    expect(result.rowsRead).toBe(2)
    expect(result.rowsSkipped).toBe(0)
    expect(result.movements).toEqual([
      expect.objectContaining({
        movementAt: at,
        movementType: "Swap",
        fromFleet: "MT17",
        fromPosition: 8,
        toFleet: "MTL98",
        toPosition: 8,
        visualId: "V-300",
        brand: "Bridgestone",
        tdmInner: 10.4,
        tdmOuter: 9.8,
      }),
      expect.objectContaining({
        movementAt: at,
        fromFleet: "MTL98",
        fromPosition: 8,
        toFleet: "MT17",
        toPosition: 8,
        visualId: "V-301",
        tdmInner: 11,
        tdmOuter: 10.5,
      }),
    ])
    expect(result.movements[0].movementAt.toISOString()).toBe("2026-12-07T09:43:09.000Z")
    expect(result.maxRecordDate).toBe("2026-12-07")
  })

  it("parses Moved From / Moved To cells", () => {
    expect(parseMovementLocation("BCF4193 / MT17 / 8")).toEqual({ fleet: "MT17", position: 8 })
    expect(parseMovementLocation("mtl98/3")).toEqual({ fleet: "MTL98", position: 3 })
    expect(parseMovementLocation("BCF4193 / MT17 / S1")).toEqual({ fleet: "MT17", position: null })
    expect(parseMovementLocation("Tyre Store")).toEqual({ fleet: "TYRESTORE", position: null })
    expect(parseMovementLocation(null)).toEqual({ fleet: null, position: null })
  })

  it("parses TDM values", () => {
    expect(parseTdm("10.4 mm")).toBe(10.4)
    expect(parseTdm("")).toBeNull()
    expect(parseTdm("111")).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// 2. Axle-isolated Red / Amber rules
// ---------------------------------------------------------------------------

describe("rules engine: static axle rules", () => {
  const truck = (wheels: Wheels, date = "2026-11-17") =>
    analyzeVehicle("MTL01", readingsAt("MTL01", "TRUCK", date, wheels), [], [])

  it("leaves a healthy truck green", () => {
    const analysis = truck(truckWheels())
    expect(analysis.findings).toHaveLength(0)
    expect(analysis.axles.map((a) => a.status)).toEqual(["GREEN", "GREEN", "GREEN"])
  })

  it("sorts readings chronologically regardless of input order", () => {
    const readings = [
      ...readingsAt("MTL01", "TRUCK", "2026-11-25", truckWheels({}, 9)),
      ...readingsAt("MTL01", "TRUCK", "2026-11-17", truckWheels({}, 12)),
    ]
    const analysis = analyzeVehicle("MTL01", readings, [], [])
    expect(analysis.latestDate).toBe("2026-11-25")
    expect(analysis.recentSnapshots.map((s) => s.date)).toEqual(["2026-11-17", "2026-11-25"])
    // 12 -> 9 is a 3.0 mm drop (not a 3.0 mm rise).
    expect(codes(analysis, "DRIVE_1")).toContain("DROP_SINGLE:RED")
  })

  it("keeps every inspection date within 30 days of the latest in recentSnapshots", () => {
    const old = "2026-10-08" // 45 days before the latest reading
    const inWindow = [
      "2026-10-23", "2026-10-25", "2026-10-28", "2026-10-30", "2026-11-02", "2026-11-05",
      "2026-11-08", "2026-11-11", "2026-11-14", "2026-11-17", "2026-11-20", "2026-11-22",
    ]
    const dates = [old, ...inWindow]
    const readings = dates.flatMap((date) => readingsAt("MTL01", "TRUCK", date, truckWheels()))
    const analysis = analyzeVehicle("MTL01", readings, [], [])
    const shown = analysis.recentSnapshots.map((s) => s.date)
    expect(shown).toEqual(inWindow)
    expect(shown).not.toContain(old)
  })

  it("falls back to the last 5 readings when the 30-day window holds fewer", () => {
    const dates = ["2026-07-01", "2026-08-01", "2026-09-01", "2026-10-01", "2026-11-05", "2026-11-25"]
    const readings = dates.flatMap((date) => readingsAt("MTL01", "TRUCK", date, truckWheels()))
    const analysis = analyzeVehicle("MTL01", readings, [], [])
    expect(analysis.recentSnapshots.map((s) => s.date)).toEqual(dates.slice(-5))
  })

  it("flags a 1.0 mm dual-axle L-R gap AMBER and 2.0 mm RED", () => {
    const amber = truck(truckWheels({ 5: 11, 6: 11 }))
    expect(codes(amber, "DRIVE_1")).toEqual(["LR_GAP:AMBER"])
    expect(amber.findings[0]).toMatchObject({ axleKey: "DRIVE_1", severity: "AMBER", routeTo: "WORKSHOP" })

    const red = truck(truckWheels({ 9: 10, 10: 10 }))
    expect(codes(red, "DRIVE_2")).toEqual(["LR_GAP:RED"])
    // Axle isolation: the other axles stay green.
    expect(axle(red, "DRIVE_1").status).toBe("GREEN")
    expect(axle(red, "STEER").status).toBe("GREEN")
  })

  it("flags steer IN/OUT or L-R of 1.0 mm AMBER and 2.0 mm RED", () => {
    expect(codes(truck(truckWheels({ 1: [12, 11] })), "STEER")).toContain("STEER_SCRUB:AMBER")
    expect(codes(truck(truckWheels({ 1: 11, 2: 12 })), "STEER")).toEqual(["STEER_LR:AMBER"])
    expect(codes(truck(truckWheels({ 2: [12, 10] })), "STEER")).toContain("STEER_SCRUB:RED")
    expect(codes(truck(truckWheels({ 1: 10, 2: 12 })), "STEER")).toEqual(["STEER_LR:RED"])
  })

  it("applies the shoulder-scrub rules", () => {
    // One tyre at 2.0 mm -> RED, Pull Now (L-R stays balanced: avg 12 vs 12).
    expect(codes(truck(truckWheels({ 3: [13, 11] })), "DRIVE_1")).toEqual(["SCRUB:RED"])
    // 1.5 mm stays green.
    expect(codes(truck(truckWheels({ 3: [12.75, 11.25] })), "DRIVE_1")).toEqual([])
    // One tyre at 3.0 mm -> RED.
    expect(codes(truck(truckWheels({ 3: [13.5, 10.5] })), "DRIVE_1")).toEqual(["SCRUB:RED"])
    // Two tyres at 2.0 mm on the same axle -> RED.
    expect(codes(truck(truckWheels({ 3: [13, 11], 5: [11, 13] })), "DRIVE_1")).toEqual([
      "SCRUB_MULTI:RED",
    ])
  })

  it("flags any dual twin mismatch of 2.0 mm or more RED (no Amber band)", () => {
    // P7 13 / P8 11 -> twin 2.0, left avg 12 = right avg 12.
    expect(codes(truck(truckWheels({ 7: 13, 8: 11 })), "DRIVE_2")).toEqual(["TWIN_MISMATCH:RED"])
    // 1.5 mm stays green.
    expect(codes(truck(truckWheels({ 7: 12.75, 8: 11.25 })), "DRIVE_2")).toEqual([])
    expect(codes(truck(truckWheels({ 7: 13.5, 8: 10.5 })), "DRIVE_2")).toEqual([
      "TWIN_MISMATCH:RED",
    ])
  })

  it("puts both drive axles in Pull Now for the MTL119 pattern", () => {
    // Drive 1: single wheel 12|14. Drive 2: P7 13|11, plus twin P9 13|14
    // (13.5) vs P10 12|11 (11.5) = 2.0 mm.
    const analysis = truck(
      truckWheels({ 3: [12, 14], 7: [13, 11], 9: [13, 14], 10: [12, 11] }),
    )
    expect(axle(analysis, "DRIVE_1").status).toBe("RED")
    expect(codes(analysis, "DRIVE_1")).toContain("SCRUB:RED")
    expect(axle(analysis, "DRIVE_2").status).toBe("RED")
    expect(codes(analysis, "DRIVE_2")).toEqual(expect.arrayContaining(["SCRUB:RED", "TWIN_MISMATCH:RED"]))
    expect(axle(analysis, "STEER").status).toBe("GREEN")
    expect(analysis.findings.filter((f) => f.axleKey === "DRIVE_1" || f.axleKey === "DRIVE_2").every((f) => f.severity === "RED")).toBe(true)
  })

  it("requires a 6-tyre trailer L-R Amber to persist on 2+ consecutive readings", () => {
    const first = readingsAt("MT09", "TRAILER", "2026-11-02", trailer6Wheels({ 12: 11 }))
    const once = analyzeVehicle("MT09", first, [], [])
    expect(once.axleConfig).toBe("TRAILER_6")
    expect(axle(once, "AXLE_1").status).toBe("GREEN")

    const twice = analyzeVehicle(
      "MT09",
      [...first, ...readingsAt("MT09", "TRAILER", "2026-11-17", trailer6Wheels({ 11: 11.5, 12: 10.5 }, 11.5))],
      [],
      []
    )
    expect(codes(twice, "AXLE_1")).toEqual(["LR_GAP:AMBER"])

    // A RED gap needs no persistence.
    const red = analyzeVehicle(
      "MT09",
      readingsAt("MT09", "TRAILER", "2026-11-02", trailer6Wheels({ 14: 10 })),
      [],
      []
    )
    expect(codes(red, "AXLE_2")).toEqual(["LR_GAP:RED"])
  })

  it("flags unexplained single-trip drops (2.0 AMBER, 3.0 RED)", () => {
    const drop = (to: number) =>
      analyzeVehicle(
        "MTL01",
        [
          ...readingsAt("MTL01", "TRUCK", "2026-11-02", truckWheels()),
          ...readingsAt("MTL01", "TRUCK", "2026-11-17", truckWheels({ 3: to, 4: to, 5: to, 6: to })),
        ],
        [],
        []
      )
    expect(new Set(codes(drop(10), "DRIVE_1"))).toEqual(new Set(["DROP_SINGLE:AMBER"]))
    expect(new Set(codes(drop(9), "DRIVE_1"))).toEqual(new Set(["DROP_SINGLE:RED"]))
    expect(axle(drop(9), "STEER").status).toBe("GREEN")
  })

  it("flags a 30-day cumulative burn even when each trip is small", () => {
    const steps: [string, number][] = [
      ["2026-11-01", 13],
      ["2026-11-10", 12],
      ["2026-11-20", 11],
      ["2026-11-28", 10],
    ]
    const readings = steps.flatMap(([date, value]) =>
      readingsAt("MTL01", "TRUCK", date, truckWheels({ 7: value, 8: value, 9: value, 10: value }))
    )
    const analysis = analyzeVehicle("MTL01", readings, [], [])
    const issue = axle(analysis, "DRIVE_2").issues[0]
    expect(issue).toMatchObject({ code: "DROP_CUMULATIVE", severity: "RED", value: 3 })
    expect(issue.message).toBe("Rapid wear on P7: -3.0 mm since 01 Nov (no swap)")
  })

  it("ignores a single-visit bounce typo and reports it as a data check", () => {
    const analysis = analyzeVehicle(
      "MTL01",
      [
        ...readingsAt("MTL01", "TRUCK", "2026-10-01", truckWheels({}, 15)),
        ...readingsAt("MTL01", "TRUCK", "2026-10-15", truckWheels({ 3: 10 }, 15)),
        ...readingsAt("MTL01", "TRUCK", "2026-11-01", truckWheels({}, 15)),
      ],
      [],
      []
    )
    expect(analysis.findings).toHaveLength(0)
    expect(analysis.dataChecks).toEqual([
      expect.objectContaining({ kind: "BOUNCE_TYPO", position: 3, date: "2026-10-15" }),
    ])
  })

  it("reports an unlogged tread increase as a data check", () => {
    const analysis = analyzeVehicle(
      "MTL01",
      [
        ...readingsAt("MTL01", "TRUCK", "2026-11-01", truckWheels({ 1: 8, 2: 8 })),
        ...readingsAt("MTL01", "TRUCK", "2026-11-20", truckWheels({ 1: 14, 2: 14 })),
      ],
      [],
      []
    )
    expect(analysis.dataChecks.map((c) => `${c.kind}:${c.position}`)).toEqual([
      "UNLOGGED_INCREASE:1",
      "UNLOGGED_INCREASE:2",
    ])
  })
})

// ---------------------------------------------------------------------------
// 3. Swap matching (drops AND increases, trailer offset)
// ---------------------------------------------------------------------------

describe("rules engine: swap matching", () => {
  it("records a balanced swap INCREASE (trailer mmPos = movPos + 10) without a finding", () => {
    const readings = [
      ...readingsAt("MT05", "TRAILER", "2026-11-02", trailer12Wheels({ 13: 9 })),
      ...readingsAt("MT05", "TRAILER", "2026-11-17", trailer12Wheels()),
    ]
    // Movement position 3 on a trailer is mm position P13.
    const moves = [movement({ movementDate: "2026-11-16", toFleet: "MT05", toPosition: 3 })]
    const analysis = analyzeVehicle("MT05", readings, moves, [])
    expect(analysis.findings).toHaveLength(0)
    expect(analysis.dataChecks).toHaveLength(0)
    expect(analysis.swaps).toEqual([
      expect.objectContaining({
        position: 13,
        direction: "UP",
        delta: 3,
        balancedAfter: true,
        isLatest: true,
        axleKey: "AXLE_1",
      }),
    ])
    expect(analysis.wheels.find((w) => w.position === 13)?.status).toBe("SWAP")
  })

  it("records a balanced swap DROP without an unexplained-drop alert", () => {
    const readings = [
      ...readingsAt("MT05", "TRAILER", "2026-11-02", trailer12Wheels({ 11: 11.5, 12: 11.5, 13: 11, 14: 13 })),
      ...readingsAt("MT05", "TRAILER", "2026-11-17", trailer12Wheels({ 11: 11.5, 12: 11.5, 13: 11, 14: 11 })),
    ]
    const moves = [
      movement({ movementDate: "2026-11-01", fromFleet: "MT05", fromPosition: 4 }),
    ]
    const analysis = analyzeVehicle("MT05", readings, moves, [])
    expect(axle(analysis, "AXLE_1").status).toBe("GREEN")
    expect(analysis.swaps).toEqual([
      expect.objectContaining({ position: 14, direction: "DOWN", delta: -2, balancedAfter: true }),
    ])
  })

  it("flags an imbalanced swap as a swap mismatch routed to TYRE_BAY", () => {
    const readings = [
      ...readingsAt("MT05", "TRAILER", "2026-11-02", trailer12Wheels()),
      ...readingsAt("MT05", "TRAILER", "2026-11-17", trailer12Wheels({ 17: 9 })),
    ]
    const moves = [movement({ movementDate: "2026-11-18", toFleet: "MT05", toPosition: 7 })]
    const analysis = analyzeVehicle("MT05", readings, moves, [])
    const finding = analysis.findings.find((f) => f.axleKey === "AXLE_2")
    expect(finding).toMatchObject({
      severity: "RED",
      routeTo: "TYRE_BAY",
      swapMismatch: true,
    })
    // Clean issue text; the mismatch is carried by `swapMismatch` / the route badge.
    expect(finding?.summary).toBe(
      "Twin mismatch P17/P18: 3.0 mm (9.0 vs 12.0) · L/R imbalance: 1.5 mm (L 12.0 vs R 10.5)"
    )
    // The swapped wheel's drop is explained, so no DROP issue on P17.
    expect(codes(analysis, "AXLE_2").some((code) => code.startsWith("DROP"))).toBe(false)
    expect(analysis.swaps[0]).toMatchObject({ position: 17, balancedAfter: false })
  })

  it("only matches movements inside [prevDate - 1, currDate + 2]", () => {
    const readings = [
      ...readingsAt("MT05", "TRAILER", "2026-11-02", trailer12Wheels()),
      ...readingsAt("MT05", "TRAILER", "2026-11-17", trailer12Wheels({ 17: 9, 18: 9, 21: 9, 22: 9 })),
    ]
    const late = [movement({ movementDate: "2026-11-20", toFleet: "MT05", toPosition: 7 })]
    const analysis = analyzeVehicle("MT05", readings, late, [])
    expect(analysis.swaps).toHaveLength(0)
    expect(codes(analysis, "AXLE_2")).toContain("DROP_SINGLE:RED")
  })

  it("does not apply the +10 offset to trucks", () => {
    const readings = [
      ...readingsAt("MTL01", "TRUCK", "2026-11-02", truckWheels({ 3: 9 })),
      ...readingsAt("MTL01", "TRUCK", "2026-11-17", truckWheels()),
    ]
    const moves = [movement({ movementDate: "2026-11-10", toFleet: "MTL01", toPosition: 3 })]
    const analysis = analyzeVehicle("MTL01", readings, moves, [])
    expect(analysis.swaps.map((s) => s.position)).toEqual([3])
    expect(analysis.dataChecks).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// 4. Baseline reset after RESOLVED
// ---------------------------------------------------------------------------

describe("rules engine: baseline reset", () => {
  const history = [
    ...readingsAt("MTL01", "TRUCK", "2026-10-01", truckWheels({}, 14)),
    ...readingsAt("MTL01", "TRUCK", "2026-11-10", truckWheels({ 3: 11, 4: 11, 5: 11, 6: 11 }, 14)),
  ]
  const resolved: TyreInterventionInput = {
    id: 1,
    fleetId: "MTL01",
    axleKey: "DRIVE_1",
    status: "RESOLVED",
    baselineResetDate: "2026-11-10",
  }

  it("flags the axle before it is resolved", () => {
    expect(codes(analyzeVehicle("MTL01", history, [], []), "DRIVE_1")).toContain("DROP_SINGLE:RED")
  })

  it("clears the axle once RESOLVED with a baseline on the latest inspection", () => {
    const analysis = analyzeVehicle("MTL01", history, [], [resolved])
    expect(axle(analysis, "DRIVE_1").status).toBe("GREEN")
    expect(axle(analysis, "DRIVE_1").baselineResetDate).toBe("2026-11-10")
    expect(analysis.findings).toHaveLength(0)
  })

  it("only measures drops from readings after the baseline", () => {
    const later = [
      ...history,
      ...readingsAt("MTL01", "TRUCK", "2026-11-20", truckWheels({ 3: 10.5, 4: 10.5, 5: 10.5, 6: 10.5 }, 14)),
    ]
    const analysis = analyzeVehicle("MTL01", later, [], [resolved])
    expect(axle(analysis, "DRIVE_1").status).toBe("GREEN")
  })

  it("re-flags if a post-reset reading is imbalanced again", () => {
    const later = [
      ...history,
      ...readingsAt("MTL01", "TRUCK", "2026-11-20", truckWheels({ 5: 11, 6: 11 }, 14)),
    ]
    expect(codes(analyzeVehicle("MTL01", later, [], [resolved]), "DRIVE_1")).toContain("LR_GAP:RED")
  })

  it("ignores a baseline on another axle or an unresolved intervention", () => {
    const other: TyreInterventionInput = { ...resolved, axleKey: "DRIVE_2" }
    const open: TyreInterventionInput = { ...resolved, status: "IN_WORKSHOP" }
    expect(axle(analyzeVehicle("MTL01", history, [], [other, open]), "DRIVE_1").status).toBe("RED")
  })
})

describe("rules engine: baseline-anchored edge wear", () => {
  // P3 (Drive 1, left outer) wears 15|13 = 2.0 mm on one shoulder; average
  // 14 like every other wheel, so only the edge-wear rule is in play.
  const base = readingsAt("MTL01", "TRUCK", "2026-12-11", truckWheels({ 3: [15, 13] }, 14))
  const reset: TyreInterventionInput = {
    id: 1,
    fleetId: "MTL01",
    axleKey: "DRIVE_1",
    status: "RESOLVED",
    baselineResetDate: "2026-12-11",
  }
  const step = (date: string, p3: [number, number]) =>
    readingsAt("MTL01", "TRUCK", date, truckWheels({ 3: p3 }, 14))
  const flipped = [...base, ...step("2026-12-12", [13, 15])]
  const jitter = [...flipped, ...step("2026-12-13", [14, 15])]
  const backAgain = [...jitter, ...step("2026-12-14", [13, 15])]
  const widened = [...backAgain, ...step("2026-12-15", [15, 12])]
  const p3 = (analysis: VehicleAnalysis) => analysis.wheels.find((wheel) => wheel.position === 3)

  it("flags 15|13 before it is attended", () => {
    const analysis = analyzeVehicle("MTL01", base, [], [])
    expect(codes(analysis, "DRIVE_1")).toEqual(["SCRUB:RED"])
    expect(p3(analysis)?.status).toBe("RED")
    expect(p3(analysis)?.baselineAcknowledged).toBeUndefined()
  })

  it("keeps a flipped 13|15 green after the reset, acknowledged", () => {
    const analysis = analyzeVehicle("MTL01", flipped, [], [reset])
    expect(axle(analysis, "DRIVE_1").status).toBe("GREEN")
    expect(p3(analysis)).toMatchObject({ mmIn: 13, mmOut: 15, status: "GREEN", baselineAcknowledged: true })
    expect(analysis.findings).toHaveLength(0)
  })

  it("stays green on 14|15 jitter (1.0 mm: green on its own, no badge)", () => {
    const analysis = analyzeVehicle("MTL01", jitter, [], [reset])
    expect(axle(analysis, "DRIVE_1").status).toBe("GREEN")
    expect(p3(analysis)?.status).toBe("GREEN")
    expect(p3(analysis)?.baselineAcknowledged).toBeUndefined()
  })

  it("stays green and acknowledged when it goes back to 13|15", () => {
    const analysis = analyzeVehicle("MTL01", backAgain, [], [reset])
    expect(axle(analysis, "DRIVE_1").status).toBe("GREEN")
    expect(p3(analysis)?.baselineAcknowledged).toBe(true)
  })

  it("re-flags RED as soon as the gap widens just past the 2.0 mm baseline (15|12.5)", () => {
    const slightly = [...backAgain, ...step("2026-12-15", [15, 12.5])]
    const analysis = analyzeVehicle("MTL01", slightly, [], [reset])
    expect(codes(analysis, "DRIVE_1")).toEqual(["SCRUB:RED"])
    expect(p3(analysis)?.baselineAcknowledged).toBeUndefined()
  })

  it("re-flags edge wear once the gap widens past the baseline (15|12 = 3.0 mm)", () => {
    const analysis = analyzeVehicle("MTL01", widened, [], [reset])
    expect(codes(analysis, "DRIVE_1")).toContain("SCRUB:RED")
    expect(p3(analysis)?.status).toBe("RED")
    expect(p3(analysis)?.baselineAcknowledged).toBeUndefined()
    expect(analysis.findings.map((finding) => finding.axleKey)).toEqual(["DRIVE_1"])
  })

  it("starts a tyre swapped in after the reset fresh at 0 mm", () => {
    const swap = movement({ movementDate: "2026-12-12", toFleet: "MTL01", toPosition: 3 })
    const analysis = analyzeVehicle("MTL01", flipped, [swap], [reset])
    expect(codes(analysis, "DRIVE_1")).toEqual(["SCRUB:RED"])
    expect(p3(analysis)?.baselineAcknowledged).toBeUndefined()
  })

  it("only tolerates the wheel that carried the gap on the reset date", () => {
    const other = [...base, ...readingsAt("MTL01", "TRUCK", "2026-12-12", truckWheels({ 3: [13, 15], 4: [15, 13] }, 14))]
    const analysis = analyzeVehicle("MTL01", other, [], [reset])
    expect(codes(analysis, "DRIVE_1")).toEqual(["SCRUB:RED"])
    expect(axle(analysis, "DRIVE_1").issues[0].positions).toEqual([4])
    expect(p3(analysis)?.baselineAcknowledged).toBe(true)
  })
})

describe("planInterventionSync", () => {
  it("creates new findings, refreshes active rows and auto-resolves cleared OPEN rows", () => {
    const analysis = analyzeVehicle(
      "MTL01",
      readingsAt("MTL01", "TRUCK", "2026-11-17", truckWheels({ 5: 10, 6: 10, 9: 10, 10: 10 })),
      [],
      []
    )
    const plan = planInterventionSync(analysis.findings, [
      { id: 7, fleetId: "MTL01", axleKey: "DRIVE_2", status: "IN_WORKSHOP" },
      { id: 8, fleetId: "MTL01", axleKey: "STEER", status: "OPEN" },
      { id: 9, fleetId: "MTL02", axleKey: "STEER", status: "IN_TYRE_BAY" },
    ])
    expect(plan.create.map((f) => f.axleKey)).toEqual(["DRIVE_1"])
    expect(plan.refresh.map((r) => r.id)).toEqual([7])
    expect(plan.autoResolve).toEqual([8])
  })
})

// ---------------------------------------------------------------------------
// 5. Overview, hand-over message and PDFs
// ---------------------------------------------------------------------------

describe("overview, messages and PDFs", () => {
  const now = new Date(Date.UTC(2026, 11, 3, 10))
  const truck = analyzeVehicle(
    "MTL01",
    readingsAt("MTL01", "TRUCK", "2026-11-17", truckWheels({ 5: 10, 6: 10, 9: 11, 10: 11 })),
    [],
    []
  )
  const intervention = (partial: Partial<TyreInterventionRow>): TyreInterventionRow => ({
    id: 1,
    fleetId: "MTL01",
    assetType: "TRUCK",
    axleKey: "DRIVE_1",
    routeTo: "WORKSHOP",
    severity: "RED",
    status: "IN_WORKSHOP",
    issueSummary: "Drive 1 gap",
    dispatchedAt: "2026-11-28T08:00:00.000Z",
    resolvedAt: null,
    resolutionNote: null,
    baselineResetDate: null,
    dispatchedBy: null,
    resolvedBy: null,
    createdAt: "2026-11-25T08:00:00.000Z",
    ...partial,
  })
  const overview = buildTyreHealthOverview({
    now,
    vehicles: [truck],
    interventions: [
      intervention({}),
      intervention({
        id: 2,
        axleKey: "STEER",
        status: "RESOLVED",
        resolvedAt: "2026-12-01T09:00:00.000Z",
        resolutionNote: "Alignment set",
        baselineResetDate: "2026-11-17",
      }),
    ],
    anomalies: [],
    syncedThrough: { mmFile: "2026-11-17", movements: "2026-11-30" },
  })

  it("builds the KPI strip and the sorted queue with days open", () => {
    expect(overview.kpis).toEqual({
      pullNow: 1,
      monitor: 1,
      swapMismatches: 0,
      inWorkshopOrBay: 1,
      resolvedThisMonth: 1,
    })
    expect(overview.pullNow.map((row) => row.axleKey)).toEqual(["DRIVE_1"])
    expect(overview.monitor.map((row) => row.axleKey)).toEqual(["DRIVE_2"])
    expect(overview.swapMismatches).toEqual([])
    expect(overview.queue.map((row) => `${row.axleKey}:${row.severity}`)).toEqual([
      "DRIVE_1:RED",
      "DRIVE_2:AMBER",
    ])
    expect(overview.queue[0]).toMatchObject({ interventionStatus: "IN_WORKSHOP", daysOpen: 8 })
    expect(overview.queue[1]).toMatchObject({ interventionStatus: null, daysOpen: 16 })
  })

  describe("swap mismatches", () => {
    // MT05: P17 swapped in at 9 mm next to a 12 mm twin -> Red, Tyre Bay.
    const imbalanced = analyzeVehicle(
      "MT05",
      [
        ...readingsAt("MT05", "TRAILER", "2026-11-02", trailer12Wheels()),
        ...readingsAt("MT05", "TRAILER", "2026-11-17", trailer12Wheels({ 17: 9 })),
      ],
      [movement({ movementDate: "2026-11-18", toFleet: "MT05", toPosition: 7, visualId: "ZPC777" })],
      []
    )
    // MT06: routine swap that left the axle balanced -> nothing to triage.
    const balanced = analyzeVehicle(
      "MT06",
      [
        ...readingsAt("MT06", "TRAILER", "2026-11-02", trailer12Wheels({ 13: 9 })),
        ...readingsAt("MT06", "TRAILER", "2026-11-17", trailer12Wheels()),
      ],
      [movement({ movementDate: "2026-11-16", toFleet: "MT06", toPosition: 3 })],
      []
    )
    const mixed = buildTyreHealthOverview({
      now,
      vehicles: [truck, imbalanced, balanced],
      interventions: [intervention({})],
      anomalies: [],
      syncedThrough: { mmFile: "2026-11-17", movements: "2026-11-30" },
    })

    it("keeps balanced swaps out of every triage tab", () => {
      expect(balanced.swaps).toEqual([expect.objectContaining({ balancedAfter: true })])
      const all = [...mixed.pullNow, ...mixed.monitor, ...mixed.swapMismatches]
      expect(all.some((row) => row.fleetId === "MT06")).toBe(false)
      expect(mixed).not.toHaveProperty("swapLog")
    })

    it("routes imbalanced swaps exclusively to Swap Mismatches with the triggering swap", () => {
      expect(mixed.swapMismatches.map((row) => `${row.fleetId}:${row.axleKey}:${row.severity}`)).toEqual([
        "MT05:AXLE_2:RED",
      ])
      expect(mixed.pullNow.every((row) => !row.swapMismatch)).toBe(true)
      expect(mixed.monitor.every((row) => !row.swapMismatch)).toBe(true)
      expect(mixed.pullNow.map((row) => row.fleetId)).toEqual(["MTL01"])
      expect(mixed.kpis).toMatchObject({ pullNow: 1, monitor: 1, swapMismatches: 1 })

      const [row] = mixed.swapMismatches
      expect(row.issues[0]).toBe("Twin mismatch P17/P18: 3.0 mm (9.0 vs 12.0)")
      expect(row.triggeringSwaps).toEqual([
        expect.objectContaining({ position: 17, direction: "DOWN", prevAvg: 12, currAvg: 9 }),
      ])
      expect(swapTriggerText(row.triggeringSwaps[0])).toBe("P17 ↓ 12.0 → 9.0 · 18 Nov · ZPC777")
      expect(swapTriggerText(row.triggeringSwaps[0], { ascii: true })).toBe(
        "P17 DOWN 12.0 -> 9.0 · 18 Nov · ZPC777"
      )
      // The full queue still carries it (vehicle drawer hand-over).
      expect(mixed.queue.some((entry) => entry.key === row.key)).toBe(true)
    })

    it("sorts swap mismatches Red first, then by days open", () => {
      const sorted = buildTyreHealthOverview({
        now,
        vehicles: [imbalanced, imbalanced, imbalanced].map((vehicle, index) => ({
          ...vehicle,
          fleetId: `MT0${index + 7}`,
          findings: vehicle.findings.map((finding) => ({
            ...finding,
            fleetId: `MT0${index + 7}`,
            severity: index === 0 ? ("AMBER" as const) : finding.severity,
          })),
        })),
        interventions: [
          intervention({ id: 5, fleetId: "MT09", axleKey: "AXLE_2", createdAt: "2026-11-01T08:00:00.000Z" }),
        ],
        anomalies: [],
        syncedThrough: { mmFile: null, movements: null },
      }).swapMismatches
      expect(sorted.map((entry) => `${entry.fleetId}:${entry.severity}`)).toEqual([
        "MT09:RED",
        "MT08:RED",
        "MT07:AMBER",
      ])
    })

    it("renders the Tyre Bay section in the weekly PDF", () => {
      const weekly = buildTyreWeeklyReportPdf(mixed, now)
      expect(weekly.pageCount).toBeGreaterThanOrEqual(1)
      expect(weekly.buffer.byteLength).toBeGreaterThan(1000)
    })
  })

  it("writes a crisp 2-line WhatsApp hand-over", () => {
    const message = buildDispatchMessage(
      {
        fleetId: "MTL01",
        axleLabel: "Drive 1",
        severity: "RED",
        issueSummary: "Drive 1 L-R gap 2.0 mm",
        latestDate: "2026-11-17",
      },
      "TYRE_BAY"
    )
    const lines = message.split(/\n/)
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain("PULL NOW")
    expect(lines[0]).toContain("MTL01 Drive 1")
    expect(lines[0]).toContain("Tyre Bay")
    expect(lines[1]).toBe("Drive 1 L-R gap 2.0 mm | mm check 17 Nov 2026")
    expect(formatIsoDay(null)).toBe("—")
  })

  it("renders the weekly report and the check slip", () => {
    const weekly = buildTyreWeeklyReportPdf(overview, now)
    expect(weekly.fileName).toBe("Tyre_Tread_Health_Weekly_2026-12-03.pdf")
    expect(weekly.pageCount).toBeGreaterThanOrEqual(1)
    expect(weekly.buffer.byteLength).toBeGreaterThan(1000)

    const slip = buildTyreCheckSlipPdf(truck, now)
    expect(slip.fileName).toBe("Tyre_Check_Slip_MTL01_2026-12-03.pdf")
    expect(slip.pageCount).toBeGreaterThanOrEqual(1)
  })

  it.each([
    ["ALL_OPEN", ""],
    ["PULL_NOW", "_PullNow"],
    ["MONITOR", "_Monitor"],
    ["SWAP_MISMATCHES", "_SwapMismatches"],
    ["DISPATCHED", "_InWorkshopBay"],
  ] as const satisfies readonly (readonly [TyrePdfReportFilter, string])[])(
    "renders the weekly report filtered to %s",
    (filter, suffix) => {
      const weekly = buildTyreWeeklyReportPdf(overview, now, filter)
      expect(weekly.fileName).toBe(`Tyre_Tread_Health_Weekly_2026-12-03${suffix}.pdf`)
      expect(weekly.pageCount).toBeGreaterThanOrEqual(1)
      expect(weekly.buffer.byteLength).toBeGreaterThan(1000)
    }
  )

  it("covers every PDF filter and defaults to the full report", () => {
    expect(TYRE_PDF_FILTERS).toHaveLength(5)
    expect(buildTyreWeeklyReportPdf(overview, now).fileName).toBe(
      buildTyreWeeklyReportPdf(overview, now, "ALL_OPEN").fileName
    )
  })

  describe("action diary", () => {
    const diary = buildTyreHealthOverview({
      now,
      vehicles: [truck],
      interventions: [
        intervention({ id: 10, status: "OPEN", dispatchedAt: null }),
        intervention({ id: 11, axleKey: "DRIVE_2", dispatchedAt: "2026-11-20T08:00:00.000Z" }),
        intervention({
          id: 12,
          axleKey: "STEER",
          routeTo: "TYRE_BAY",
          status: "IN_TYRE_BAY",
          dispatchedAt: "2026-12-02T08:00:00.000Z",
        }),
        intervention({
          id: 13,
          axleKey: "DRIVE_1",
          status: "RESOLVED",
          resolvedAt: "2026-12-01T09:00:00.000Z",
          resolutionNote: "Welding / Hanger Repair",
          baselineResetDate: "2026-11-17",
        }),
        intervention({
          id: 14,
          axleKey: "STEER",
          routeTo: "TYRE_BAY",
          status: "RESOLVED",
          resolvedAt: "2026-12-02T09:00:00.000Z",
          resolutionNote: "Tyre Flipped (IN ↔ OUT) - P10",
          baselineResetDate: "2026-11-17",
        }),
        // Last month: in the loaded window, not in "this month".
        intervention({
          id: 15,
          status: "RESOLVED",
          resolvedAt: "2026-11-15T09:00:00.000Z",
          resolutionNote: "Auto-cleared: latest reading back within limits",
        }),
      ],
      anomalies: [],
      syncedThrough: { mmFile: null, movements: null },
    })

    it("lists dispatched jobs newest-first, without OPEN or RESOLVED rows", () => {
      expect(diary.dispatchedInterventions.map((row) => row.id)).toEqual([12, 11])
      expect(diary.kpis.inWorkshopOrBay).toBe(2)
    })

    it("lists resolved jobs newest-first and keeps statuses apart", () => {
      expect(diary.resolvedInterventions.map((row) => row.id)).toEqual([14, 13, 15])
      expect(diary.resolvedInterventions.every((row) => row.status === "RESOLVED")).toBe(true)
      expect(diary.dispatchedInterventions.every(isDispatched)).toBe(true)
    })

    it("filters the diary by status and destination", () => {
      expect(diaryRows(diary, "DISPATCHED").map((row) => row.id)).toEqual([12, 11])
      expect(diaryRows(diary, "DISPATCHED", "WORKSHOP").map((row) => row.id)).toEqual([11])
      expect(diaryRows(diary, "DISPATCHED", "TYRE_BAY").map((row) => row.id)).toEqual([12])
      // Completed = this month only, matching the Resolved (Month) KPI.
      expect(diaryRows(diary, "COMPLETED").map((row) => row.id)).toEqual([14, 13])
      expect(diaryRows(diary, "COMPLETED").length).toBe(diary.kpis.resolvedThisMonth)
      expect(diaryRows(diary, "COMPLETED", "TYRE_BAY").map((row) => row.resolutionNote)).toEqual([
        "Tyre Flipped (IN ↔ OUT) - P10",
      ])
    })

    it("renders the dispatched-only PDF from the diary list", () => {
      const weekly = buildTyreWeeklyReportPdf(diary, now, "DISPATCHED")
      expect(weekly.fileName).toBe("Tyre_Tread_Health_Weekly_2026-12-03_InWorkshopBay.pdf")
      expect(weekly.buffer.byteLength).toBeGreaterThan(1000)
    })
  })
})

describe("management audit: diary filters, returned-after-fix, user stamp", () => {
  const now = new Date(Date.UTC(2026, 11, 12, 10))
  const row = (partial: Partial<TyreInterventionRow> & Pick<TyreInterventionRow, "id">): TyreInterventionRow => ({
    fleetId: "MTL01",
    assetType: "TRUCK",
    axleKey: "DRIVE_1",
    routeTo: "WORKSHOP",
    severity: "RED",
    status: "RESOLVED",
    issueSummary: "Drive 1 gap",
    dispatchedAt: null,
    resolvedAt: null,
    resolutionNote: null,
    baselineResetDate: null,
    dispatchedBy: null,
    resolvedBy: null,
    createdAt: "2026-08-01T08:00:00.000Z",
    ...partial,
  })
  const auto = "Auto-cleared: latest reading back within limits"

  describe("diaryRows filters", () => {
    const overview = buildTyreHealthOverview({
      now,
      vehicles: [],
      interventions: [
        row({ id: 20, status: "IN_WORKSHOP", dispatchedAt: "2026-12-10T08:00:00.000Z", dispatchedBy: "Sam Phiri" }),
        row({ id: 21, resolvedAt: "2026-12-05T09:00:00.000Z", baselineResetDate: "2026-12-04", resolutionNote: "Wheel Alignment", resolvedBy: "Jane Doe" }),
        row({ id: 22, axleKey: "STEER", resolvedAt: "2026-12-06T09:00:00.000Z", resolutionNote: auto }),
        row({ id: 23, axleKey: "DRIVE_2", routeTo: "TYRE_BAY", resolvedAt: "2026-11-01T09:00:00.000Z", baselineResetDate: "2026-10-31", resolutionNote: "Tyre Rotated" }),
        row({ id: 24, axleKey: "DRIVE_2", resolvedAt: "2026-10-20T09:00:00.000Z", resolutionNote: auto }),
        // Older than 90 days: outside every period.
        row({ id: 25, resolvedAt: "2026-08-01T09:00:00.000Z", baselineResetDate: "2026-07-31", resolutionNote: "Old fix" }),
      ],
      anomalies: [],
      syncedThrough: { mmFile: null, movements: null },
    })
    const ids = (rows: TyreInterventionRow[]) => rows.map((entry) => entry.id)

    it("keeps the existing default: everything resolved this month", () => {
      expect(ids(diaryRows(overview, "COMPLETED"))).toEqual([22, 21])
      expect(diaryRows(overview, "COMPLETED").length).toBe(overview.kpis.resolvedThisMonth)
    })

    it("splits manual resets from auto-clears within this month", () => {
      expect(ids(diaryRows(overview, "COMPLETED", "ALL", { type: "MANUAL" }))).toEqual([21])
      expect(ids(diaryRows(overview, "COMPLETED", "ALL", { type: "AUTO", period: "MONTH" }))).toEqual([22])
    })

    it("widens to the last 90 days", () => {
      expect(ids(diaryRows(overview, "COMPLETED", "ALL", { type: "MANUAL", period: "LAST_90_DAYS" }))).toEqual([21, 23])
      expect(ids(diaryRows(overview, "COMPLETED", "ALL", { type: "AUTO", period: "LAST_90_DAYS" }))).toEqual([22, 24])
      expect(ids(diaryRows(overview, "COMPLETED", "ALL", { type: "ALL", period: "LAST_90_DAYS" }))).toEqual([22, 21, 23, 24])
    })

    it("combines with the destination filter and leaves Dispatched alone", () => {
      expect(
        ids(diaryRows(overview, "COMPLETED", "TYRE_BAY", { type: "MANUAL", period: "LAST_90_DAYS" }))
      ).toEqual([23])
      expect(ids(diaryRows(overview, "DISPATCHED", "ALL", { type: "AUTO", period: "MONTH" }))).toEqual([20])
      expect(diaryRows(overview, "DISPATCHED")[0].dispatchedBy).toBe("Sam Phiri")
      expect(diaryRows(overview, "COMPLETED", "ALL", { type: "MANUAL" })[0].resolvedBy).toBe("Jane Doe")
    })
  })

  describe("returnedAfterFix", () => {
    // Steer, Drive 1 and Drive 2 all re-flag Red (2.0 mm L-R gaps).
    const truck = analyzeVehicle(
      "MTL01",
      readingsAt("MTL01", "TRUCK", "2026-12-10", truckWheels({ 1: 14, 5: 10, 6: 10, 9: 10, 10: 10 })),
      [],
      []
    )
    const overview = buildTyreHealthOverview({
      now,
      vehicles: [truck],
      interventions: [
        row({ id: 30, resolvedAt: "2026-11-20T09:00:00.000Z", baselineResetDate: "2026-11-19", resolutionNote: "Earlier fix" }),
        row({ id: 31, resolvedAt: "2026-12-01T09:00:00.000Z", baselineResetDate: "2026-11-30", resolutionNote: "Wheel Alignment", resolvedBy: "Jane Doe" }),
        // Auto-cleared: not a fix.
        row({ id: 32, axleKey: "DRIVE_2", resolvedAt: "2026-12-05T09:00:00.000Z", resolutionNote: auto }),
        // Manual, but 53 days ago.
        row({ id: 33, axleKey: "STEER", resolvedAt: "2026-10-20T09:00:00.000Z", baselineResetDate: "2026-10-19", resolutionNote: "Kingpin" }),
        // Another vehicle's fix never leaks across.
        row({ id: 34, fleetId: "MTL02", axleKey: "DRIVE_2", resolvedAt: "2026-12-08T09:00:00.000Z", baselineResetDate: "2026-12-07" }),
      ],
      anomalies: [],
      syncedThrough: { mmFile: null, movements: null },
    })
    const queueRow = (axleKey: TyreAxleKey) => {
      const found = overview.queue.find((entry) => entry.axleKey === axleKey)
      if (!found) throw new Error(`queue row ${axleKey} missing`)
      return found
    }

    it("marks an axle re-flagged within 30 days of a manual reset, using the latest fix", () => {
      expect(queueRow("DRIVE_1").returnedAfterFix).toEqual({
        resetDate: "2026-11-30",
        note: "Wheel Alignment",
        by: "Jane Doe",
      })
    })

    it("ignores auto-clears and fixes older than 30 days", () => {
      expect(queueRow("DRIVE_2").returnedAfterFix).toBeNull()
      expect(queueRow("STEER").returnedAfterFix).toBeNull()
    })
  })

  it("appends the resolver to Baseline Reset entries in the activity log", () => {
    const log = buildVehicleActivityLog({
      context: {
        since: "2026-09-13",
        interventions: [
          contextIntervention({ id: 1, baselineResetDate: "2026-11-28", resolutionNote: "Wheel Alignment", resolvedBy: "Jane Doe" }),
          contextIntervention({ id: 2, axleKey: "STEER", baselineResetDate: "2026-11-20", resolutionNote: "Tyre Rotated" }),
        ],
        workshopEvents: [],
        spares: [],
      },
      swaps: [],
    })
    expect(log.map((entry) => entry.summary)).toEqual([
      "Drive 1 · Wheel Alignment · by Jane Doe",
      "Steer · Tyre Rotated",
    ])
  })
})

describe("workshop copy", () => {
  const messages = (wheels: Wheels, key: TyreAxleKey) =>
    axle(
      analyzeVehicle("MTL01", readingsAt("MTL01", "TRUCK", "2026-11-17", truckWheels(wheels)), [], []),
      key
    ).issues.map((issue) => issue.message)

  it("uses plain workshop wording for every static rule", () => {
    expect(messages({ 9: 10, 10: 10 }, "DRIVE_2")).toEqual([
      "L/R imbalance: 2.0 mm (L 12.0 vs R 10.0)",
    ])
    expect(messages({ 3: [13, 11], 5: [11, 13] }, "DRIVE_1")).toEqual([
      "Uneven edge wear on P3 & P5 (2.0 mm each)",
    ])
    expect(messages({ 3: [13, 11] }, "DRIVE_1")).toEqual(["Uneven edge wear on P3 (2.0 mm)"])
    expect(messages({ 5: [13.5, 10.5] }, "DRIVE_1")).toEqual(["Severe edge wear on P5 (3.0 mm)"])
    expect(messages({ 1: [11, 12] }, "STEER")).toEqual(["Steer edge wear on P1 (11 / 12 mm)"])
    expect(messages({ 7: 13.5, 8: 10.5 }, "DRIVE_2")).toEqual([
      "Twin mismatch P7/P8: 3.0 mm (13.5 vs 10.5)",
    ])
  })

  it("words a single-trip drop with a short date and keeps the summary unprefixed", () => {
    const analysis = analyzeVehicle(
      "MTL01",
      [
        ...readingsAt("MTL01", "TRUCK", "2026-11-02", truckWheels()),
        ...readingsAt("MTL01", "TRUCK", "2026-11-17", truckWheels({ 3: 9.5, 4: 9.5, 5: 9.5, 6: 9.5 })),
      ],
      [],
      []
    )
    expect(axle(analysis, "DRIVE_1").issues[0].message).toBe(
      "Sudden drop on P3: -2.5 mm on 17 Nov (no swap)"
    )
    expect(analysis.findings[0].summary).toBe(
      "Sudden drop on P3: -2.5 mm on 17 Nov (no swap) · Sudden drop on P4: -2.5 mm on 17 Nov (no swap) (+2 more)"
    )
  })

  it("keeps the WhatsApp hand-over emoji-free", () => {
    const message = buildDispatchMessage(
      {
        fleetId: "MTL36",
        axleLabel: "Drive 1",
        severity: "RED",
        issueSummary: "L/R imbalance: 2.0 mm (L 7.0 vs R 9.0)",
        latestDate: "2026-11-30",
      },
      "WORKSHOP"
    )
    expect(message).toBe(
      "PULL NOW — MTL36 Drive 1 -> Workshop\nL/R imbalance: 2.0 mm (L 7.0 vs R 9.0) | mm check 30 Nov 2026"
    )
    expect(/\p{Extended_Pictographic}/u.test(message)).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Vehicle context: spares grouping, activity log, 30-day milestones
// ---------------------------------------------------------------------------

function spare(partial: Partial<SpareLine> & Pick<SpareLine, "materialName">): SpareLine {
  return {
    outwardDate: "2026-11-22",
    jobCardNo: "JC-100",
    quantity: 1,
    subEquipment: null,
    category: null,
    subCategory: null,
    tier2: null,
    ...partial,
  }
}

function contextIntervention(partial: Partial<ContextIntervention> & Pick<ContextIntervention, "id">): ContextIntervention {
  return {
    axleKey: "DRIVE_1",
    routeTo: "WORKSHOP",
    status: "RESOLVED",
    issueSummary: "Drive 1 L-R gap 2.0 mm",
    createdAt: "2026-11-20T08:00:00.000Z",
    dispatchedAt: null,
    resolvedAt: "2026-11-28T09:00:00.000Z",
    resolutionNote: null,
    baselineResetDate: null,
    dispatchedBy: null,
    resolvedBy: null,
    ...partial,
  }
}

function swapEvent(partial: Partial<SwapEvent>): SwapEvent {
  return {
    fleetId: "MTL01",
    axleKey: "DRIVE_2",
    axleLabel: "Drive 2",
    position: 8,
    prevDate: "2026-11-17",
    currDate: "2026-11-25",
    prevAvg: 16,
    currAvg: 9.5,
    delta: -6.5,
    direction: "DOWN",
    movementDate: "2026-11-24",
    movementType: "Swap",
    visualId: "ZPC123",
    balancedAfter: false,
    isLatest: true,
    ...partial,
  }
}

describe("vehicle context: asset matching and spares grouping", () => {
  it("matches tyre fleet ids to asset names via the ingestion canonicalizer", () => {
    expect(assetMatchesFleet("MT124(TRAILER124)", "MT124")).toBe(true)
    expect(assetMatchesFleet(" mtl01 ", "MTL01")).toBe(true)
    expect(assetMatchesFleet("MTL124", "MT124")).toBe(false)
    expect(assetMatchesFleet("MT124", "")).toBe(false)
  })

  it("classifies brake-drag / lock-up parts as Brake / Valve by material name", () => {
    for (const materialName of [
      "Brake Booster",
      "BRAKE CHAMBER T30/30",
      "Spring Brake Actuator",
      "Square Relay Valve",
      "QUICK RELEASE VALVE",
      "Slack Adjuster LH",
      "Air Booster, Brake",
    ]) {
      expect(classifySpareSystem(spare({ materialName, subEquipment: "AIR SYSTEM" })), materialName).toBe(
        "Brake / Valve"
      )
    }
    // The material name wins even when the ERP files it elsewhere.
    expect(classifySpareSystem(spare({ materialName: "Slack Adjuster", subEquipment: "Brakes" }))).toBe(
      "Brake / Valve"
    )
    // Clutch servos are "air boosters" too, but never drag a wheel.
    expect(classifySpareSystem(spare({ materialName: "Clutch Air Booster", subEquipment: "AIR SYSTEM" }))).toBeNull()
  })

  it("drops generic Air System parts that are not brake / valve parts", () => {
    for (const materialName of ["SILENCER, AIR DRYER 1.18361", "Air Dryer Cartridge", "Air Hose 8mm", "Push-in Fitting 10mm"]) {
      expect(classifySpareSystem(spare({ materialName, subEquipment: "Air System" })), materialName).toBeNull()
    }
    expect(classifySpareSystem(spare({ materialName: "Air Hose", tier2: "Air Lines & Fittings" }))).toBeNull()
  })

  it("keeps Axle and Suspension spares from their system label (case-insensitive)", () => {
    expect(classifySpareSystem(spare({ materialName: "x", subEquipment: "Rear Suspension" }))).toBe("Suspension")
    expect(classifySpareSystem(spare({ materialName: "x", subEquipment: "Axles" }))).toBe("Axle")
    expect(classifySpareSystem(spare({ materialName: "x", tier2: "Axles & Hubs" }))).toBe("Axle")
    expect(classifySpareSystem(spare({ materialName: "x", tier2: "Suspension Systems" }))).toBe("Suspension")
    expect(classifySpareSystem(spare({ materialName: "x", subEquipment: "Engine", tier2: "Axles & Hubs" }))).toBeNull()
    expect(classifySpareSystem(spare({ materialName: "x", subEquipment: "Brakes" }))).toBeNull()
    expect(classifySpareSystem(spare({ materialName: "x" }))).toBeNull()
  })

  it("collapses one repair into one entry per (date, job card, system)", () => {
    const groups = groupSpares([
      spare({ materialName: "Bolt M16", quantity: 4, subEquipment: "Suspension" }),
      spare({ materialName: "Torque Rod Bush", quantity: 1, subEquipment: "Suspension" }),
      spare({ materialName: "Torque Rod Bush", quantity: 1, subEquipment: "SUSPENSION" }),
      spare({ materialName: "Washer 16mm", quantity: 8, subEquipment: "Suspension" }),
      spare({ materialName: "Shock Absorber", tier2: "Suspension Systems" }),
      // Same job card, other system -> its own entry.
      spare({ materialName: "Square Relay Valve", subEquipment: "Air System" }),
      spare({ materialName: "Brake Chamber", quantity: 2, subEquipment: "Air System" }),
      // Generic air parts on the same job card -> dropped.
      spare({ materialName: "SILENCER, AIR DRYER 1.18361", subEquipment: "Air System" }),
      spare({ materialName: "Air Hose 8mm", subEquipment: "Air System" }),
      // Same job card + system, other day -> its own entry.
      spare({ materialName: "U-Bolt", outwardDate: "2026-11-10", subEquipment: "Suspension" }),
      // Not a tyre-relevant system -> dropped.
      spare({ materialName: "Oil Filter", subEquipment: "Engine" }),
    ])
    expect(groups.map((group) => [group.date, group.system, group.items.length])).toEqual([
      ["2026-11-22", "Brake / Valve", 2],
      ["2026-11-22", "Suspension", 4],
      ["2026-11-10", "Suspension", 1],
    ])
    const suspension = groups[1]
    expect(suspension?.primary).toEqual({ name: "Torque Rod Bush", quantity: 2 })
    expect(suspension?.items.map((item) => item.name)).toEqual([
      "Torque Rod Bush",
      "Bolt M16",
      "Washer 16mm",
      "Shock Absorber",
    ])

    const log = buildVehicleActivityLog({
      context: { since: "2026-09-01", interventions: [], workshopEvents: [], spares: groups },
      swaps: [],
    })
    const entry = log.find((item) => item.key === `spares-${suspension?.key}`)
    expect(entry?.summary).toBe("Suspension Spares · Torque Rod Bush (x2) + 3 items")
    expect(entry?.milestone).toBe("Suspension Spares · 22 Nov · Torque Rod Bush (+3 items)")
    expect(entry?.detail).toContain("Washer 16mm (x8)")

    const brake = log.find((item) => item.key === `spares-${groups[0]?.key}`)
    expect(brake?.title).toBe("Brake / Valve Spares")
    expect(brake?.summary).toBe("Brake / Valve Spares · Square Relay Valve + 1 item")
  })

  it("reads alignment results and keeps one alignment per date", () => {
    expect(workshopResultOf("WHEEL ALIGNMENT (FAILED) - Out of Square - Axle 1: -3.5 mm/m")).toBe("Failed")
    expect(workshopResultOf("WHEEL ALIGNMENT (OK) - Out of Square - Axle 2: 1 mm/m")).toBe("OK")
    expect(workshopResultOf("COMPLETED")).toBe("OK")
    expect(workshopResultOf(null)).toBeNull()

    const events = dedupeWorkshopEvents([
      { id: "workshop-1", date: "2026-11-18", label: "Wheel Alignment", result: "OK", outcome: "COMPLETED", notes: null },
      { id: "manual-1", date: "2026-11-18", label: "Wheel Alignment", result: null, outcome: null, notes: "dup" },
      { id: "manual-2", date: "2026-11-20", label: "Wheel Alignment", result: null, outcome: null, notes: null },
    ])
    expect(events.map((event) => event.id)).toEqual(["manual-2", "workshop-1"])
  })
})

describe("vehicle context: unified activity log", () => {
  const context = {
    since: "2026-09-09",
    interventions: [
      contextIntervention({ id: 1, baselineResetDate: "2026-11-28", resolutionNote: "Wheel Alignment" }),
      // Auto-cleared (no baseline) and active rows are not baseline resets.
      contextIntervention({ id: 2, resolutionNote: "Auto-cleared: latest reading back within limits" }),
      contextIntervention({ id: 3, status: "IN_WORKSHOP", resolvedAt: null }),
      contextIntervention({ id: 4, axleKey: "STEER", baselineResetDate: "2026-10-05", resolutionNote: "Tyre Rotated" }),
    ],
    workshopEvents: [
      {
        id: "workshop-9",
        date: "2026-11-18",
        label: "Wheel Alignment" as const,
        result: "OK" as const,
        outcome: "WHEEL ALIGNMENT (OK)",
        notes: null,
      },
    ],
    spares: groupSpares([spare({ materialName: "Torque Rod Bush", subEquipment: "Suspension" })]),
  }
  const swaps = [
    swapEvent({}),
    swapEvent({ axleKey: "DRIVE_1", axleLabel: "Drive 1", position: 5, movementDate: "2026-11-02", currDate: "2026-11-03" }),
    // Older than the 90-day window -> dropped.
    swapEvent({ position: 9, movementDate: "2026-08-01", currDate: "2026-08-02" }),
  ]
  const log = buildVehicleActivityLog({ context, swaps })

  it("merges all four sources newest-first", () => {
    expect(log.map((entry) => `${entry.date} ${entry.kind}`)).toEqual([
      "2026-11-28 BASELINE_RESET",
      "2026-11-24 SWAP",
      "2026-11-22 SPARES",
      "2026-11-18 WORKSHOP_EVENT",
      "2026-11-02 SWAP",
      "2026-10-05 BASELINE_RESET",
    ])
    expect(log[0]).toMatchObject({
      axleKey: "DRIVE_1",
      summary: "Drive 1 · Wheel Alignment",
      milestone: "Baseline Reset · 28 Nov · Wheel Alignment",
    })
    expect(log.find((entry) => entry.kind === "WORKSHOP_EVENT")).toMatchObject({
      axleKey: null,
      milestone: "Wheel Alignment · 18 Nov",
    })
    expect(log.find((entry) => entry.kind === "SPARES")?.axleKey).toBeNull()
  })

  it("filters All Vehicle vs Axle Only", () => {
    expect(filterActivityLog(log, "ALL", "DRIVE_1")).toHaveLength(log.length)
    expect(filterActivityLog(log, "AXLE", "DRIVE_1").map((entry) => `${entry.date} ${entry.kind}`)).toEqual([
      "2026-11-28 BASELINE_RESET",
      "2026-11-02 SWAP",
    ])
    expect(filterActivityLog(log, "AXLE", "DRIVE_2").map((entry) => entry.kind)).toEqual(["SWAP"])
    expect(filterActivityLog(log, "AXLE", null)).toEqual([])
  })
})

describe("vehicle context: 30-day history milestones", () => {
  const rows = ["2026-11-30", "2026-11-25", "2026-11-17", "2026-11-10"]
  const entry = (partial: Partial<ActivityEntry> & Pick<ActivityEntry, "key" | "kind" | "date">): ActivityEntry => ({
    axleKey: null,
    title: partial.key,
    summary: partial.key,
    milestone: partial.key,
    detail: [],
    ...partial,
  })

  it("slots milestones between the readings they fall between", () => {
    const slots = placeMilestones(
      rows,
      [
        entry({ key: "alignment", kind: "WORKSHOP_EVENT", date: "2026-11-18" }),
        entry({ key: "reset", kind: "BASELINE_RESET", date: "2026-11-25", axleKey: "DRIVE_1" }),
        entry({ key: "spares-new", kind: "SPARES", date: "2026-11-30" }),
        entry({ key: "spares-old", kind: "SPARES", date: "2026-11-10" }),
      ],
      "DRIVE_1"
    )
    // Newest-first: slot i renders directly above row i.
    expect(slots.map((slot) => slot.map((item) => item.key))).toEqual([
      ["spares-new"],
      ["reset"], // between 30 Nov (post-fix) and 25 Nov (pre-fix)
      ["alignment"], // between 25 Nov and 17 Nov
      ["spares-old"],
    ])
  })

  it("places post-inspection events at the top; excludes older entries, other axles' resets and swaps", () => {
    const slots = placeMilestones(
      rows,
      [
        entry({ key: "too-old", kind: "SPARES", date: "2026-11-09" }),
        entry({ key: "too-new", kind: "WORKSHOP_EVENT", date: "2026-12-01" }),
        entry({ key: "other-axle", kind: "BASELINE_RESET", date: "2026-11-20", axleKey: "STEER" }),
        entry({ key: "swap", kind: "SWAP", date: "2026-11-20", axleKey: "DRIVE_1" }),
      ],
      "DRIVE_1"
    )
    // Logged after the newest reading (30 Nov) → drawn above the newest row.
    expect(slots.map((slot) => slot.map((item) => item.key))).toEqual([["too-new"], [], [], []])
    expect(placeMilestones([], [entry({ key: "x", kind: "SPARES", date: "2026-11-20" })], "DRIVE_1")).toEqual([])
  })

  describe("earlierMilestones (31–90d strip)", () => {
    const oldest = "2026-11-10"

    it("returns older alignments, spares and selected-axle resets, newest-first", () => {
      const earlier = earlierMilestones(
        oldest,
        [
          entry({ key: "spares", kind: "SPARES", date: "2026-10-13" }),
          entry({ key: "alignment", kind: "WORKSHOP_EVENT", date: "2026-11-09" }),
          entry({ key: "reset", kind: "BASELINE_RESET", date: "2026-10-20", axleKey: "DRIVE_1" }),
          entry({ key: "oldest", kind: "SPARES", date: "2026-09-15" }),
        ],
        "DRIVE_1"
      )
      expect(earlier.map((item) => item.key)).toEqual(["alignment", "reset", "spares", "oldest"])
    })

    it("excludes rows on or after the oldest displayed date, other axles' resets and swaps", () => {
      const earlier = earlierMilestones(
        oldest,
        [
          entry({ key: "same-day", kind: "WORKSHOP_EVENT", date: "2026-11-10" }),
          entry({ key: "in-table", kind: "SPARES", date: "2026-11-20" }),
          entry({ key: "other-axle", kind: "BASELINE_RESET", date: "2026-10-20", axleKey: "STEER" }),
          entry({ key: "swap", kind: "SWAP", date: "2026-10-20", axleKey: "DRIVE_1" }),
        ],
        "DRIVE_1"
      )
      expect(earlier).toEqual([])
    })

    it("is empty when the table has no rows", () => {
      expect(
        earlierMilestones(null, [entry({ key: "x", kind: "SPARES", date: "2026-10-01" })], "DRIVE_1")
      ).toEqual([])
    })
  })
})

describe("tyre module access", () => {
  it("allows admins and the tyre_tread_health module only", () => {
    expect(hasTyreHealthAccess({ metadata: { role: "admin" } })).toBe(true)
    expect(hasTyreHealthAccess({ metadata: { modules: ["tyre_tread_health"] } })).toBe(true)
    expect(hasTyreHealthAccess({ metadata: { modules: ["spares_history", "workshop_analytics"] } })).toBe(false)
    expect(hasTyreHealthAccess({ metadata: { role: "workshop_technician" } })).toBe(false)
    expect(hasTyreHealthAccess(null)).toBe(false)
  })

  it("isolates only non-admins whose sole module is tyre_tread_health", () => {
    expect(isTyreOnlyUser({ metadata: { modules: ["tyre_tread_health"] } })).toBe(true)
    expect(
      isTyreOnlyUser({ metadata: { role: "workshop_technician", modules: ["tyre_tread_health"] } })
    ).toBe(true)
    expect(isTyreOnlyUser({ metadata: { role: "admin", modules: ["tyre_tread_health"] } })).toBe(false)
    expect(
      isTyreOnlyUser({ metadata: { modules: ["tyre_tread_health", "spares_history"] } })
    ).toBe(false)
    expect(isTyreOnlyUser({ metadata: { modules: ["spares_history"] } })).toBe(false)
    expect(isTyreOnlyUser({ metadata: { modules: [] } })).toBe(false)
    expect(isTyreOnlyUser({ metadata: {} })).toBe(false)
    expect(isTyreOnlyUser(null)).toBe(false)
  })
})

describe("triage queue grouped by vehicle", () => {
  const queueRow = (partial: Partial<TyreQueueRow> & Pick<TyreQueueRow, "fleetId" | "axleKey">): TyreQueueRow => ({
    key: `${partial.fleetId}|${partial.axleKey}`,
    assetType: "TRUCK",
    vehicleType: "Horse",
    axleLabel: partial.axleKey,
    severity: "RED",
    issueSummary: "Edge wear",
    issues: ["Edge wear"],
    routeTo: "WORKSHOP",
    swapMismatch: false,
    triggeringSwaps: [],
    latestDate: "2026-12-01",
    interventionId: null,
    interventionStatus: "OPEN",
    daysOpen: 1,
    returnedAfterFix: null,
    ...partial,
  })

  // Input already sorted as the overview sorts it (Drive 2 first: more days open).
  const rows: TyreQueueRow[] = [
    queueRow({
      fleetId: "MTL36",
      axleKey: "DRIVE_2",
      axleLabel: "Drive 2",
      interventionStatus: "IN_WORKSHOP",
      daysOpen: 9,
      issues: ["Twin mismatch P7/P8"],
      returnedAfterFix: { resetDate: "2026-11-20", note: "Re-paired", by: "Shiva" },
    }),
    queueRow({
      fleetId: "MTL40",
      axleKey: "STEER",
      axleLabel: "Steer",
      interventionStatus: null,
      daysOpen: 4,
    }),
    queueRow({
      fleetId: "MTL36",
      axleKey: "DRIVE_1",
      axleLabel: "Drive 1",
      severity: "AMBER",
      interventionStatus: "OPEN",
      daysOpen: 3,
      issues: ["Edge wear P3"],
    }),
  ]

  it("merges a vehicle's axles into one group ordered by layout", () => {
    const groups = groupQueueByVehicle(rows)
    expect(groups.map((group) => group.fleetId)).toEqual(["MTL36", "MTL40"])

    const [mtl36] = groups
    expect(mtl36.axles.map((axle) => axle.axleKey)).toEqual(["DRIVE_1", "DRIVE_2"])
    expect(mtl36).toMatchObject({
      assetType: "TRUCK",
      severity: "RED",
      primaryAxleKey: "DRIVE_1",
      daysOpen: 9,
      routes: ["WORKSHOP"],
      swapMismatch: false,
      returnedAfterFix: { resetDate: "2026-11-20" },
    })
    expect(groupInterventionStatusLabel(mtl36.axles)).toBe("1 Open · 1 In Workshop")
    expect(groupRouteLabel(mtl36)).toBe("Workshop")
  })

  it("passes single-axle vehicles through with their own status label", () => {
    const mtl40 = groupQueueByVehicle(rows)[1]
    expect(mtl40.axles).toHaveLength(1)
    expect(mtl40).toMatchObject({ severity: "RED", primaryAxleKey: "STEER", daysOpen: 4, returnedAfterFix: null })
    expect(groupInterventionStatusLabel(mtl40.axles)).toBe("Not dispatched")
    expect(groupInterventionStatusLabel([rows[0]])).toBe("In Workshop")
  })

  it("falls back to the first axle when every axle is dispatched, and flags mixed routes", () => {
    const [group] = groupQueueByVehicle([
      queueRow({ fleetId: "MT05", axleKey: "AXLE_3", interventionStatus: "IN_TYRE_BAY", routeTo: "TYRE_BAY", severity: "AMBER" }),
      queueRow({ fleetId: "MT05", axleKey: "AXLE_1", interventionStatus: "IN_WORKSHOP", severity: "AMBER" }),
    ])
    expect(group).toMatchObject({ primaryAxleKey: "AXLE_1", severity: "AMBER", routes: ["WORKSHOP", "TYRE_BAY"] })
    expect(groupRouteLabel(group)).toBe("Workshop & Tyre Bay")
  })

  it("builds the weekly PDF from grouped rows", () => {
    const now = new Date(Date.UTC(2026, 11, 3, 10))
    const overview = buildTyreHealthOverview({
      now,
      vehicles: [],
      interventions: [],
      anomalies: [],
      syncedThrough: { mmFile: null, movements: null },
    })
    const withRows = { ...overview, pullNow: rows.filter((row) => row.severity === "RED"), monitor: [rows[2]], queue: rows }
    for (const filter of TYRE_PDF_FILTERS) {
      expect(buildTyreWeeklyReportPdf(withRows, now, filter).pageCount).toBeGreaterThan(0)
    }
  })
})
