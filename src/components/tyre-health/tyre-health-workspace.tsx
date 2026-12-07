"use client"

import { saveAs } from "file-saver"
import {
  CircleCheckIcon,
  FileDownIcon,
  Loader2Icon,
  OctagonAlertIcon,
  SearchIcon,
  TriangleAlertIcon,
  WrenchIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react"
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
  type TyreRoute,
} from "@/lib/tyre-health/constants"
import { formatShortDay, severityLabel, swapTriggerText } from "@/lib/tyre-health/messages"
import type {
  TyreDataCheckRow,
  TyreHealthOverview,
  TyreQueueRow,
} from "@/lib/tyre-health/overview"
import { cn } from "@/lib/utils"

type TabValue = "red" | "amber" | "data" | "swapMismatches"
type Tone = "red" | "amber" | "blue" | "green" | "slate"

const DOT: Record<Tone, string> = {
  red: "bg-red-500",
  amber: "bg-amber-500",
  blue: "bg-blue-500",
  green: "bg-emerald-500",
  slate: "bg-zinc-400",
}

const TONE_TEXT: Record<Tone, string> = {
  red: "text-red-600 dark:text-red-400",
  amber: "text-amber-600 dark:text-amber-400",
  blue: "text-blue-600 dark:text-blue-400",
  green: "text-emerald-600 dark:text-emerald-400",
  slate: "text-muted-foreground",
}

const DATA_KIND_LABEL: Record<TyreDataCheckRow["kind"], string> = {
  INVALID_DATE: "Invalid date",
  IMPOSSIBLE_MM: "Impossible mm",
  BOUNCE_TYPO: "Bounce typo",
  UNLOGGED_INCREASE: "Unlogged swap?",
}

function Dot({ tone }: { tone: Tone }) {
  return <span aria-hidden className={cn("size-2 shrink-0 rounded-full", DOT[tone])} />
}

function KpiCard({
  label,
  value,
  detail,
  tone,
  icon: Icon,
}: {
  label: string
  value: number
  detail: string
  tone: Tone
  icon: LucideIcon
}) {
  return (
    <Card size="sm" className="min-w-0">
      <CardHeader className="min-w-0">
        <CardDescription className="flex min-w-0 items-center gap-1.5">
          <Icon className={cn("size-4 shrink-0", TONE_TEXT[tone])} />
          <span className="truncate">{label}</span>
        </CardDescription>
        <CardTitle className={cn("text-3xl tabular-nums", value > 0 && TONE_TEXT[tone])}>
          {value}
        </CardTitle>
      </CardHeader>
      <CardContent className="min-w-0">
        <span className="block truncate text-xs text-muted-foreground">{detail}</span>
      </CardContent>
    </Card>
  )
}

function SeverityBadge({ severity }: { severity: TyreQueueRow["severity"] }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        "gap-1.5",
        severity === "RED"
          ? "border-red-500/60 text-red-700 dark:text-red-400"
          : "border-amber-500/60 text-amber-700 dark:text-amber-400"
      )}
    >
      <Dot tone={severity === "RED" ? "red" : "amber"} />
      {severityLabel(severity)}
    </Badge>
  )
}

function RouteLabel({ route, swapMismatch }: { route: TyreRoute; swapMismatch: boolean }) {
  if (route === "TYRE_BAY" && swapMismatch) {
    return (
      <span className="inline-flex flex-wrap items-center gap-1 text-sm">
        Tyre Bay
        <Badge variant="outline" className="border-blue-500/60 text-blue-700 dark:text-blue-400">
          Swap Mismatch
        </Badge>
      </span>
    )
  }
  return <span className="text-sm">{routeLabelOf(route, swapMismatch)}</span>
}

function IssueBullets({ issues, max = 2 }: { issues: string[]; max?: number }) {
  const shown = issues.slice(0, max)
  return (
    <ul className="flex min-w-0 flex-col gap-0.5 text-sm">
      {shown.map((issue) => (
        <li key={issue} className="flex min-w-0 gap-1.5">
          <span aria-hidden className="text-muted-foreground">
            •
          </span>
          <span className="min-w-0 break-words">{issue}</span>
        </li>
      ))}
      {issues.length > max ? (
        <li className="pl-3 text-xs text-muted-foreground">+{issues.length - max} more</li>
      ) : null}
    </ul>
  )
}

