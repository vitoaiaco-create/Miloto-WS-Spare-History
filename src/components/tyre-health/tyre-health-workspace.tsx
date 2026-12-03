"use client"

import { saveAs } from "file-saver"
import { FileDownIcon, Loader2Icon, SearchIcon, XIcon } from "lucide-react"
import { useRouter } from "next/navigation"
import { useState } from "react"

import { dismissTyreAnomaly } from "@/actions/tyre-health"
import { TyreUploadPanel } from "@/components/tyre-health/tyre-upload-panel"
import { TyreVehicleDrawer } from "@/components/tyre-health/tyre-vehicle-drawer"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { toast } from "@/components/ui/toast"
import {
  interventionStatusLabelOf,
  normalizeTyreFleetId,
  routeLabelOf,
  type TyreAxleKey,
} from "@/lib/tyre-health/constants"
import { formatIsoDay } from "@/lib/tyre-health/messages"
import type {
  TyreDataCheckRow,
  TyreHealthOverview,
  TyreQueueRow,
} from "@/lib/tyre-health/overview"
import type { SwapEvent } from "@/lib/tyre-health/rules"
import { cn } from "@/lib/utils"

type TabValue = "red" | "amber" | "data" | "swaps"

const DATA_KIND_LABEL: Record<TyreDataCheckRow["kind"], string> = {
  INVALID_DATE: "Invalid date",
  IMPOSSIBLE_MM: "Impossible mm",
  BOUNCE_TYPO: "Bounce typo",
  UNLOGGED_INCREASE: "Unlogged swap?",
}

function KpiCard({
  label,
  value,
  detail,
  tone,
}: {
  label: string
  value: number
  detail: string
  tone: "red" | "amber" | "blue" | "green"
}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle
          className={cn(
            "text-3xl tabular-nums",
            value > 0 && tone === "red" && "text-red-600 dark:text-red-400",
            value > 0 && tone === "amber" && "text-amber-600 dark:text-amber-400",
            value > 0 && tone === "blue" && "text-blue-600 dark:text-blue-400",
            value > 0 && tone === "green" && "text-emerald-600 dark:text-emerald-400"
          )}
        >
          {value}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <span className="text-xs text-muted-foreground">{detail}</span>
      </CardContent>
    </Card>
  )
}

function SeverityBadge({ severity }: { severity: TyreQueueRow["severity"] }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        severity === "RED"
          ? "border-red-500/60 bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-400"
          : "border-amber-500/60 bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400"
      )}
    >
      {severity === "RED" ? "Red" : "Amber"}
    </Badge>
  )
}

function ActionTable({
  rows,
  emptyText,
  onOpen,
}: {
  rows: TyreQueueRow[]
  emptyText: string
  onOpen: (row: TyreQueueRow) => void
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Asset &amp; Axle</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Plain-English Issue</TableHead>
          <TableHead>Route To</TableHead>
          <TableHead>Intervention Status</TableHead>
          <TableHead className="text-right">Days Open</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 ? (
          <TableRow>
            <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
              {emptyText}
            </TableCell>
          </TableRow>
        ) : (
          rows.map((row) => (
            <TableRow key={row.key} className="cursor-pointer" onClick={() => onOpen(row)}>
              <TableCell className="whitespace-nowrap">
                <span className="font-mono font-semibold">{row.fleetId}</span>
                <span className="block text-xs text-muted-foreground">
                  {row.axleLabel} · {row.assetType === "TRUCK" ? "Truck" : "Trailer"}
                </span>
              </TableCell>
              <TableCell>
                <SeverityBadge severity={row.severity} />
              </TableCell>
              <TableCell className="max-w-md text-sm whitespace-normal">{row.issueSummary}</TableCell>
              <TableCell className="whitespace-nowrap">
                <span
                  className={cn(
                    "text-sm",
                    row.routeTo === "TYRE_BAY" && "font-medium text-blue-700 dark:text-blue-400"
                  )}
                >
                  {routeLabelOf(row.routeTo)}
                </span>
              </TableCell>
              <TableCell className="whitespace-nowrap text-sm">
                {interventionStatusLabelOf(row.interventionStatus)}
              </TableCell>
              <TableCell className="text-right tabular-nums">{row.daysOpen}</TableCell>
            </TableRow>
          ))
        )}
      </TableBody>
    </Table>
  )
}

