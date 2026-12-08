import { format } from "date-fns"
import { jsPDF } from "jspdf"
import autoTable, { type CellHookData } from "jspdf-autotable"

import {
  FOOTER_RESERVE,
  PAGE_MARGIN,
  drawFooters,
  drawHeaderBlock,
  drawKpiStrip,
  pdfText,
  type Kpi,
  type PttPdfResult,
  type Rgb,
} from "../ptt/report-pdf"
import {
  AXLE_LAYOUTS,
  axleLabelOf,
  interventionStatusLabelOf,
  routeLabelOf,
} from "./constants"
import { formatIsoDay, swapTriggerText } from "./messages"
import type { TyreHealthOverview, TyreInterventionRow, TyreQueueRow } from "./overview"
import { daysBetweenIso, type VehicleAnalysis } from "./rules"

// jsPDF outputs of the Tyre Tread Health module, sharing the PTT exports'
// header / KPI / footer branding. Pure builders: they return the PDF bytes;
// the browser download lives in the workspace component.

export const TYRE_WEEKLY_REPORT_TITLE = "Tyre Tread Health — Weekly Report"
export const TYRE_CHECK_SLIP_TITLE = "Tyre Tread Check Slip"

const RED_FILL: Rgb = [254, 226, 226]
const RED_TEXT: Rgb = [153, 27, 27]
const AMBER_FILL: Rgb = [254, 243, 199]
const AMBER_TEXT: Rgb = [146, 64, 14]
const BLUE_FILL: Rgb = [219, 234, 254]
const BLUE_TEXT: Rgb = [30, 64, 175]
const GREEN_FILL: Rgb = [209, 250, 229]
const GREEN_TEXT: Rgb = [6, 95, 70]

function newTyreDoc(title: string, orientation: "landscape" | "portrait"): jsPDF {
  const doc = new jsPDF({ orientation, unit: "mm", format: "a4" })
  doc.setProperties({
    title: title.replace(/—/g, "-"),
    subject: "Tyre Tread Health & Balance",
    author: "Miloto Transport Limited",
    creator: "Miloto WS Intel",
  })
  return doc
}

function kpi(label: string, count: number, fill: Rgb, text: Rgb): Kpi {
  return count > 0 ? { label, value: String(count), fill, text } : { label, value: String(count) }
}

function sectionTitle(doc: jsPDF, y: number, title: string): number {
  const pageHeight = doc.internal.pageSize.getHeight()
  let top = y
  if (top > pageHeight - FOOTER_RESERVE - 30) {
    doc.addPage()
    top = 16
  }
  doc.setFont("helvetica", "bold")
  doc.setFontSize(11)
  doc.setTextColor(20, 20, 20)
  doc.text(pdfText(title), PAGE_MARGIN, top)
  return top + 2
}

function lastTableBottom(doc: jsPDF, fallback: number): number {
  const withTable = doc as jsPDF & { lastAutoTable?: { finalY: number } }
  return withTable.lastAutoTable?.finalY ?? fallback
}

function emptyRow(text: string, colSpan: number) {
  return [
    [
      {
        content: text,
        colSpan,
        styles: { halign: "center" as const, fontStyle: "italic" as const, textColor: 120 },
      },
    ],
  ]
}

function daysSince(iso: string | null, today: string): string {
  if (!iso) return "—"
  return String(Math.max(0, daysBetweenIso(iso.slice(0, 10), today)))
}

function severityCell(row: TyreQueueRow): string {
  return row.severity === "RED" ? "RED" : "AMBER"
}

function paintSeverityColumn(column: number) {
  return (cell: CellHookData) => {
    if (cell.section !== "body" || cell.column.index !== column) return
    const value = String(cell.cell.raw)
    if (value === "RED") {
      cell.cell.styles.fillColor = RED_FILL
      cell.cell.styles.textColor = RED_TEXT
      cell.cell.styles.fontStyle = "bold"
    } else if (value === "AMBER") {
      cell.cell.styles.fillColor = AMBER_FILL
      cell.cell.styles.textColor = AMBER_TEXT
      cell.cell.styles.fontStyle = "bold"
    }
  }
}

function interventionLabel(row: TyreInterventionRow): string {
  return `${row.fleetId} · ${axleLabelOf(row.axleKey)}`
}

export function tyreWeeklyReportFileName(generatedAt: Date): string {
  return `Tyre_Tread_Health_Weekly_${format(generatedAt, "yyyy-MM-dd")}.pdf`
}

