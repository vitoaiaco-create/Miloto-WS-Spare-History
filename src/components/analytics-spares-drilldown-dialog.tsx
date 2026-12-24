"use client"

import { useEffect, useState } from "react"
import { ExternalLink, Loader2 } from "lucide-react"
import Link from "next/link"

import {
  getAnalyticsSparesDrilldown,
  type AnalyticsSparesDrilldown,
  type AnalyticsSparesDrilldownQuery,
} from "@/actions/analytics"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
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
  formatQuantity,
  formatUsd,
} from "@/lib/analytics-format"
import { periodDateRange } from "@/lib/analytics-sub-equipment"
import { sparesHistoryHref } from "@/lib/spares-history-href"

type DrilldownState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; data: AnalyticsSparesDrilldown }

// Every `mechanical_spares` line behind one Workshop Analytics figure, with a
// reconciled total and a deep link into Spares History.
export function AnalyticsSparesDrilldownDialog({
  title,
  subtitle,
  queryParams,
  open,
  onClose,
}: {
  title: string
  subtitle?: string
  queryParams: AnalyticsSparesDrilldownQuery | null
  open: boolean
  onClose: () => void
}) {
  const queryKey = queryParams ? JSON.stringify(queryParams) : ""
  const [result, setResult] = useState<{
    key: string
    state: DrilldownState
  } | null>(null)
  const state: DrilldownState =
    result && result.key === queryKey ? result.state : { status: "loading" }

  useEffect(() => {
    if (!open || !queryKey) return
    let cancelled = false
    const query = JSON.parse(queryKey) as AnalyticsSparesDrilldownQuery

    getAnalyticsSparesDrilldown(query)
      .then((data) => {
        if (!cancelled) {
          setResult({ key: queryKey, state: { status: "ready", data } })
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setResult({
          key: queryKey,
          state: {
            status: "error",
            message:
              error instanceof Error
                ? error.message
                : "Failed to load spares lines.",
          },
        })
      })

    return () => {
      cancelled = true
    }
  }, [open, queryKey])

  const range = queryParams
    ? periodDateRange(queryParams.year, queryParams.month)
    : null
  const historyHref = sparesHistoryHref({
    fleetNo: queryParams?.fleetId,
    subEquipment: queryParams?.subEquipment,
    startDate: range?.startDate,
    endDate: range?.endDate,
  })
  const showFleetColumn = !queryParams?.fleetId
  const showSubEquipmentColumn = !queryParams?.subEquipment
  const columnCount = 6 + (showFleetColumn ? 1 : 0) + (showSubEquipmentColumn ? 1 : 0)

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose()
      }}
    >
      <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-5xl">
        <DialogHeader className="pr-8">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {subtitle ? `${subtitle} · ` : ""}
            {state.status === "ready"
              ? `${state.data.rows.length.toLocaleString("en-US")} ${state.data.rows.length === 1 ? "line" : "lines"}`
              : "Loading lines…"}
          </DialogDescription>
          {state.status === "ready" ? (
            <p className="font-mono text-2xl font-semibold tabular-nums">
              {formatUsd(state.data.totalUsd)}
              <span className="ml-2 font-sans text-xs font-normal text-muted-foreground">
                Total USD
              </span>
            </p>
          ) : null}
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-auto rounded-md border">
          {state.status === "loading" ? (
            <div className="flex items-center justify-center gap-2 py-12 text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              Loading spares lines…
            </div>
          ) : state.status === "error" ? (
            <p className="py-12 text-center text-destructive">
              {state.message}
            </p>
          ) : (
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-popover">
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Job Card</TableHead>
                  {showFleetColumn ? <TableHead>Fleet ID</TableHead> : null}
                  {showSubEquipmentColumn ? (
                    <TableHead>Sub-Equipment</TableHead>
                  ) : null}
                  <TableHead>Material Name</TableHead>
                  <TableHead>Part No</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead className="text-right">Unit ($)</TableHead>
                  <TableHead className="text-right">Amount ($)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {state.data.rows.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={columnCount + 1}
                      className="text-center text-muted-foreground"
                    >
                      No spares lines for this selection.
                    </TableCell>
                  </TableRow>
                ) : (
                  state.data.rows.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="whitespace-nowrap">
                        {formatLedgerDate(row.outwardDate)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {row.jobCardNo}
                      </TableCell>
                      {showFleetColumn ? (
                        <TableCell className="whitespace-nowrap font-medium">
                          {row.fleetId}
                        </TableCell>
                      ) : null}
                      {showSubEquipmentColumn ? (
                        <TableCell className="whitespace-nowrap">
                          {row.subEquipment}
                        </TableCell>
                      ) : null}
                      <TableCell className="min-w-[14rem] whitespace-normal">
                        {row.materialName}
                      </TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-xs">
                        {row.partNumber}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {formatQuantity(row.quantity)}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {row.priceUsd === null ? "—" : formatUsd(row.priceUsd)}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {formatUsd(row.amountUsd)}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
              {state.data.rows.length > 0 ? (
                <TableFooter className="sticky bottom-0">
                  <TableRow className="bg-muted hover:bg-muted">
                    <TableCell colSpan={columnCount} className="font-semibold">
                      Total
                    </TableCell>
                    <TableCell className="text-right font-mono font-semibold tabular-nums">
                      {formatUsd(state.data.totalUsd)}
                    </TableCell>
                  </TableRow>
                </TableFooter>
              ) : null}
            </Table>
          )}
        </div>

        <DialogFooter showCloseButton>
          <Button
            variant="default"
            nativeButton={false}
            render={<Link href={historyHref} target="_blank" rel="noopener" />}
          >
            Open in Spares History
            <ExternalLink data-icon="inline-end" />
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
