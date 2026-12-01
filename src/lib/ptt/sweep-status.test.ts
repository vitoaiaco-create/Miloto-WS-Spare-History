import type { Workbook } from "exceljs"
import { describe, expect, it } from "vitest"

import {
  buildPttReportData,
  type PttReportCase,
  type PttReportLedgerRow,
} from "./report-data"
import { PTT_WORKBOOK_SHEET_NAMES, buildPttWorkbook } from "./report-excel"
import { buildExecutiveDirectivesPdf, buildFaultReportPdf } from "./report-pdf"
import {
  FLEET_EXCEPTIONS,
  baselineOnlyCase,
  closedCase,
  mtl41Case,
  scanFault,
} from "./report-fixtures"
import {
  SWEEP_OUTCOMES,
  SWEEP_OUTCOME_PRIMARY,
  resolveSweepStatus,
  type SweepStatusInput,
} from "./sweep-status"
import { WORKS_TRACKER_SHEET_NAMES, buildWorksTrackerWorkbook } from "./works-tracker-excel"
import { buildWorksTrackerData, type PttWorksTrackerInput } from "./works-tracker-data"
import { buildWorksTrackerPdf } from "./works-tracker-pdf"

const NOW = new Date(2026, 10, 26, 12, 0)

const base: SweepStatusInput = {
  hasBaseline: true,
  hasAfterScan: true,
  acceptedResiduals: false,
  clearedCount: 0,
  outstandingCount: 0,
}

describe("resolveSweepStatus", () => {
  it.each([
    [{ ...base, hasBaseline: false, hasAfterScan: false }, "PENDING - Awaiting Baseline"],
    [{ ...base, hasAfterScan: false, outstandingCount: 3 }, "PARTIAL - Awaiting After-Scan"],
    [{ ...base, clearedCount: 0, outstandingCount: 2 }, "COMPLETE - Unresolved (No Progress)"],
    [{ ...base, clearedCount: 4, outstandingCount: 5 }, "COMPLETE - Outstanding (Action Required)"],
    [
      { ...base, acceptedResiduals: true, clearedCount: 4, outstandingCount: 5 },
      "COMPLETE - Closed (Accepted Residuals)",
    ],
    [{ ...base, clearedCount: 3, outstandingCount: 0 }, "COMPLETE - Clean Closure"],
    // A manager release from the baseline alone still finishes the sweep.
    [
      { ...base, hasAfterScan: false, acceptedResiduals: true, outstandingCount: 1 },
      "COMPLETE - Closed (Accepted Residuals)",
    ],
    // Nothing actionable left (and nothing cleared) is still a clean closure.
    [{ ...base }, "COMPLETE - Clean Closure"],
  ])("%o -> %s", (input, label) => {
    const status = resolveSweepStatus(input)
    expect(status.label).toBe(label)
    expect(status.label).toBe(`${status.primary} - ${status.outcome}`)
    expect(SWEEP_OUTCOME_PRIMARY[status.outcome]).toBe(status.primary)
  })

  it("uses ASCII hyphens only (PDF safe)", () => {
    for (const outcome of SWEEP_OUTCOMES) {
      expect(outcome).not.toMatch(/[–—]/)
    }
  })
})

// --- One fixture per state, rendered by every surface ------------------------

const ledger: PttReportLedgerRow[] = []

const noProgressCase = (): PttReportCase =>
  baselineOnlyCase(["MID144|PID84|FMI2"], {
    id: 30,
    fleetId: "MTL113",
    status: "IN_PROGRESS",
    caseStatus: "REJECTED_NO_PROGRESS",
    verificationScans: [
      {
        id: 31,
        scannedAt: new Date(2026, 10, 25, 10, 0),
        caseStatus: "REJECTED_NO_PROGRESS",
        verificationAudit: null,
        scanFaults: [
          scanFault("MID144|PID84|FMI2", {
            reconciliationBucket: "PERSISTING_OPEN",
            severity: "CRITICAL",
          }),
        ],
      },
    ],
  })

/** Fleet No. -> the unified label every surface must print. */
const EXPECTED: Record<string, string> = {
  MTL99: "PENDING - Awaiting Baseline",
  MTL07: "PARTIAL - Awaiting After-Scan",
  MTL113: "COMPLETE - Unresolved (No Progress)",
  // Stored verdict PARTIAL_BLOCKED: used to print "PARTIAL / BLOCKED" here.
  MTL41: "COMPLETE - Outstanding (Action Required)",
  MTL63: "COMPLETE - Closed (Accepted Residuals)",
  MTL02: "COMPLETE - Clean Closure",
  // Baseline-only manager closure.
  MTL72: "COMPLETE - Closed (Accepted Residuals)",
}

function fixtureInput(): PttWorksTrackerInput {
  return {
    sessions: [
      baselineOnlyCase(["MID128|PID94|FMI5", "MID144|PPID3|FMI4"]),
      noProgressCase(),
      mtl41Case(),
      mtl41Case({
        id: 40,
        fleetId: "MTL63",
        status: "VERIFIED_CLOSED",
        caseStatus: "CLOSED_ACCEPTED_RESIDUALS",
        closureReasonCategory: "MANAGER_RELEASE",
        closureNote: "Released by the workshop manager",
        closedAt: new Date(2026, 10, 25, 9, 0),
      }),
      closedCase(["MID128|PID94|FMI5"]),
      baselineOnlyCase(["MID144|PPID3|FMI4"], {
        id: 50,
        fleetId: "MTL72",
        caseStatus: "CLOSED_ACCEPTED_RESIDUALS",
        closureReasonCategory: "DEFERRED_TO_PM",
        closureNote: "Monitor-only fault, deferred to PM",
        closedAt: new Date(2026, 10, 25, 16, 0),
      }),
    ],
    ledger,
    exceptions: FLEET_EXCEPTIONS,
    roster: ["MTL99", "MTL07", "MTL113", "MTL41", "MTL63", "MTL02", "MTL72"].map(
      (fleetId) => ({ fleetId, generation: "FH_V3" as const })
    ),
  }
}

