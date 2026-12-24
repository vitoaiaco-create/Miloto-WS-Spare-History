import { format } from "date-fns"
import type { Workbook, Worksheet } from "exceljs"
import { saveAs } from "file-saver"
import { jsPDF } from "jspdf"
import autoTable, { type RowInput } from "jspdf-autotable"

import type { AssetCostReportData } from "@/actions/analytics"
import { formatLedgerDate, formatQuantity, formatUsd } from "@/lib/analytics-format"
import {
  buildCostingsPivot,
  sumUsd,
  type DrilldownLine,
} from "@/lib/analytics-sub-equipment"
import {
  FOOTER_RESERVE,
  PAGE_MARGIN,
  drawFooters,
  drawHeaderBlock,
  drawKpiStrip,
  pdfText,
  type Rgb,
} from "@/lib/ptt/report-pdf"

// Workshop Analytics exports: the per-asset A4 cost report (PDF) and the
// Master Costings 2-tab workbook (Excel). Both read raw ERP Sub-Equipment
// values only, so every total matches Spares History. The builders are pure
// (bytes out, no DOM); the `download*` wrappers save the file in the browser.
// UI code loads this module on demand so jsPDF / ExcelJS stay out of the
// initial bundle.

const PDF_MIME = "application/pdf"
const EXCEL_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

const HEAD_FILL: Rgb = [30, 41, 59]
const GROUP_FILL: Rgb = [226, 232, 240]
const SUBTOTAL_FILL: Rgb = [241, 245, 249]
const USD_NUM_FMT = '"$"#,##0.00;[Red]-"$"#,##0.00'

export const ASSET_COST_REPORT_TITLE = "Asset Cost Report"
export const MASTER_COSTINGS_SHEET_NAMES = [
  "Summary Matrix",
  "Granular Spares",
] as const

export type ExportFile = {
  fileName: string
  buffer: ArrayBuffer
}

export type PdfExportFile = ExportFile & { pageCount: number }