// ---------------------------------------------------------------------------
// Action queue: table on md+, tappable cards below md
// ---------------------------------------------------------------------------

function ActionQueue({
  rows,
  emptyText,
  onOpen,
}: {
  rows: TyreQueueRow[]
  emptyText: string
  onOpen: (row: TyreQueueRow) => void
}) {
  if (rows.length === 0) {
    return <p className="py-10 text-center text-sm text-muted-foreground">{emptyText}</p>
  }
  return (
    <>
      <div className="hidden overflow-x-auto md:block">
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
            {rows.map((row) => (
              <TableRow key={row.key} className="cursor-pointer" onClick={() => onOpen(row)}>
                <TableCell className="align-top whitespace-nowrap">
                  <span className="font-mono font-semibold">{row.fleetId}</span>
                  <span className="block text-xs text-muted-foreground">
                    {row.axleLabel} · {row.assetType === "TRUCK" ? "Truck" : "Trailer"}
                  </span>
                </TableCell>
                <TableCell className="align-top">
                  <SeverityBadge severity={row.severity} />
                </TableCell>
                <TableCell className="max-w-md align-top whitespace-normal">
                  <IssueBullets issues={row.issues} />
                </TableCell>
                <TableCell className="align-top whitespace-nowrap">
                  <RouteLabel route={row.routeTo} swapMismatch={row.swapMismatch} />
                </TableCell>
                <TableCell className="align-top text-sm whitespace-nowrap">
                  {interventionStatusLabelOf(row.interventionStatus)}
                </TableCell>
                <TableCell className="text-right align-top tabular-nums">{row.daysOpen}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <ul className="flex flex-col divide-y md:hidden">
        {rows.map((row) => (
          <li key={row.key}>
            <button
              type="button"
              onClick={() => onOpen(row)}
              className="flex w-full min-w-0 flex-col gap-2 p-3 text-left transition-colors hover:bg-muted/50"
            >
              <div className="flex min-w-0 items-start justify-between gap-2">
                <div className="min-w-0">
                  <span className="block font-mono font-bold">{row.fleetId}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {row.axleLabel} · {row.assetType === "TRUCK" ? "Truck" : "Trailer"}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <SeverityBadge severity={row.severity} />
                  <span className="text-xs text-muted-foreground tabular-nums">{row.daysOpen}d</span>
                </div>
              </div>
              <IssueBullets issues={row.issues} />
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span className="flex items-center gap-1">
                  Route:{" "}
                  <span
                    className={cn(
                      "font-medium text-foreground",
                      row.swapMismatch && "text-blue-700 dark:text-blue-400"
                    )}
                  >
                    {routeLabelOf(row.routeTo, row.swapMismatch)}
                  </span>
                </span>
                <span>
                  Status:{" "}
                  <span className="font-medium text-foreground">
                    {interventionStatusLabelOf(row.interventionStatus)}
                  </span>
                </span>
              </div>
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

// ---------------------------------------------------------------------------
// Swap mismatches: axles a tyre swap left imbalanced (Tyre Bay, not Workshop)
// ---------------------------------------------------------------------------

function SwapTriggers({ row }: { row: TyreQueueRow }) {
  if (row.triggeringSwaps.length === 0) {
    return <span className="text-sm text-muted-foreground">Swap on {formatShortDay(row.latestDate)}</span>
  }
  return (
    <ul className="flex min-w-0 flex-col gap-0.5">
      {row.triggeringSwaps.map((swap) => (
        <li
          key={`${swap.position}|${swap.currDate}`}
          className="font-mono text-sm break-words text-blue-700 dark:text-blue-400"
        >
          {swapTriggerText(swap)}
        </li>
      ))}
    </ul>
  )
}

function SwapMismatches({
  rows,
  onOpen,
}: {
  rows: TyreQueueRow[]
  onOpen: (row: TyreQueueRow) => void
}) {
  if (rows.length === 0) {
    return (
      <p className="py-10 text-center text-sm text-muted-foreground">
        No axles are imbalanced due to tyre swaps.
      </p>
    )
  }
  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Asset &amp; Axle</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Imbalance Created</TableHead>
              <TableHead>Triggering Swap</TableHead>
              <TableHead>Intervention Status</TableHead>
              <TableHead className="text-right">Days Open</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.key} className="cursor-pointer" onClick={() => onOpen(row)}>
                <TableCell className="align-top whitespace-nowrap">
                  <span className="font-mono font-semibold">{row.fleetId}</span>
                  <span className="text-sm text-muted-foreground"> · {row.axleLabel}</span>
                </TableCell>
                <TableCell className="align-top">
                  <SeverityBadge severity={row.severity} />
                </TableCell>
                <TableCell className="max-w-md align-top whitespace-normal">
                  <IssueBullets issues={row.issues} />
                </TableCell>
                <TableCell className="max-w-xs align-top whitespace-normal">
                  <SwapTriggers row={row} />
                </TableCell>
                <TableCell className="align-top text-sm whitespace-nowrap">
                  {interventionStatusLabelOf(row.interventionStatus)}
                </TableCell>
                <TableCell className="text-right align-top tabular-nums">{row.daysOpen}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <ul className="flex flex-col divide-y md:hidden">
        {rows.map((row) => (
          <li key={row.key}>
            <button
              type="button"
              onClick={() => onOpen(row)}
              className="flex w-full min-w-0 flex-col gap-2 p-3 text-left transition-colors hover:bg-muted/50"
            >
              <div className="flex min-w-0 items-start justify-between gap-2">
                <span className="min-w-0 truncate">
                  <span className="font-mono font-bold">{row.fleetId}</span>
                  <span className="text-xs text-muted-foreground"> · {row.axleLabel}</span>
                </span>
                <div className="flex shrink-0 items-center gap-2">
                  <SeverityBadge severity={row.severity} />
                  <span className="text-xs text-muted-foreground tabular-nums">{row.daysOpen}d</span>
                </div>
              </div>
              <IssueBullets issues={row.issues} />
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-xs text-muted-foreground">Triggering swap</span>
                <SwapTriggers row={row} />
              </div>
              <span className="text-xs text-muted-foreground">
                Status:{" "}
                <span className="font-medium text-foreground">
                  {interventionStatusLabelOf(row.interventionStatus)}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

// ---------------------------------------------------------------------------
// Data checks
// ---------------------------------------------------------------------------

function DataChecks({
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

  const action = (row: TyreDataCheckRow) =>
    row.anomalyId !== null ? (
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
    )

  if (rows.length === 0) {
    return (
      <p className="py-10 text-center text-sm text-muted-foreground">
        No data issues. Every reading passed the sanity gates.
      </p>
    )
  }
  return (
    <>
      <div className="hidden overflow-x-auto md:block">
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
            {rows.map((row) => (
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
                <TableCell className="text-right">{action(row)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <ul className="flex flex-col divide-y md:hidden">
        {rows.map((row) => (
          <li key={row.key} className="flex min-w-0 flex-col gap-1.5 p-3">
            <div className="flex min-w-0 items-center justify-between gap-2">
              <button
                type="button"
                className="font-mono font-bold underline-offset-4 hover:underline"
                onClick={() => onOpen(row.fleetId)}
              >
                {row.fleetId}
              </button>
              <Badge variant="secondary">{DATA_KIND_LABEL[row.kind]}</Badge>
            </div>
            <span className="font-mono text-xs break-all">{row.rawValue || "(blank)"}</span>
            <p className="text-sm break-words text-muted-foreground">{row.details}</p>
            <div className="flex justify-end">{action(row)}</div>
          </li>
        ))}
      </ul>
    </>
  )
}

// ---------------------------------------------------------------------------
// Workspace
// ---------------------------------------------------------------------------

function TabLabel({ tone, label, count }: { tone: Tone; label: string; count: number }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Dot tone={tone} />
      <span className="truncate">{label}</span>
      <span className="rounded-full bg-muted px-1.5 text-[11px] font-semibold tabular-nums">{count}</span>
    </span>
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

  // Mechanical findings (Workshop) and swap mismatches (Tyre Bay) never mix.
  const redRows = overview.pullNow.filter((row) => matches(row.fleetId))
  const amberRows = overview.monitor.filter((row) => matches(row.fleetId))
  const dataRows = overview.dataChecks.filter((row) => matches(row.fleetId))
  const swapRows = overview.swapMismatches.filter((row) => matches(row.fleetId))

  return (
    <div className="flex max-w-full min-w-0 flex-col gap-6 overflow-x-hidden">
      <TyreUploadPanel syncedThrough={overview.syncedThrough} />

      <section aria-label="Tyre KPIs" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Pull Now" value={overview.kpis.pullNow} detail="Mechanical Red axles" tone="red" icon={OctagonAlertIcon} />
        <KpiCard label="Monitor" value={overview.kpis.monitor} detail="Mechanical Amber axles" tone="amber" icon={TriangleAlertIcon} />
        <KpiCard
          label="In Workshop / Bay"
          value={overview.kpis.inWorkshopOrBay}
          detail="Dispatched, not done"
          tone="blue"
          icon={WrenchIcon}
        />
        <KpiCard
          label="Resolved (Month)"
          value={overview.kpis.resolvedThisMonth}
          detail="Done or auto-cleared"
          tone="green"
          icon={CircleCheckIcon}
        />
      </section>

      <section className="flex min-w-0 flex-col gap-3">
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
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">Inspect any unit:</span>
            {vehicleMatches.length === 0 ? (
              <span className="text-muted-foreground">No fleet matches “{term}”.</span>
            ) : (
              vehicleMatches.map((vehicle) => {
                const tone: Tone = vehicle.axles.some((axle) => axle.status === "RED")
                  ? "red"
                  : vehicle.axles.some((axle) => axle.status === "AMBER")
                    ? "amber"
                    : "green"
                return (
                  <Button
                    key={vehicle.fleetId}
                    size="sm"
                    variant="outline"
                    className="gap-1.5 font-mono"
                    onClick={() => open(vehicle.fleetId)}
                  >
                    <Dot tone={tone} />
                    {vehicle.fleetId}
                  </Button>
                )
              })
            )}
          </div>
        ) : null}

        <Tabs value={tab} onValueChange={(value: TabValue) => setTab(value)} className="min-w-0 gap-3">
          <TabsList className="grid h-auto! w-full grid-cols-2 gap-1 p-1 sm:inline-flex sm:w-auto">
            <TabsTrigger value="red" className="min-w-0 px-2 py-1.5">
              <TabLabel tone="red" label="Pull Now" count={redRows.length} />
            </TabsTrigger>
            <TabsTrigger value="amber" className="min-w-0 px-2 py-1.5">
              <TabLabel tone="amber" label="Monitor" count={amberRows.length} />
            </TabsTrigger>
            <TabsTrigger value="data" className="min-w-0 px-2 py-1.5">
              <TabLabel tone="slate" label="Data Checks" count={dataRows.length} />
            </TabsTrigger>
            <TabsTrigger value="swapMismatches" className="min-w-0 px-2 py-1.5">
              <TabLabel tone="blue" label="Swap Mismatches" count={swapRows.length} />
            </TabsTrigger>
          </TabsList>
          <TabsContent value="red" className="min-w-0 overflow-hidden rounded-xl border">
            <ActionQueue
              rows={redRows}
              emptyText="Nothing to pull. No axle is mechanically Red."
              onOpen={(row) => open(row.fleetId, row.axleKey)}
            />
          </TabsContent>
          <TabsContent value="amber" className="min-w-0 overflow-hidden rounded-xl border">
            <ActionQueue
              rows={amberRows}
              emptyText="No axle needs monitoring."
              onOpen={(row) => open(row.fleetId, row.axleKey)}
            />
          </TabsContent>
          <TabsContent value="data" className="min-w-0 overflow-hidden rounded-xl border">
            <DataChecks rows={dataRows} onOpen={(fleetId) => open(fleetId)} />
          </TabsContent>
          <TabsContent value="swapMismatches" className="min-w-0 overflow-hidden rounded-xl border">
            <SwapMismatches rows={swapRows} onOpen={(row) => open(row.fleetId, row.axleKey)} />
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