/** Header -> value rows of a worksheet (row 1 is the header). */
function sheetRecords(workbook: Workbook, name: string): Record<string, unknown>[] {
  const sheet = workbook.getWorksheet(name)
  if (!sheet) throw new Error(`Missing sheet ${name}`)
  const header: string[] = []
  sheet.getRow(1).eachCell((cell, column) => {
    header[column - 1] = String(cell.value)
  })
  const records: Record<string, unknown>[] = []
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return
    const record: Record<string, unknown> = {}
    header.forEach((label, index) => {
      record[label] = row.getCell(index + 1).value
    })
    records.push(record)
  })
  return records
}

const pdfSource = (buffer: ArrayBuffer) => Buffer.from(buffer).toString("latin1")

describe("unified status: identical on every surface", () => {
  const input = fixtureInput()
  const tracker = buildWorksTrackerData(input, undefined, NOW)
  const report = buildPttReportData(input, { scope: "LATEST_ALL" }, NOW)

  it("Works Tracker rows", () => {
    expect(tracker.rows).toHaveLength(Object.keys(EXPECTED).length)
    for (const row of tracker.rows) {
      expect(row.statusLabel, row.fleetId).toBe(EXPECTED[row.fleetId])
      expect(row.statusLabel).toBe(`${row.trackerStatus} - ${row.closureOutcome}`)
    }
  })

  it("Fault Report / Executive Directives trucks and fault rows", () => {
    const scanned = Object.keys(EXPECTED).filter((id) => id !== "MTL99")
    expect(report.trucks.map((t) => t.fleetId).sort()).toEqual([...scanned].sort())
    for (const truck of report.trucks) {
      expect(truck.statusLabel, truck.fleetId).toBe(EXPECTED[truck.fleetId])
      expect(truck.sweepStatus.label).toBe(truck.statusLabel)
    }
    expect(report.faultRows.length).toBeGreaterThan(0)
    for (const row of report.faultRows) {
      expect(row.sweepStatusLabel, row.fleetId).toBe(EXPECTED[row.fleetId])
    }
  })

  it("never changes with the export's severity filter", () => {
    const critical = buildPttReportData(
      input,
      { scope: "LATEST_ALL", severities: ["CRITICAL"] },
      NOW
    )
    expect(critical.trucks.length).toBeGreaterThan(0)
    for (const truck of critical.trucks) {
      expect(truck.statusLabel, truck.fleetId).toBe(EXPECTED[truck.fleetId])
    }
  })

  it("3-tab workbook: Executive Case Status and Fault Register Truck Status", async () => {
    const workbook = await buildPttWorkbook(report)
    const executive = sheetRecords(workbook, PTT_WORKBOOK_SHEET_NAMES[0])
    expect(executive).toHaveLength(report.trucks.length)
    for (const row of executive) {
      const fleetId = String(row["Fleet No."])
      expect(row["Case Status"], fleetId).toBe(EXPECTED[fleetId])
    }
    const register = sheetRecords(workbook, PTT_WORKBOOK_SHEET_NAMES[1])
    expect(register.length).toBeGreaterThan(0)
    for (const row of register) {
      const fleetId = String(row["Fleet No."])
      expect(row["Truck Status"], fleetId).toBe(EXPECTED[fleetId])
    }
  })

  it("Works Tracker workbook status + outcome columns", async () => {
    const workbook = await buildWorksTrackerWorkbook(tracker)
    const rows = sheetRecords(workbook, WORKS_TRACKER_SHEET_NAMES[0])
    expect(rows).toHaveLength(tracker.rows.length)
    for (const row of rows) {
      const fleetId = String(row["Fleet No."])
      expect(`${String(row["Tracker Status"])} - ${String(row["Closure Outcome"])}`, fleetId).toBe(
        EXPECTED[fleetId]
      )
    }
  })

  it("keeps the KPI tallies reconciled with the outcomes", () => {
    const { kpis } = tracker
    expect(kpis).toMatchObject({
      totalFleet: 7,
      completeCount: 5,
      partialCount: 1,
      pendingCount: 1,
      cleanClosureCount: 1,
      closedAcceptedResidualsCount: 2,
      residualFaultsTrucksCount: 2,
    })
    expect(
      kpis.cleanClosureCount + kpis.closedAcceptedResidualsCount + kpis.residualFaultsTrucksCount
    ).toBe(kpis.completeCount)
  })

  it("prints the unified words in every PDF, never the old vocabulary", () => {
    const sources = [
      pdfSource(buildWorksTrackerPdf(tracker).buffer),
      pdfSource(buildExecutiveDirectivesPdf(report).buffer),
      pdfSource(buildFaultReportPdf(report).buffer),
    ]
    for (const source of sources) {
      for (const word of ["COMPLETE", "PARTIAL", "Awaiting After-Scan", "Outstanding", "Unresolved"]) {
        expect(source).toContain(word)
      }
      for (const old of ["PARTIAL / BLOCKED", "NO PROGRESS", "Fault Clearance Pending", "VERIFIED CLOSED"]) {
        expect(source).not.toContain(old)
      }
    }
  })
})
