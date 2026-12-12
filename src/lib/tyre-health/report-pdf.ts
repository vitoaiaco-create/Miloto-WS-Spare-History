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
import { AXLE_LAYOUTS, axleLabelOf, interventionStatusLabelOf } from "./constants"
import { formatIsoDay, swapTriggerText } from "./messages"
import {
  groupAxleLabels,
  groupInterventionStatusLabel,
  groupQueueByVehicle,
  groupRouteLabel,
  type TyreHealthOverview,
  type TyreInterventionRow,
  type TyreQueueRow,
  type TyreVehicleQueueGroup,
} from "./overview"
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

function severityCell(group: TyreVehicleQueueGroup): string {
  return group.severity === "RED" ? "RED" : "AMBER"
}

/** `MTL36 · Drive 1, Drive 2` */
function groupAssetCell(group: TyreVehicleQueueGroup): string {
  return pdfText(`${group.fleetId} · ${groupAxleLabels(group)}`)
}

/**
 * Lines per axle; with several axles each block is prefixed `Drive 1:` so
 * every flagged axle reads cleanly in one vehicle row.
 */
function perAxleCell(group: TyreVehicleQueueGroup, lines: (axle: TyreQueueRow) => string[]): string {
  if (group.axles.length === 1) return pdfText(lines(group.axles[0]).join("\n"))
  return pdfText(
    group.axles.map((axle) => [`${axle.axleLabel}:`, ...lines(axle)].join("\n")).join("\n")
  )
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

export type TyrePdfReportFilter =
  | "ALL_OPEN"
  | "PULL_NOW"
  | "MONITOR"
  | "SWAP_MISMATCHES"
  | "DISPATCHED"

export const TYRE_PDF_FILTERS: readonly TyrePdfReportFilter[] = [
  "ALL_OPEN",
  "PULL_NOW",
  "MONITOR",
  "SWAP_MISMATCHES",
  "DISPATCHED",
]

/** Printed in the PDF header so the reader knows which slice it covers. */
export const TYRE_PDF_FILTER_LABEL: Record<TyrePdfReportFilter, string> = {
  ALL_OPEN: "All open items",
  PULL_NOW: "Pull Now only (Mechanical Red units)",
  MONITOR: "Monitor only (Mechanical Amber units)",
  SWAP_MISMATCHES: "Swap Mismatches only (Tyre Bay)",
  DISPATCHED: "In Workshop / Tyre Bay only",
}

const FILTER_FILE_SUFFIX: Record<TyrePdfReportFilter, string> = {
  ALL_OPEN: "",
  PULL_NOW: "_PullNow",
  MONITOR: "_Monitor",
  SWAP_MISMATCHES: "_SwapMismatches",
  DISPATCHED: "_InWorkshopBay",
}

export function tyreWeeklyReportFileName(
  generatedAt: Date,
  filter: TyrePdfReportFilter = "ALL_OPEN"
): string {
  return `Tyre_Tread_Health_Weekly_${format(generatedAt, "yyyy-MM-dd")}${FILTER_FILE_SUFFIX[filter]}.pdf`
}

type TableDefaults = {
  margin: { top: number; left: number; right: number; bottom: number }
  tableWidth: number
  styles: { fontSize: number; cellPadding: number; overflow: "linebreak" }
  headStyles: { fillColor: Rgb; textColor: number }
}

/** Draws a section title + table at `y`; returns the table's bottom. */
type SectionDrawer = (doc: jsPDF, y: number, defaults: TableDefaults) => number

function mechanicalSection(title: string, rows: TyreQueueRow[], emptyText: string): SectionDrawer {
  const groups = groupQueueByVehicle(rows)
  return (doc, top, defaults) => {
    const y = sectionTitle(doc, top, title)
    autoTable(doc, {
      ...defaults,
      startY: y + 2,
      head: [["Asset & Axle", "Status", "Plain-English Issue", "Route To", "Intervention", "Days Open"]],
      columnStyles: { 0: { cellWidth: 34 }, 1: { cellWidth: 18 }, 3: { cellWidth: 42 }, 4: { cellWidth: 28 }, 5: { cellWidth: 18, halign: "right" } },
      body:
        groups.length === 0
          ? emptyRow(emptyText, 6)
          : groups.map((group) => [
              groupAssetCell(group),
              severityCell(group),
              group.axles.length === 1
                ? pdfText(group.axles[0].issueSummary)
                : perAxleCell(group, (axle) => [axle.issueSummary]),
              pdfText(groupRouteLabel(group)),
              pdfText(groupInterventionStatusLabel(group.axles)),
              String(group.daysOpen),
            ]),
      didParseCell: paintSeverityColumn(1),
    })
    return lastTableBottom(doc, y)
  }
}

function swapMismatchSection(rows: TyreQueueRow[]): SectionDrawer {
  const groups = groupQueueByVehicle(rows)
  return (doc, top, defaults) => {
    const y = sectionTitle(doc, top, "Tyre Bay — Swap Mismatches")
    autoTable(doc, {
      ...defaults,
      startY: y + 2,
      head: [["Asset & Axle", "Status", "Imbalance Created", "Triggering Swap", "Intervention", "Days Open"]],
      columnStyles: { 0: { cellWidth: 34 }, 1: { cellWidth: 18 }, 3: { cellWidth: 62 }, 4: { cellWidth: 28 }, 5: { cellWidth: 18, halign: "right" } },
      body:
        groups.length === 0
          ? emptyRow("No axles are imbalanced due to tyre swaps.", 6)
          : groups.map((group) => [
              groupAssetCell(group),
              severityCell(group),
              perAxleCell(group, (axle) => axle.issues.map((issue) => `• ${issue}`)),
              perAxleCell(group, (axle) =>
                axle.triggeringSwaps.length === 0
                  ? [`Swap on ${formatIsoDay(axle.latestDate)}`]
                  : axle.triggeringSwaps.map((swap) => swapTriggerText(swap, { ascii: true }))
              ),
              pdfText(groupInterventionStatusLabel(group.axles)),
              String(group.daysOpen),
            ]),
      didParseCell: paintSeverityColumn(1),
    })
    return lastTableBottom(doc, y)
  }
}

function dispatchedSection(rows: TyreInterventionRow[], today: string): SectionDrawer {
  return (doc, top, defaults) => {
    const y = sectionTitle(doc, top, "Active Workshop / Tyre Bay Interventions")
    autoTable(doc, {
      ...defaults,
      startY: y + 2,
      head: [["Asset & Axle", "Severity", "Status", "Dispatched", "Days Open", "Issue"]],
      columnStyles: { 0: { cellWidth: 34 }, 1: { cellWidth: 18 }, 2: { cellWidth: 26 }, 3: { cellWidth: 26 }, 4: { cellWidth: 18, halign: "right" } },
      body:
        rows.length === 0
          ? emptyRow("Nothing is currently in the workshop or tyre bay.", 6)
          : rows.map((row) => [
              pdfText(interventionLabel(row)),
              row.severity,
              interventionStatusLabelOf(row.status),
              formatIsoDay(row.dispatchedAt),
              daysSince(row.createdAt, today),
              pdfText(row.issueSummary),
            ]),
    })
    return lastTableBottom(doc, y)
  }
}

function resolvedSection(rows: TyreInterventionRow[]): SectionDrawer {
  return (doc, top, defaults) => {
    const y = sectionTitle(doc, top, "Resolved Fixes This Period")
    autoTable(doc, {
      ...defaults,
      startY: y + 2,
      head: [["Asset & Axle", "Severity", "Resolved", "Baseline Reset", "Resolution Note"]],
      columnStyles: { 0: { cellWidth: 34 }, 1: { cellWidth: 18 }, 2: { cellWidth: 26 }, 3: { cellWidth: 28 } },
      body:
        rows.length === 0
          ? emptyRow("No fixes were closed in the last 7 days.", 5)
          : rows.map((row) => [
              pdfText(interventionLabel(row)),
              row.severity,
              formatIsoDay(row.resolvedAt),
              formatIsoDay(row.baselineResetDate),
              pdfText(row.resolutionNote ?? ""),
            ]),
    })
    return lastTableBottom(doc, y)
  }
}

/**
 * 1-click weekly A4 executive / workshop summary. `filter` narrows the
 * tables to one status slice (named in the header and the file name);
 * the KPI strip always shows the whole picture.
 */
export function buildTyreWeeklyReportPdf(
  overview: TyreHealthOverview,
  generatedAt: Date = new Date(),
  filter: TyrePdfReportFilter = "ALL_OPEN"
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
      `Report: ${TYRE_PDF_FILTER_LABEL[filter]}   |   Period: ${formatIsoDay(periodStart)} - ${formatIsoDay(today)}`,
      `mm File synced through: ${formatIsoDay(overview.syncedThrough.mmFile)}   |   Movements synced through: ${formatIsoDay(overview.syncedThrough.movements)}`,
    ],
    generatedAt
  )
  const kpiBottom = drawKpiStrip(doc, headerBottom + 4, [
    kpi("Pull Now (Red units)", groupQueueByVehicle(overview.pullNow).length, RED_FILL, RED_TEXT),
    kpi("Monitor (Amber units)", groupQueueByVehicle(overview.monitor).length, AMBER_FILL, AMBER_TEXT),
    kpi("Swap Mismatches (Tyre Bay)", groupQueueByVehicle(overview.swapMismatches).length, BLUE_FILL, BLUE_TEXT),
    kpi("In Workshop / Tyre Bay", overview.kpis.inWorkshopOrBay, BLUE_FILL, BLUE_TEXT),
    kpi("Resolved (This Month)", overview.kpis.resolvedThisMonth, GREEN_FILL, GREEN_TEXT),
  ])

  const tableDefaults: TableDefaults = {
    margin: { top: 14, left: PAGE_MARGIN, right: PAGE_MARGIN, bottom: FOOTER_RESERVE },
    tableWidth: printable,
    styles: { fontSize: 8, cellPadding: 1.6, overflow: "linebreak" },
    headStyles: { fillColor: [30, 41, 59], textColor: 255 },
  }

  // Workshop (mechanical) and Tyre Bay (swap mismatch) actions stay apart.
  const sections: SectionDrawer[] = (() => {
    switch (filter) {
      case "PULL_NOW":
        return [
          mechanicalSection("Workshop — Pull Now (Mechanical Red Units)", overview.pullNow, "No axle is mechanically Red."),
        ]
      case "MONITOR":
        return [
          mechanicalSection("Workshop — Monitor (Mechanical Amber Units)", overview.monitor, "No axle needs monitoring."),
        ]
      case "SWAP_MISMATCHES":
        return [swapMismatchSection(overview.swapMismatches)]
      case "DISPATCHED":
        return [dispatchedSection(overview.dispatchedInterventions, today)]
      case "ALL_OPEN":
        return [
          mechanicalSection(
            "Workshop — Mechanical Red / Amber Units",
            [...overview.pullNow, ...overview.monitor],
            "No axles are mechanically flagged."
          ),
          swapMismatchSection(overview.swapMismatches),
          dispatchedSection(overview.dispatchedInterventions, today),
          resolvedSection(
            overview.resolvedInterventions.filter(
              (row) => row.resolvedAt !== null && row.resolvedAt.slice(0, 10) >= periodStart
            )
          ),
        ]
    }
  })()

  let y = kpiBottom
  for (const draw of sections) {
    y = draw(doc, y + 9, tableDefaults)
  }

  drawFooters(doc, generatedAt)
  return {
    fileName: tyreWeeklyReportFileName(generatedAt, filter),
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