function SwapLogTable({ rows, onOpen }: { rows: SwapEvent[]; onOpen: (swap: SwapEvent) => void }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Asset &amp; Axle</TableHead>
          <TableHead>Wheel</TableHead>
          <TableHead>mm Change</TableHead>
          <TableHead>Logged Movement</TableHead>
          <TableHead>Inspections</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 ? (
          <TableRow>
            <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
              No balanced swaps logged.
            </TableCell>
          </TableRow>
        ) : (
          rows.map((swap) => (
            <TableRow
              key={`${swap.fleetId}|${swap.position}|${swap.currDate}`}
              className="cursor-pointer"
              onClick={() => onOpen(swap)}
            >
              <TableCell className="whitespace-nowrap">
                <span className="font-mono font-semibold">{swap.fleetId}</span>
                <span className="block text-xs text-muted-foreground">{swap.axleLabel}</span>
              </TableCell>
              <TableCell className="font-mono">P{swap.position}</TableCell>
              <TableCell className="whitespace-nowrap font-mono text-blue-700 dark:text-blue-400">
                {swap.direction === "UP" ? "↑" : "↓"} {swap.prevAvg.toFixed(1)} →{" "}
                {swap.currAvg.toFixed(1)} ({swap.delta > 0 ? "+" : ""}
                {swap.delta.toFixed(1)})
              </TableCell>
              <TableCell className="text-sm">
                {swap.movementType} · {formatIsoDay(swap.movementDate)} · {swap.visualId}
              </TableCell>
              <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                {formatIsoDay(swap.prevDate)} → {formatIsoDay(swap.currDate)}
              </TableCell>
            </TableRow>
          ))
        )}
      </TableBody>
    </Table>
  )
}

function DataCheckTable({
  rows,
  onOpen,
}: {
  rows: TyreDataCheckRow[]
  onOpen: (fleetId: string) => void
}) {
  const router = useRouter()
  const [busyId, setBusyId] = useState<number | null>(null)

  const dismiss = async (id: number) => {
    setBusyId(id)
    try {
      const result = await dismissTyreAnomaly(id)
      if (!result.success) {
        toast.add({ title: "Could not dismiss", description: result.error, type: "error" })
        return
      }
      router.refresh()
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Asset</TableHead>
          <TableHead>Check</TableHead>
          <TableHead>Value</TableHead>
          <TableHead>Details</TableHead>
          <TableHead className="text-right">Action</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 ? (
          <TableRow>
            <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
              No data issues. Every reading passed the sanity gates.
            </TableCell>
          </TableRow>
        ) : (
          rows.map((row) => (
            <TableRow key={row.key}>
              <TableCell>
                <button
                  type="button"
                  className="font-mono font-semibold underline-offset-4 hover:underline"
                  onClick={() => onOpen(row.fleetId)}
                >
                  {row.fleetId}
                </button>
              </TableCell>
              <TableCell className="whitespace-nowrap">
                <Badge variant="secondary">{DATA_KIND_LABEL[row.kind]}</Badge>
              </TableCell>
              <TableCell className="font-mono text-xs">{row.rawValue || "(blank)"}</TableCell>
              <TableCell className="max-w-lg text-sm whitespace-normal">{row.details}</TableCell>
              <TableCell className="text-right">
                {row.anomalyId !== null ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busyId !== null}
                    onClick={() => row.anomalyId !== null && void dismiss(row.anomalyId)}
                  >
                    {busyId === row.anomalyId ? <Loader2Icon className="animate-spin" /> : <XIcon />}
                    Dismiss
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground">Log the movement</span>
                )}
              </TableCell>
            </TableRow>
          ))
        )}
      </TableBody>
    </Table>
  )
}