/** 1-click weekly A4 executive / workshop summary. */
export function buildTyreWeeklyReportPdf(
  overview: TyreHealthOverview,
  generatedAt: Date = new Date()
): PttPdfResult {
  const title = TYRE_WEEKLY_REPORT_TITLE
  const doc = newTyreDoc(title, "landscape")
  const today = format(generatedAt, "yyyy-MM-dd")
  const periodStart = format(new Date(generatedAt.getTime() - 7 * 86_400_000), "yyyy-MM-dd")
  const printable = doc.internal.pageSize.getWidth() - PAGE_MARGIN * 2

  const headerBottom = drawHeaderBlock(
    doc,
    pdfText(title),
    [
      `Period: ${formatIsoDay(periodStart)} - ${formatIsoDay(today)}`,
      `mm File synced through: ${formatIsoDay(overview.syncedThrough.mmFile)}   |   Movements synced through: ${formatIsoDay(overview.syncedThrough.movements)}`,
    ],
    generatedAt
  )
  const kpiBottom = drawKpiStrip(doc, headerBottom + 4, [
    kpi("Pull Now (Red axles)", overview.kpis.pullNow, RED_FILL, RED_TEXT),
    kpi("Monitor (Amber axles)", overview.kpis.monitor, AMBER_FILL, AMBER_TEXT),
    kpi("Swap Mismatches (Tyre Bay)", overview.kpis.swapMismatches, BLUE_FILL, BLUE_TEXT),
    kpi("In Workshop / Tyre Bay", overview.kpis.inWorkshopOrBay, BLUE_FILL, BLUE_TEXT),
    kpi("Resolved (This Month)", overview.kpis.resolvedThisMonth, GREEN_FILL, GREEN_TEXT),
  ])

  const tableDefaults = {
    margin: { top: 14, left: PAGE_MARGIN, right: PAGE_MARGIN, bottom: FOOTER_RESERVE },
    tableWidth: printable,
    styles: { fontSize: 8, cellPadding: 1.6, overflow: "linebreak" as const },
    headStyles: { fillColor: [30, 41, 59] as Rgb, textColor: 255 },
  }

  // Workshop (mechanical) and Tyre Bay (swap mismatch) actions stay apart.
  const mechanical = [...overview.pullNow, ...overview.monitor]
  let y = sectionTitle(doc, kpiBottom + 9, "Workshop — Mechanical Red / Amber Axles")
  autoTable(doc, {
    ...tableDefaults,
    startY: y + 2,
    head: [["Asset & Axle", "Status", "Plain-English Issue", "Route To", "Intervention", "Days Open"]],
    columnStyles: { 0: { cellWidth: 34 }, 1: { cellWidth: 18 }, 3: { cellWidth: 42 }, 4: { cellWidth: 28 }, 5: { cellWidth: 18, halign: "right" } },
    body:
      mechanical.length === 0
        ? emptyRow("No axles are mechanically flagged.", 6)
        : mechanical.map((row) => [
            pdfText(`${row.fleetId} · ${row.axleLabel}`),
            severityCell(row),
            pdfText(row.issueSummary),
            pdfText(routeLabelOf(row.routeTo, row.swapMismatch)),
            interventionStatusLabelOf(row.interventionStatus),
            String(row.daysOpen),
          ]),
    didParseCell: paintSeverityColumn(1),
  })

  y = sectionTitle(doc, lastTableBottom(doc, y) + 9, "Tyre Bay — Swap Mismatches")
  autoTable(doc, {
    ...tableDefaults,
    startY: y + 2,
    head: [["Asset & Axle", "Status", "Imbalance Created", "Triggering Swap", "Intervention", "Days Open"]],
    columnStyles: { 0: { cellWidth: 34 }, 1: { cellWidth: 18 }, 3: { cellWidth: 62 }, 4: { cellWidth: 28 }, 5: { cellWidth: 18, halign: "right" } },
    body:
      overview.swapMismatches.length === 0
        ? emptyRow("No axles are imbalanced due to tyre swaps.", 6)
        : overview.swapMismatches.map((row) => [
            pdfText(`${row.fleetId} · ${row.axleLabel}`),
            severityCell(row),
            pdfText(row.issues.map((issue) => `• ${issue}`).join("\n")),
            pdfText(
              row.triggeringSwaps.length === 0
                ? `Swap on ${formatIsoDay(row.latestDate)}`
                : row.triggeringSwaps.map((swap) => swapTriggerText(swap, { ascii: true })).join("\n")
            ),
            interventionStatusLabelOf(row.interventionStatus),
            String(row.daysOpen),
          ]),
    didParseCell: paintSeverityColumn(1),
  })

  const dispatched = overview.activeInterventions.filter(
    (row) => row.status === "IN_WORKSHOP" || row.status === "IN_TYRE_BAY"
  )
  y = sectionTitle(doc, lastTableBottom(doc, y) + 9, "Active Workshop / Tyre Bay Interventions")
  autoTable(doc, {
    ...tableDefaults,
    startY: y + 2,
    head: [["Asset & Axle", "Severity", "Status", "Dispatched", "Days Open", "Issue"]],
    columnStyles: { 0: { cellWidth: 34 }, 1: { cellWidth: 18 }, 2: { cellWidth: 26 }, 3: { cellWidth: 26 }, 4: { cellWidth: 18, halign: "right" } },
    body:
      dispatched.length === 0
        ? emptyRow("Nothing is currently in the workshop or tyre bay.", 6)
        : dispatched.map((row) => [
            pdfText(interventionLabel(row)),
            row.severity,
            interventionStatusLabelOf(row.status),
            formatIsoDay(row.dispatchedAt),
            daysSince(row.createdAt, today),
            pdfText(row.issueSummary),
          ]),
  })

  const resolved = overview.recentlyResolved.filter(
    (row) => row.resolvedAt !== null && row.resolvedAt.slice(0, 10) >= periodStart
  )
  y = sectionTitle(doc, lastTableBottom(doc, y) + 9, "Resolved Fixes This Period")
  autoTable(doc, {
    ...tableDefaults,
    startY: y + 2,
    head: [["Asset & Axle", "Severity", "Resolved", "Baseline Reset", "Resolution Note"]],
    columnStyles: { 0: { cellWidth: 34 }, 1: { cellWidth: 18 }, 2: { cellWidth: 26 }, 3: { cellWidth: 28 } },
    body:
      resolved.length === 0
        ? emptyRow("No fixes were closed in the last 7 days.", 5)
        : resolved.map((row) => [
            pdfText(interventionLabel(row)),
            row.severity,
            formatIsoDay(row.resolvedAt),
            formatIsoDay(row.baselineResetDate),
            pdfText(row.resolutionNote ?? ""),
          ]),
  })

  drawFooters(doc, generatedAt)
  return {
    fileName: tyreWeeklyReportFileName(generatedAt),
    title,
    buffer: doc.output("arraybuffer"),
    pageCount: doc.getNumberOfPages(),
  }
}

