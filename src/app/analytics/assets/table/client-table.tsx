"use client"

import { useMemo, useRef, useState } from "react"
import {
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  sortFn_basic,
  tableFeatures,
  useTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table"
import { ArrowUpDown, FileSpreadsheet, Loader2 } from "lucide-react"
import Link from "next/link"

import {
  getAnalyticsSparesDrilldown,
  type AnalyticsSparesDrilldownQuery,
  type FleetAssetCosting,
  type FleetAssetCostings,
} from "@/actions/analytics"
import { AnalyticsSparesDrilldownDialog } from "@/components/analytics-spares-drilldown-dialog"
import { MasterCostingsControls } from "@/components/master-costings-controls"
import { Button } from "@/components/ui/button"
import { ExportMenu } from "@/components/ui/export-menu"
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
  assetDetailSearchString,
  masterCostingsCategoryColumns,
  type AssetComparisonFleet,
} from "@/lib/asset-comparison"
import { periodLabel } from "@/lib/analytics-sub-equipment"

const masterCostingsTableFeatures = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { basic: sortFn_basic },
  columnMeta: {} as {
    headerClassName?: string
    cellClassName?: string
    footerClassName?: string
  },
})

type MasterCostingsTableFeatures = typeof masterCostingsTableFeatures

export type MasterCostingRow = FleetAssetCosting & {
  href: string
}

export type ClientTableData = FleetAssetCostings | FleetAssetCosting[]

const usdFormat = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

function formatSpend(value: number) {
  if (!Number.isFinite(value) || value === 0) return "—"
  return usdFormat.format(value)
}

function formatTotalSpend(value: number) {
  return usdFormat.format(value)
}

const columnHelper = createColumnHelper<
  MasterCostingsTableFeatures,
  MasterCostingRow
>()

const stickyAssetHeaderClassName =
  "sticky top-0 left-0 z-30 min-w-[7rem] bg-card border-r shadow-[2px_2px_5px_-2px_rgba(0,0,0,0.1)]"
const stickyNumericHeaderClassName =
  "sticky top-0 z-20 min-w-[8.5rem] bg-card text-right shadow-[0_2px_5px_-2px_rgba(0,0,0,0.1)]"
const stickyCategoryHeaderClassName =
  "sticky top-0 z-20 min-w-[7.5rem] bg-card text-right shadow-[0_2px_5px_-2px_rgba(0,0,0,0.1)]"

type DrilldownTarget = { fleetId: string; subEquipment?: string }

const drilldownCellClassName =
  "cursor-pointer font-medium text-blue-600 hover:underline dark:text-blue-400"

function createMasterCostingsColumns(
  categories: string[],
  onDrilldown: (target: DrilldownTarget) => void
): ColumnDef<MasterCostingsTableFeatures, MasterCostingRow>[] {
  return [
    columnHelper.accessor("assetId", {
      header: "Asset ID",
      enableSorting: false,
      cell: ({ row }) => (
        <Link
          href={row.original.href}
          className="underline-offset-4 hover:underline"
        >
          {row.original.assetId}
        </Link>
      ),
      meta: {
        headerClassName: stickyAssetHeaderClassName,
        cellClassName:
          "sticky left-0 z-10 bg-card font-medium border-r shadow-[2px_0_5px_-2px_rgba(0,0,0,0.1)]",
        footerClassName: "sticky left-0 z-10 bg-muted font-semibold border-r",
      },
    }),
    columnHelper.accessor("totalUsd", {
      sortFn: "basic",
      header: ({ column }) => {
        return (
          <Button
            variant="ghost"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            Total Spend (USD) <ArrowUpDown className="ml-2 h-4 w-4" />
          </Button>
        )
      },
      cell: ({ getValue, row }) => {
        const formatted = formatSpend(getValue())
        if (formatted === "—") return formatted

        return (
          <button
            type="button"
            className={drilldownCellClassName}
            onClick={() => onDrilldown({ fleetId: row.original.assetId })}
          >
            {formatted}
          </button>
        )
      },
      meta: {
        headerClassName: stickyNumericHeaderClassName,
        cellClassName: "text-right font-mono tabular-nums",
        footerClassName:
          "text-right font-mono text-sm font-semibold tabular-nums",
      },
    }),
    ...categories.map((category) =>
      columnHelper.accessor((row) => row.subEquipmentSpend[category] ?? 0, {
        id: category,
        sortFn: "basic",
        header: ({ column }) => {
          return (
            <Button
              variant="ghost"
              onClick={() =>
                column.toggleSorting(column.getIsSorted() === "asc")
              }
            >
              {category}{" "}
              <ArrowUpDown className="ml-2 h-4 w-4" />
            </Button>
          )
        },
        cell: ({ getValue, row }) => {
          const formatted = formatSpend(getValue())
          if (formatted === "—") return formatted

          return (
            <button
              type="button"
              className={drilldownCellClassName}
              onClick={() =>
                onDrilldown({
                  fleetId: row.original.assetId,
                  subEquipment: category,
                })
              }
            >
              {formatted}
            </button>
          )
        },
        meta: {
          headerClassName: stickyCategoryHeaderClassName,
          cellClassName: "text-right font-mono tabular-nums",
          footerClassName:
            "text-right font-mono text-sm font-semibold tabular-nums",
        },
      })
    ),
  ] as ColumnDef<MasterCostingsTableFeatures, MasterCostingRow>[]
}