export function TyreHealthWorkspace({ overview }: { overview: TyreHealthOverview }) {
  const [tab, setTab] = useState<TabValue>("red")
  const [search, setSearch] = useState("")
  const [selected, setSelected] = useState<{ fleetId: string; axle: TyreAxleKey | null } | null>(
    null
  )
  const [exporting, setExporting] = useState(false)

  const term = normalizeTyreFleetId(search)
  const matches = (fleetId: string) => term === "" || fleetId.includes(term)

  const red = overview.queue.filter((row) => row.severity === "RED")
  const amber = overview.queue.filter((row) => row.severity === "AMBER")
  const vehicleMatches =
    term === ""
      ? []
      : overview.vehicles
          .filter((vehicle) => vehicle.fleetId.includes(term))
          .sort((a, b) => a.fleetId.localeCompare(b.fleetId, "en", { numeric: true }))
          .slice(0, 24)
  const selectedVehicle =
    selected === null
      ? null
      : (overview.vehicles.find((vehicle) => vehicle.fleetId === selected.fleetId) ?? null)

  const open = (fleetId: string, axle: TyreAxleKey | null = null) =>
    setSelected({ fleetId, axle })

  const exportWeekly = async () => {
    setExporting(true)
    try {
      const { buildTyreWeeklyReportPdf } = await import("@/lib/tyre-health/report-pdf")
      const result = buildTyreWeeklyReportPdf(overview)
      saveAs(new Blob([result.buffer], { type: "application/pdf" }), result.fileName)
      toast.add({ title: "Weekly report downloaded", description: result.fileName, type: "success" })
    } catch {
      toast.add({ title: "Could not build the weekly report", type: "error" })
    } finally {
      setExporting(false)
    }
  }

  const redRows = red.filter((row) => matches(row.fleetId))
  const amberRows = amber.filter((row) => matches(row.fleetId))
  const dataRows = overview.dataChecks.filter((row) => matches(row.fleetId))
  const swapRows = overview.swapLog.filter((row) => matches(row.fleetId))

  return (
    <div className="flex flex-col gap-6">
      <TyreUploadPanel syncedThrough={overview.syncedThrough} />

      <section aria-label="Tyre KPIs" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <KpiCard label="🔴 Pull Now" value={overview.kpis.pullNow} detail="Red axles" tone="red" />
        <KpiCard label="🟠 Monitor" value={overview.kpis.monitor} detail="Amber axles" tone="amber" />
        <KpiCard
          label="🔧 In Workshop / Tyre Bay"
          value={overview.kpis.inWorkshopOrBay}
          detail="Dispatched, not yet done"
          tone="blue"
        />
        <KpiCard
          label="✅ Resolved (This Month)"
          value={overview.kpis.resolvedThisMonth}
          detail="Marked done or auto-cleared"
          tone="green"
        />
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-xs">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search Fleet ID..."
              className="pl-8"
              aria-label="Search Fleet ID"
            />
          </div>
          <Button variant="outline" size="sm" disabled={exporting} onClick={() => void exportWeekly()}>
            {exporting ? <Loader2Icon className="animate-spin" /> : <FileDownIcon />}
            Weekly A4 Report (PDF)
          </Button>
        </div>

        {term !== "" ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">Inspect any unit:</span>
            {vehicleMatches.length === 0 ? (
              <span className="text-muted-foreground">No fleet matches “{term}”.</span>
            ) : (
              vehicleMatches.map((vehicle) => {
                const worst = vehicle.axles.some((axle) => axle.status === "RED")
                  ? "RED"
                  : vehicle.axles.some((axle) => axle.status === "AMBER")
                    ? "AMBER"
                    : "GREEN"
                return (
                  <Button
                    key={vehicle.fleetId}
                    size="sm"
                    variant="outline"
                    className={cn(
                      "font-mono",
                      worst === "RED" && "border-red-500/60",
                      worst === "AMBER" && "border-amber-500/60",
                      worst === "GREEN" && "border-emerald-500/60"
                    )}
                    onClick={() => open(vehicle.fleetId)}
                  >
                    {vehicle.fleetId}
                  </Button>
                )
              })
            )}
          </div>
        ) : null}

        <Tabs value={tab} onValueChange={(value: TabValue) => setTab(value)}>
          <TabsList className="h-auto flex-wrap">
            <TabsTrigger value="red">🔴 Pull Now ({redRows.length})</TabsTrigger>
            <TabsTrigger value="amber">🟠 Monitor ({amberRows.length})</TabsTrigger>
            <TabsTrigger value="data">⚪ Data / Unlogged Checks ({dataRows.length})</TabsTrigger>
            <TabsTrigger value="swaps">🔵 Swap Log (Info) ({swapRows.length})</TabsTrigger>
          </TabsList>
          <TabsContent value="red" className="rounded-xl border">
            <ActionTable
              rows={redRows}
              emptyText="Nothing to pull. No axle is Red."
              onOpen={(row) => open(row.fleetId, row.axleKey)}
            />
          </TabsContent>
          <TabsContent value="amber" className="rounded-xl border">
            <ActionTable
              rows={amberRows}
              emptyText="No axle needs monitoring."
              onOpen={(row) => open(row.fleetId, row.axleKey)}
            />
          </TabsContent>
          <TabsContent value="data" className="rounded-xl border">
            <DataCheckTable rows={dataRows} onOpen={(fleetId) => open(fleetId)} />
          </TabsContent>
          <TabsContent value="swaps" className="rounded-xl border">
            <SwapLogTable rows={swapRows} onOpen={(swap) => open(swap.fleetId, swap.axleKey)} />
          </TabsContent>
        </Tabs>
      </section>

      <TyreVehicleDrawer
        vehicle={selectedVehicle}
        queueRows={overview.queue}
        initialAxle={selected?.axle ?? null}
        onClose={() => setSelected(null)}
      />
    </div>
  )
}