function fileSlug(value: string) {
  return value
    .trim()
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

function usdCell(value: number) {
  return formatUsd(value)
}

// ---------------------------------------------------------------------------
// A4 Asset Cost Report (PDF)
// ---------------------------------------------------------------------------

export function assetCostReportFileName(
  data: Pick<AssetCostReportData, "fleetId" | "periodLabel">,
  generatedAt: Date
) {
  return `Asset-Cost-Report_${fileSlug(data.fleetId)}_${fileSlug(data.periodLabel)}_${format(generatedAt, "yyyyMMdd-HHmm")}.pdf`
}

export function buildAssetCostReportPdf(
  data: AssetCostReportData,
  generatedAt: Date = new Date()
): PdfExportFile {
  const title = `${ASSET_COST_REPORT_TITLE} — ${data.fleetId}`
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" })
  doc.setProperties({
    title: title.replace(/—/g, "-"),
    subject: "Workshop Analytics",
    author: "Miloto Transport Limited",
    creator: "Miloto Workshop Analytics",
  })

  const lineCount = Object.values(data.linesBySubEquipment).reduce(
    (total, lines) => total + lines.length,
    0
  )
  const headerBottom = drawHeaderBlock(
    doc,
    pdfText(title),
    [
      `Fleet ID: ${data.fleetId}`,
      `Period: ${data.periodLabel}`,
      "Source: Spares History (raw ERP Sub-Equipment)",
    ],
    generatedAt
  )

  const kpiBottom = drawKpiStrip(doc, headerBottom + 5, [
    { label: "Total Spend (USD)", value: formatUsd(data.totalUsd) },
    { label: "Sub-Equipment Categories", value: String(data.summary.length) },
    { label: "Spares Lines", value: lineCount.toLocaleString("en-US") },
  ])

  const tableMargin = {
    left: PAGE_MARGIN,
    right: PAGE_MARGIN,
    top: 16,
    bottom: FOOTER_RESERVE,
  }
  const baseStyles = {
    font: "helvetica",
    fontSize: 8.5,
    cellPadding: 1.8,
    overflow: "linebreak" as const,
    valign: "top" as const,
  }

  doc.setFont("helvetica", "bold")
  doc.setFontSize(11)
  doc.setTextColor(20, 20, 20)
  doc.text("Sub-Equipment Summary", PAGE_MARGIN, kpiBottom + 9)

  autoTable(doc, {
    startY: kpiBottom + 11,
    margin: tableMargin,
    head: [["Sub-Equipment", "Lines", "Total Spend (USD)", "% of Total"]],
    body:
      data.summary.length === 0
        ? [
            [
              {
                content: "No maintenance costings recorded for this period.",
                colSpan: 4,
                styles: { halign: "center", fontStyle: "italic", textColor: 120 },
              },
            ],
          ]
        : data.summary.map((row) => [
            pdfText(row.subEquipment),
            String(data.linesBySubEquipment[row.subEquipment]?.length ?? 0),
            usdCell(row.totalUsd),
            `${row.percentage.toFixed(1)}%`,
          ]),
    foot: [
      [
        "Total",
        lineCount.toLocaleString("en-US"),
        usdCell(data.totalUsd),
        data.summary.length > 0 ? "100.0%" : "—",
      ],
    ],
    theme: "striped",
    styles: baseStyles,
    headStyles: { fillColor: HEAD_FILL, textColor: 255, fontStyle: "bold" },
    footStyles: { fillColor: GROUP_FILL, textColor: 20, fontStyle: "bold" },
    alternateRowStyles: { fillColor: [247, 248, 250] },
    columnStyles: {
      1: { halign: "right", cellWidth: 20 },
      2: { halign: "right", cellWidth: 40 },
      3: { halign: "right", cellWidth: 26 },
    },
    showFoot: "lastPage",
  })

  if (lineCount > 0) {
    doc.addPage()
    doc.setFont("helvetica", "bold")
    doc.setFontSize(12)
    doc.setTextColor(20, 20, 20)
    doc.text("Itemized Spares History Ledger", PAGE_MARGIN, 16)
    doc.setFont("helvetica", "normal")
    doc.setFontSize(9)
    doc.setTextColor(90, 90, 90)
    doc.text(
      pdfText(`${data.fleetId} — ${data.periodLabel}, grouped by Sub-Equipment`),
      PAGE_MARGIN,
      21
    )

    const body: RowInput[] = []
    for (const row of data.summary) {
      const lines = data.linesBySubEquipment[row.subEquipment] ?? []
      body.push([
        {
          content: pdfText(
            `${row.subEquipment}  (${lines.length} ${lines.length === 1 ? "line" : "lines"})`
          ),
          colSpan: 7,
          styles: { fillColor: GROUP_FILL, fontStyle: "bold", textColor: 20 },
        },
      ])
      for (const line of lines) {
        body.push([
          formatLedgerDate(line.outwardDate),
          pdfText(line.jobCardNo),
          pdfText(line.materialName),
          pdfText(line.partNumber),
          formatQuantity(line.quantity),
          line.priceUsd === null ? "—" : usdCell(line.priceUsd),
          usdCell(line.amountUsd),
        ])
      }
      body.push([
        {
          content: pdfText(`Subtotal — ${row.subEquipment}`),
          colSpan: 6,
          styles: { fillColor: SUBTOTAL_FILL, fontStyle: "bold", halign: "right" },
        },
        {
          content: usdCell(row.totalUsd),
          styles: { fillColor: SUBTOTAL_FILL, fontStyle: "bold", halign: "right" },
        },
      ])
    }

    autoTable(doc, {
      startY: 25,
      margin: tableMargin,
      head: [
        ["Date", "Job Card", "Material Name", "Part No", "Qty", "Unit $", "Amount $"],
      ],
      body,
      foot: [
        [
          { content: "Grand Total", colSpan: 6, styles: { halign: "right" } },
          { content: usdCell(data.totalUsd), styles: { halign: "right" } },
        ],
      ],
      theme: "plain",
      styles: { ...baseStyles, fontSize: 8, lineColor: [226, 232, 240], lineWidth: { bottom: 0.1 } },
      headStyles: { fillColor: HEAD_FILL, textColor: 255, fontStyle: "bold" },
      footStyles: { fillColor: HEAD_FILL, textColor: 255, fontStyle: "bold" },
      columnStyles: {
        0: { cellWidth: 22 },
        1: { cellWidth: 24 },
        3: { cellWidth: 28 },
        4: { cellWidth: 12, halign: "right" },
        5: { cellWidth: 22, halign: "right" },
        6: { cellWidth: 24, halign: "right" },
      },
      showHead: "everyPage",
      showFoot: "lastPage",
    })
  }

  drawFooters(doc, generatedAt)

  return {
    fileName: assetCostReportFileName(data, generatedAt),
    buffer: doc.output("arraybuffer"),
    pageCount: doc.getNumberOfPages(),
  }
}

export function downloadAssetCostReportPdf(data: AssetCostReportData): string {
  const result = buildAssetCostReportPdf(data)
  saveAs(new Blob([result.buffer], { type: PDF_MIME }), result.fileName)
  return result.fileName
}

// ---------------------------------------------------------------------------
// Master Costings workbook (Excel)
// ---------------------------------------------------------------------------

export type MasterCostingsWorkbookInput = {
  fleetLabel: string
  periodLabel: string
  categories: readonly string[]
  assets: readonly {
    assetId: string
    subEquipmentSpend: Record<string, number>
  }[]
  lines: readonly DrilldownLine[]
  generatedAt?: Date
}

export function masterCostingsFileName(
  fleetLabel: string,
  periodLabel: string,
  generatedAt: Date
) {
  return `Master-Costings_${fileSlug(fleetLabel)}_${fileSlug(periodLabel)}_${format(generatedAt, "yyyyMMdd-HHmm")}.xlsx`
}

function styleHeaderRow(sheet: Worksheet, rowNumber: number) {
  const row = sheet.getRow(rowNumber)
  row.height = 28
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 }
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E293B" } }
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true }
  })
}