function wheelText(vehicle: VehicleAnalysis, positions: readonly number[]): string {
  return positions
    .map((position) => {
      const wheel = vehicle.wheels.find((entry) => entry.position === position)
      return wheel ? `P${position} ${wheel.mmIn}|${wheel.mmOut}` : `P${position} -`
    })
    .join("   ")
}

export function tyreCheckSlipFileName(fleetId: string, generatedAt: Date): string {
  return `Tyre_Check_Slip_${fleetId}_${format(generatedAt, "yyyy-MM-dd")}.pdf`
}

/** Printable single-vehicle A4 slip for the workshop floor. */
export function buildTyreCheckSlipPdf(
  vehicle: VehicleAnalysis,
  generatedAt: Date = new Date()
): PttPdfResult {
  const title = TYRE_CHECK_SLIP_TITLE
  const doc = newTyreDoc(title, "portrait")
  const printable = doc.internal.pageSize.getWidth() - PAGE_MARGIN * 2
  const headerBottom = drawHeaderBlock(
    doc,
    `${title}: ${vehicle.fleetId}`,
    [
      pdfText(
        `${vehicle.assetType === "TRUCK" ? "Truck" : "Trailer"} · ${vehicle.axleConfig.replace("_", " ")}${vehicle.vehicleType ? ` · ${vehicle.vehicleType}` : ""}`
      ),
      `Latest mm check: ${formatIsoDay(vehicle.latestDate)}`,
    ],
    generatedAt
  )

  const layout = AXLE_LAYOUTS[vehicle.axleConfig]
  autoTable(doc, {
    startY: headerBottom + 6,
    margin: { left: PAGE_MARGIN, right: PAGE_MARGIN, bottom: FOOTER_RESERVE },
    tableWidth: printable,
    styles: { fontSize: 8.5, cellPadding: 1.8 },
    headStyles: { fillColor: [30, 41, 59], textColor: 255 },
    head: [["Axle", "Left (IN|OUT mm)", "Right (IN|OUT mm)", "L avg", "R avg", "Gap", "Status"]],
    body: layout.map((definition) => {
      const state = vehicle.axles.find((axle) => axle.key === definition.key)
      return [
        definition.label,
        wheelText(vehicle, definition.left),
        wheelText(vehicle, definition.right),
        state?.leftAvg?.toFixed(1) ?? "-",
        state?.rightAvg?.toFixed(1) ?? "-",
        state?.lrGap?.toFixed(1) ?? "-",
        state?.status ?? "GREEN",
      ]
    }),
    didParseCell: (cell) => {
      if (cell.section !== "body" || cell.column.index !== 6) return
      const value = String(cell.cell.raw)
      const fill = value === "RED" ? RED_FILL : value === "AMBER" ? AMBER_FILL : GREEN_FILL
      const text = value === "RED" ? RED_TEXT : value === "AMBER" ? AMBER_TEXT : GREEN_TEXT
      cell.cell.styles.fillColor = fill
      cell.cell.styles.textColor = text
      cell.cell.styles.fontStyle = "bold"
    },
  })

  let y = lastTableBottom(doc, headerBottom) + 8
  doc.setFont("helvetica", "bold")
  doc.setFontSize(11)
  doc.setTextColor(20, 20, 20)
  doc.text("Flagged issues", PAGE_MARGIN, y)
  y += 5
  doc.setFont("helvetica", "normal")
  doc.setFontSize(9)
  const issues = vehicle.findings.flatMap((finding) =>
    finding.issues.map(
      (issue) =>
        `[${issue.severity}] ${finding.axleLabel}${finding.swapMismatch ? " (Tyre Bay - Swap Mismatch)" : ""}: ${issue.message}`
    )
  )
  if (issues.length === 0) {
    doc.text("No axle is flagged. Routine check only.", PAGE_MARGIN, y)
    y += 5
  }
  for (const issue of issues) {
    const lines = doc.splitTextToSize(pdfText(`• ${issue}`), printable) as string[]
    doc.text(lines, PAGE_MARGIN, y)
    y += lines.length * 4.2
  }

  const positions = layout.flatMap((definition) => [...definition.left, ...definition.right])
  autoTable(doc, {
    startY: y + 4,
    margin: { left: PAGE_MARGIN, right: PAGE_MARGIN, bottom: FOOTER_RESERVE },
    tableWidth: printable,
    styles: { fontSize: 7, cellPadding: 1.2, halign: "center" },
    headStyles: { fillColor: [71, 85, 105], textColor: 255 },
    head: [["Date", ...positions.map((position) => `P${position}`)]],
    // Last 6 dates keep the workshop slip on a single A4 page.
    body: vehicle.recentSnapshots.slice(-6).map((snapshot) => [
      formatIsoDay(snapshot.date),
      ...positions.map((position) => {
        const reading = snapshot.readings[position]
        return reading ? `${reading.mmIn}|${reading.mmOut}` : "-"
      }),
    ]),
  })

  y = lastTableBottom(doc, y) + 10
  doc.setFont("helvetica", "bold")
  doc.setFontSize(11)
  doc.text("Workshop checks", PAGE_MARGIN, y)
  doc.setFont("helvetica", "normal")
  doc.setFontSize(9.5)
  const checks = [
    "Tyre pressures checked & set",
    "Wheel alignment / tracking checked",
    "Bushes, kingpins & suspension inspected",
    "Twin pairs matched (re-paired if needed)",
    "mm re-measured after work (IN | OUT)",
  ]
  checks.forEach((check, index) => {
    const rowY = y + 7 + index * 7
    doc.rect(PAGE_MARGIN, rowY - 3.5, 4, 4)
    doc.text(check, PAGE_MARGIN + 7, rowY)
  })
  const signY = y + 7 + checks.length * 7 + 8
  doc.setDrawColor(120, 120, 120)
  const third = printable / 3
  ;["Technician", "Date", "Signature"].forEach((label, index) => {
    const x = PAGE_MARGIN + index * third
    doc.line(x, signY, x + third - 6, signY)
    doc.text(label, x, signY + 4.5)
  })

  drawFooters(doc, generatedAt)
  return {
    fileName: tyreCheckSlipFileName(vehicle.fleetId, generatedAt),
    title,
    buffer: doc.output("arraybuffer"),
    pageCount: doc.getNumberOfPages(),
  }
}