function toCostingAssets(
  data: ClientTableData | undefined
): FleetAssetCosting[] {
  if (!data) return []
  if (Array.isArray(data)) return data
  return data.assets ?? []
}

export function ClientTable({
  data,
  fleet,
  year,
  month,
}: {
  data: ClientTableData
  fleet: AssetComparisonFleet
  year: number
  month?: number
}) {
  const [query, setQuery] = useState("")
  const [sorting, setSorting] = useState<SortingState>([
    { id: "totalUsd", desc: true },
  ])
  const assets = useMemo(
    () =>
      [...toCostingAssets(data)]
        .sort(
          (left, right) =>
            right.totalUsd - left.totalUsd ||
            left.assetId.localeCompare(right.assetId)
        )
        .map((asset) => ({
          ...asset,
          href: `/analytics/assets/${encodeURIComponent(asset.assetId)}${assetDetailSearchString(
            year,
            month
          )}`,
        })),
    [data, month, year]
  )
  const categories = useMemo(
    () => masterCostingsCategoryColumns(assets),
    [assets]
  )
  const [drilldown, setDrilldown] = useState<DrilldownTarget | null>(null)
  const [isExporting, setIsExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const columns = useMemo(
    () => createMasterCostingsColumns(categories, setDrilldown),
    [categories]
  )
  const fleetType = fleet === "trailers" ? "towed" : "motive"
  const fleetLabel = fleet === "trailers" ? "Trailers" : "Trucks"
  const selectedPeriodLabel = periodLabel(year, month)
  const drilldownQuery: AnalyticsSparesDrilldownQuery | null = drilldown
    ? {
        year,
        month,
        fleetType,
        fleetId: drilldown.fleetId,
        subEquipment: drilldown.subEquipment,
      }
    : null

  // Tab 1 pivots every asset (not just the search matches) so it reconciles
  // with Tab 2, which carries every underlying spares line for the period.
  async function downloadExcel() {
    setIsExporting(true)
    setExportError(null)
    try {
      const [{ downloadMasterCostingsWorkbook }, drilldownData] =
        await Promise.all([
          import("@/lib/analytics-export"),
          getAnalyticsSparesDrilldown({ year, month, fleetType }),
        ])
      await downloadMasterCostingsWorkbook({
        fleetLabel,
        periodLabel: selectedPeriodLabel,
        categories,
        assets,
        lines: drilldownData.rows,
      })
    } catch (error) {
      setExportError(
        error instanceof Error ? error.message : "Failed to build the workbook."
      )
    } finally {
      setIsExporting(false)
    }
  }
  const filteredAssets = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return assets
    return assets.filter((asset) =>
      asset.assetId.toLowerCase().includes(needle)
    )
  }, [assets, query])
  const totals = useMemo(() => {
    const categoryTotals: Record<string, number> = {}
    let totalUsd = 0

    for (const asset of filteredAssets) {
      totalUsd += asset.totalUsd
      for (const category of categories) {
        categoryTotals[category] =
          (categoryTotals[category] ?? 0) +
          (asset.subEquipmentSpend[category] ?? 0)
      }
    }

    return { totalUsd, categoryTotals }
  }, [categories, filteredAssets])
  const table = useTable({
    features: masterCostingsTableFeatures,
    data: filteredAssets,
    columns,
    getRowId: (row) => row.assetId,
    onSortingChange: setSorting,
    state: {
      sorting,
    },
  })
  const rows = table.getRowModel().rows
  const columnCount = table.getAllLeafColumns().length
  const hasQuery = query.trim().length > 0
  const tableRef = useRef<HTMLDivElement>(null)
  const csvData = useMemo(
    () =>
      filteredAssets.map((asset) => {
        const row: Record<string, unknown> = {
          assetId: asset.assetId,
          totalUsd: asset.totalUsd,
        }
        for (const category of categories) {
          row[category] = asset.subEquipmentSpend[category] ?? 0
        }
        return row
      }),
    [categories, filteredAssets]
  )

  return (
    <div className="flex flex-col gap-6">
      <MasterCostingsControls
        fleet={fleet}
        year={year}
        month={month}
        query={query}
        onQueryChange={setQuery}
      />

      <Card>
        <CardHeader>
          <CardTitle>Master Costings Table</CardTitle>
          <CardDescription>
            {fleetLabel} · {selectedPeriodLabel} · maintenance spend by asset
            and ERP Sub-Equipment. Click any amount to see the spares lines
            behind it.
          </CardDescription>
          <CardAction>
            <Button
              variant="outline"
              onClick={downloadExcel}
              disabled={isExporting || assets.length === 0}
            >
              {isExporting ? (
                <Loader2 data-icon="inline-start" className="animate-spin" />
              ) : (
                <FileSpreadsheet data-icon="inline-start" />
              )}
              Download Excel (.xlsx)
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {exportError ? (
            <p className="text-sm text-destructive">{exportError}</p>
          ) : null}
          <div ref={tableRef} className="relative">
            <ExportMenu
              className="absolute top-2 right-2 z-40"
              targetRef={tableRef}
              tableData={csvData}
              filename="master-costings"
            />
            <Table containerClassName="relative w-full overflow-auto max-h-[70vh]">
              <TableHeader className="sticky top-0 z-20 bg-card shadow-[0_2px_5px_-2px_rgba(0,0,0,0.1)]">
                {table.getHeaderGroups().map((headerGroup) => (
                  <TableRow key={headerGroup.id}>
                    {headerGroup.headers.map((header) => (
                      <TableHead
                        key={header.id}
                        className={header.column.columnDef.meta?.headerClassName}
                      >
                        {header.isPlaceholder ? null : (
                          <table.FlexRender header={header} />
                        )}
                      </TableHead>
                    ))}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody>
                {rows.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={columnCount}
                      className="text-muted-foreground"
                    >
                      {hasQuery
                        ? "No assets match that Miloto No."
                        : "No maintenance costings recorded for this period"}
                    </TableCell>
                  </TableRow>
                ) : (
                  rows.map((row) => (
                    <TableRow key={row.id}>
                      {row.getAllCells().map((cell) => (
                        <TableCell
                          key={cell.id}
                          className={cell.column.columnDef.meta?.cellClassName}
                        >
                          <table.FlexRender cell={cell} />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                )}
              </TableBody>
              {rows.length > 0 ? (
                <TableFooter>
                  <TableRow className="bg-muted hover:bg-muted">
                    {table.getAllLeafColumns().map((column) => (
                      <TableCell
                        key={column.id}
                        className={column.columnDef.meta?.footerClassName}
                      >
                        {column.id === "assetId"
                          ? "Total"
                          : column.id === "totalUsd"
                            ? formatTotalSpend(totals.totalUsd)
                            : formatSpend(totals.categoryTotals[column.id] ?? 0)}
                      </TableCell>
                    ))}
                  </TableRow>
                </TableFooter>
              ) : null}
            </Table>
          </div>
        </CardContent>
      </Card>

      <AnalyticsSparesDrilldownDialog
        title={
          drilldown
            ? `${drilldown.fleetId}${drilldown.subEquipment ? ` · ${drilldown.subEquipment}` : ""} — Spares Lines`
            : ""
        }
        subtitle={`${fleetLabel} · ${selectedPeriodLabel}`}
        queryParams={drilldownQuery}
        open={drilldown !== null}
        onClose={() => setDrilldown(null)}
      />
    </div>
  )
}