function styleTotalRow(sheet: Worksheet, rowNumber: number) {
  const row = sheet.getRow(rowNumber)
  row.eachCell((cell) => {
    cell.font = { bold: true }
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } }
    cell.border = { top: { style: "thin", color: { argb: "FF64748B" } } }
  })
}

/** Builds the 2-tab workbook (no download, no I/O). */
export async function buildMasterCostingsWorkbook(
  input: MasterCostingsWorkbookInput
): Promise<Workbook> {
  const generatedAt = input.generatedAt ?? new Date()
  const { default: ExcelJS } = await import("exceljs")
  const workbook = new ExcelJS.Workbook()
  workbook.creator = "Miloto Transport Limited"
  workbook.created = generatedAt
  workbook.title = "Workshop Analytics - Master Costings"
  workbook.description = `${input.fleetLabel} - ${input.periodLabel} (raw ERP Sub-Equipment)`

  // Tab 1: Fleet × Sub-Equipment pivot, with row and column totals.
  const pivot = buildCostingsPivot(input.assets, input.categories)
  const summary = workbook.addWorksheet(MASTER_COSTINGS_SHEET_NAMES[0], {
    views: [{ state: "frozen", xSplit: 1, ySplit: 1 }],
  })
  summary.columns = [
    { header: "Fleet ID", key: "fleetId", width: 14 },
    ...input.categories.map((category, index) => ({
      header: category,
      key: `c${index}`,
      width: Math.min(Math.max(category.length + 4, 14), 28),
    })),
    { header: "Total (USD)", key: "total", width: 16 },
  ]
  styleHeaderRow(summary, 1)

  for (const row of pivot.rows) {
    summary.addRow([row.fleetId, ...row.values.map((value) => value || null), row.totalUsd])
  }
  const totalRow = summary.addRow(["Total", ...pivot.columnTotals, pivot.grandTotal])
  styleTotalRow(summary, totalRow.number)

  for (let column = 2; column <= input.categories.length + 2; column++) {
    summary.getColumn(column).numFmt = USD_NUM_FMT
  }
  summary.getColumn(input.categories.length + 2).font = { bold: true }
  summary.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: input.categories.length + 2 },
  }

  // Tab 2: every underlying `mechanical_spares` line.
  const granular = workbook.addWorksheet(MASTER_COSTINGS_SHEET_NAMES[1], {
    views: [{ state: "frozen", ySplit: 1 }],
  })
  granular.columns = [
    { header: "Line ID", key: "id", width: 10 },
    { header: "Outward Date", key: "outwardDate", width: 13 },
    { header: "Job Card", key: "jobCardNo", width: 14 },
    { header: "Fleet ID", key: "fleetId", width: 11 },
    { header: "Sub-Equipment", key: "subEquipment", width: 22 },
    { header: "Material Name", key: "materialName", width: 40 },
    { header: "Part No", key: "partNumber", width: 20 },
    { header: "Qty", key: "quantity", width: 8 },
    { header: "Unit ($)", key: "priceUsd", width: 13 },
    { header: "Amount ($)", key: "amountUsd", width: 14 },
  ]
  styleHeaderRow(granular, 1)

  for (const line of input.lines) {
    granular.addRow({
      id: line.id,
      outwardDate: line.outwardDate,
      jobCardNo: line.jobCardNo,
      fleetId: line.fleetId,
      subEquipment: line.subEquipment,
      materialName: line.materialName,
      partNumber: line.partNumber,
      quantity: line.quantity,
      priceUsd: line.priceUsd,
      amountUsd: line.amountUsd,
    })
  }
  const granularTotal = granular.addRow({
    id: "Total",
    amountUsd: sumUsd(input.lines.map((line) => line.amountUsd)),
  })
  styleTotalRow(granular, granularTotal.number)
  granular.getColumn("priceUsd").numFmt = USD_NUM_FMT
  granular.getColumn("amountUsd").numFmt = USD_NUM_FMT
  granular.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 10 } }

  return workbook
}

export async function buildMasterCostingsWorkbookFile(
  input: MasterCostingsWorkbookInput
): Promise<ExportFile> {
  const generatedAt = input.generatedAt ?? new Date()
  const workbook = await buildMasterCostingsWorkbook({ ...input, generatedAt })
  return {
    fileName: masterCostingsFileName(input.fleetLabel, input.periodLabel, generatedAt),
    buffer: await workbook.xlsx.writeBuffer(),
  }
}

export async function downloadMasterCostingsWorkbook(
  input: MasterCostingsWorkbookInput
): Promise<string> {
  const result = await buildMasterCostingsWorkbookFile(input)
  saveAs(new Blob([result.buffer], { type: EXCEL_MIME }), result.fileName)
  return result.fileName
}
