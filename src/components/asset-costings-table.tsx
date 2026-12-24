"use client"

import { Fragment, useState } from "react"
import { ChevronDown, ChevronRight, FileDown, Loader2 } from "lucide-react"

import type { AssetCostReportData } from "@/actions/analytics"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  formatLedgerDate,
  formatPercent,
  formatQuantity,
  formatUsd,
} from "@/lib/analytics-format"

// Sub-Equipment costings for one asset (raw ERP `sub_equipment`). Each row
// expands inline to the Spares History lines behind it.
export function AssetCostingsTable({ report }: { report: AssetCostReportData }) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const [isExporting, setIsExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const lineCount = Object.values(report.linesBySubEquipment).reduce(
    (total, lines) => total + lines.length,
    0
  )

  function toggle(subEquipment: string) {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(subEquipment)) next.delete(subEquipment)
      else next.add(subEquipment)
      return next
    })
  }

  async function downloadPdf() {
    setIsExporting(true)
    setExportError(null)
    try {
      const { downloadAssetCostReportPdf } = await import(
        "@/lib/analytics-export"
      )
      downloadAssetCostReportPdf(report)
    } catch (error) {
      setExportError(
        error instanceof Error ? error.message : "Failed to build the PDF."
      )
    } finally {
      setIsExporting(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Sub Equipment Costings — {report.fleetId}</CardTitle>
        <CardDescription>
          {report.periodLabel} · spend by ERP Sub-Equipment ({lineCount}{" "}
          {lineCount === 1 ? "line" : "lines"}). Click a row to see the
          underlying Spares History lines.
        </CardDescription>
        <CardAction>
          <Button
            variant="outline"
            onClick={downloadPdf}
            disabled={isExporting}
          >
            {isExporting ? (
              <Loader2 data-icon="inline-start" className="animate-spin" />
            ) : (
              <FileDown data-icon="inline-start" />
            )}
            Download A4 Report (PDF)
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {exportError ? (
          <p className="text-sm text-destructive">{exportError}</p>
        ) : null}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Sub Equipment</TableHead>
              <TableHead className="text-right">Lines</TableHead>
              <TableHead className="text-right">Total Spend (USD)</TableHead>
              <TableHead className="text-right">% of Total Spend</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.summary.map((row) => {
              const lines = report.linesBySubEquipment[row.subEquipment] ?? []
              const isOpen = expanded.has(row.subEquipment)
              const Chevron = isOpen ? ChevronDown : ChevronRight

              return (
                <Fragment key={row.subEquipment}>
                  <TableRow
                    className="cursor-pointer"
                    aria-expanded={isOpen}
                    tabIndex={0}
                    onClick={() => toggle(row.subEquipment)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault()
                        toggle(row.subEquipment)
                      }
                    }}
                  >
                    <TableCell className="font-medium">
                      <span className="inline-flex items-center gap-1.5">
                        <Chevron className="size-4 text-muted-foreground" />
                        {row.subEquipment}
                      </span>
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {lines.length}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {formatUsd(row.totalUsd)}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {formatPercent(row.percentage)}
                    </TableCell>
                  </TableRow>
                  {isOpen ? (
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      <TableCell colSpan={4} className="p-0">
                        <div className="max-h-[420px] overflow-auto px-4 py-2">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>Date</TableHead>
                                <TableHead>Job Card</TableHead>
                                <TableHead>Material Name</TableHead>
                                <TableHead>Part No</TableHead>
                                <TableHead className="text-right">Qty</TableHead>
                                <TableHead className="text-right">
                                  Unit $
                                </TableHead>
                                <TableHead className="text-right">
                                  Amount $
                                </TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {lines.map((line) => (
                                <TableRow key={line.id}>
                                  <TableCell className="whitespace-nowrap">
                                    {formatLedgerDate(line.outwardDate)}
                                  </TableCell>
                                  <TableCell className="whitespace-nowrap">
                                    {line.jobCardNo}
                                  </TableCell>
                                  <TableCell className="min-w-[14rem] whitespace-normal">
                                    {line.materialName}
                                  </TableCell>
                                  <TableCell className="whitespace-nowrap font-mono text-xs">
                                    {line.partNumber}
                                  </TableCell>
                                  <TableCell className="text-right font-mono tabular-nums">
                                    {formatQuantity(line.quantity)}
                                  </TableCell>
                                  <TableCell className="text-right font-mono tabular-nums">
                                    {line.priceUsd === null
                                      ? "—"
                                      : formatUsd(line.priceUsd)}
                                  </TableCell>
                                  <TableCell className="text-right font-mono tabular-nums">
                                    {formatUsd(line.amountUsd)}
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                            <TableFooter>
                              <TableRow>
                                <TableCell colSpan={6} className="font-semibold">
                                  Subtotal — {row.subEquipment}
                                </TableCell>
                                <TableCell className="text-right font-mono font-semibold tabular-nums">
                                  {formatUsd(row.totalUsd)}
                                </TableCell>
                              </TableRow>
                            </TableFooter>
                          </Table>
                        </div>
                      </TableCell>
                    </TableRow>
                  ) : null}
                </Fragment>
              )
            })}
          </TableBody>
          <TableFooter>
            <TableRow className="bg-muted hover:bg-muted">
              <TableCell className="font-semibold">Total</TableCell>
              <TableCell className="text-right font-mono text-sm font-semibold tabular-nums">
                {lineCount}
              </TableCell>
              <TableCell className="text-right font-mono text-sm font-semibold tabular-nums">
                {formatUsd(report.totalUsd)}
              </TableCell>
              <TableCell className="text-right font-mono text-sm font-semibold tabular-nums">
                {formatPercent(100)}
              </TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </CardContent>
    </Card>
  )
}
