import { describe, expect, it } from "vitest"

import type { AssetCostReportData } from "@/actions/analytics"
import {
  MASTER_COSTINGS_SHEET_NAMES,
  buildAssetCostReportPdf,
  buildMasterCostingsWorkbook,
} from "./analytics-export"
import type { DrilldownLine } from "./analytics-sub-equipment"

const NOW = new Date(2026, 11, 24, 9, 30)

function line(id: number, subEquipment: string, amountUsd: number): DrilldownLine {
  return {
    id,
    outwardDate: "2026-03-01",
    jobCardNo: `JC${id}`,
    fleetId: "MTL01",
    subEquipment,
    materialName: "PART",
    partNumber: `P${id}`,
    quantity: 1,
    priceUsd: amountUsd,
    amountUsd,
  }
}

describe("buildAssetCostReportPdf", () => {
  it("renders the summary page and the itemized ledger", () => {
    const report: AssetCostReportData = {
      fleetId: "MTL01",
      periodLabel: "March 2026",
      totalUsd: 30,
      summary: [
        { subEquipment: "ENGINE", totalUsd: 20, percentage: 66.7 },
        { subEquipment: "BODY", totalUsd: 10, percentage: 33.3 },
      ],
      linesBySubEquipment: {
        ENGINE: [line(1, "ENGINE", 15), line(2, "ENGINE", 5)],
        BODY: [line(3, "BODY", 10)],
      },
    }

    const result = buildAssetCostReportPdf(report, NOW)
    expect(result.fileName).toBe(
      "Asset-Cost-Report_MTL01_March-2026_20261224-0930.pdf"
    )
    expect(result.pageCount).toBe(2)
    expect(result.buffer.byteLength).toBeGreaterThan(1000)
  })

  it("renders a single page when there is nothing to itemize", () => {
    const result = buildAssetCostReportPdf(
      {
        fleetId: "MT05",
        periodLabel: "Full Year 2026",
        totalUsd: 0,
        summary: [],
        linesBySubEquipment: {},
      },
      NOW
    )
    expect(result.pageCount).toBe(1)
  })
})

describe("buildMasterCostingsWorkbook", () => {
  it("writes the pivot with totals and every granular line", async () => {
    const workbook = await buildMasterCostingsWorkbook({
      fleetLabel: "Trucks",
      periodLabel: "March 2026",
      categories: ["ENGINE", "BODY"],
      assets: [
        { assetId: "MTL01", subEquipmentSpend: { ENGINE: 20, BODY: 10 } },
        { assetId: "MTL02", subEquipmentSpend: { ENGINE: 5 } },
      ],
      lines: [line(1, "ENGINE", 20), line(2, "BODY", 10), line(3, "ENGINE", 5)],
      generatedAt: NOW,
    })

    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([
      ...MASTER_COSTINGS_SHEET_NAMES,
    ])

    const summary = workbook.getWorksheet(MASTER_COSTINGS_SHEET_NAMES[0])
    expect(summary?.getRow(1).values).toEqual([
      undefined,
      "Fleet ID",
      "ENGINE",
      "BODY",
      "Total (USD)",
    ])
    expect(summary?.getRow(4).values).toEqual([undefined, "Total", 25, 10, 35])

    const granular = workbook.getWorksheet(MASTER_COSTINGS_SHEET_NAMES[1])
    expect(granular?.rowCount).toBe(5)
    expect(granular?.getRow(5).getCell("amountUsd").value).toBe(35)
  })
})
