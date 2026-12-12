"use client"

import { saveAs } from "file-saver"
import {
  ChevronDownIcon,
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
import { Fragment, useMemo, useState } from "react"

import { dismissTyreAnomaly } from "@/actions/tyre-health"
import { TyreUploadPanel } from "@/components/tyre-health/tyre-upload-panel"
import {
  TyreVehicleDrawer,
  type TyreDrawerView,
} from "@/components/tyre-health/tyre-vehicle-drawer"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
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
  axleLabelOf,
  normalizeTyreFleetId,
  type TyreAxleKey,
} from "@/lib/tyre-health/constants"
import {
  axleConfigLabel,
  formatShortDay,
  severityLabel,
  swapTriggerText,
} from "@/lib/tyre-health/messages"
import {
  diaryRows,
  groupAxleLabels,
  groupInterventionStatusLabel,
  groupQueueByVehicle,
  groupRouteLabel,
  isMechanicalMonitor,
  isMechanicalPull,
  type TyreDataCheckRow,
  type TyreDiaryDestination,
  type TyreDiaryPeriod,
  type TyreDiaryStatus,
  type TyreDiaryType,
  type TyreHealthOverview,
  type TyreInterventionRow,
  type TyreQueueRow,
  type TyreVehicleQueueGroup,
} from "@/lib/tyre-health/overview"
import type { TyrePdfReportFilter } from "@/lib/tyre-health/report-pdf"
import { daysBetweenIso, type VehicleAnalysis } from "@/lib/tyre-health/rules"
import { cn } from "@/lib/utils"
import { toWorkshopDay } from "@/lib/workshop-events"

type TabValue = "red" | "amber" | "data" | "swapMismatches" | "diary"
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

const ACTIVE_RING: Record<Tone, string> = {
  red: "ring-2 ring-red-500/70",
  amber: "ring-2 ring-amber-500/70",
  blue: "ring-2 ring-blue-500/70",
  green: "ring-2 ring-emerald-500/70",
  slate: "ring-2 ring-zinc-400/70",
}

/** KPI tile that doubles as a view switch (ringed while its view is shown). */
function KpiCard({
  label,
  value,
  detail,
  tone,
  icon: Icon,
  active,
  onSelect,
}: {
  label: string
  value: number
  detail: string
  tone: Tone
  icon: LucideIcon
  active: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={active}
      className="group min-w-0 rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Card
        size="sm"
        className={cn(
          "h-full min-w-0 transition-shadow group-hover:shadow-md group-active:scale-[0.99]",
          active && ACTIVE_RING[tone]
        )}
      >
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
    </button>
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

function returnedAfterFixTitle(fix: NonNullable<TyreQueueRow["returnedAfterFix"]>): string {
  return [
    `Reset ${formatShortDay(fix.resetDate)}`,
    fix.note?.trim() || null,
    fix.by?.trim() ? `by ${fix.by.trim()}` : null,
  ]
    .filter(Boolean)
    .join(" · ")
}

/** The axle was manually fixed (baseline reset) recently and has re-flagged. */
function ReturnedAfterFixBadge({
  fix,
  severity,
}: {
  fix: TyreQueueRow["returnedAfterFix"]
  severity: TyreQueueRow["severity"]
}) {
  if (!fix) return null
  const title = returnedAfterFixTitle(fix)
  return (
    <Badge
      variant="outline"
      title={title}
      aria-label={`Returned after fix: ${title}`}
      className={cn(
        "gap-1 text-[10px]",
        severity === "RED"
          ? "border-red-500/60 bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-400"
          : "border-amber-500/60 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-400"
      )}
    >
      <TriangleAlertIcon className="size-3" />
      Returned after fix
    </Badge>
  )
}

function GroupRouteLabel({ group }: { group: TyreVehicleQueueGroup }) {
  if (group.routes.length === 1 && group.routes[0] === "TYRE_BAY" && group.swapMismatch) {
    return (
      <span className="inline-flex flex-wrap items-center gap-1 text-sm">
        Tyre Bay
        <Badge variant="outline" className="border-blue-500/60 text-blue-700 dark:text-blue-400">
          Swap Mismatch
        </Badge>
      </span>
    )
  }
  return <span className="text-sm">{groupRouteLabel(group)}</span>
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

/** One axle's issues as before; several axles get a bold `Drive 1:` prefix block each. */
function GroupIssues({ group }: { group: TyreVehicleQueueGroup }) {
  if (group.axles.length === 1) return <IssueBullets issues={group.axles[0].issues} />
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {group.axles.map((axle) => (
        <div key={axle.key} className="min-w-0">
          <span className="text-sm font-semibold">{axle.axleLabel}:</span>
          <IssueBullets issues={axle.issues} />
        </div>
      ))}
    </div>
  )
}

function groupAssetText(group: TyreVehicleQueueGroup): string {
  return `${groupAxleLabels(group)} · ${group.assetType === "TRUCK" ? "Truck" : "Trailer"}`
}

// ---------------------------------------------------------------------------
// Action queue: one row per truck / trailer; table on md+, cards below md
// ---------------------------------------------------------------------------

function ActionQueue({
  groups,
  emptyText,
  onOpen,
}: {
  groups: TyreVehicleQueueGroup[]
  emptyText: string
  onOpen: (group: TyreVehicleQueueGroup) => void
}) {
  if (groups.length === 0) {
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
            {groups.map((group) => (
              <TableRow key={group.fleetId} className="cursor-pointer" onClick={() => onOpen(group)}>
                <TableCell className="align-top whitespace-nowrap">
                  <span className="font-mono font-semibold">{group.fleetId}</span>
                  <span className="block text-xs text-muted-foreground">{groupAssetText(group)}</span>
                </TableCell>
                <TableCell className="align-top">
                  <div className="flex flex-col items-start gap-1">
                    <SeverityBadge severity={group.severity} />
                    <ReturnedAfterFixBadge fix={group.returnedAfterFix} severity={group.severity} />
                  </div>
                </TableCell>
                <TableCell className="max-w-md align-top whitespace-normal">
                  <GroupIssues group={group} />
                </TableCell>
                <TableCell className="align-top whitespace-nowrap">
                  <GroupRouteLabel group={group} />
                </TableCell>
                <TableCell className="align-top text-sm whitespace-nowrap">
                  {groupInterventionStatusLabel(group.axles)}
                </TableCell>
                <TableCell className="text-right align-top tabular-nums">{group.daysOpen}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <ul className="flex flex-col divide-y md:hidden">
        {groups.map((group) => (
          <li key={group.fleetId}>
            <button
              type="button"
              onClick={() => onOpen(group)}
              className="flex w-full min-w-0 flex-col gap-2 p-3 text-left transition-colors hover:bg-muted/50"
            >
              <div className="flex min-w-0 items-start justify-between gap-2">
                <div className="min-w-0">
                  <span className="block font-mono font-bold">{group.fleetId}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {groupAssetText(group)}
                  </span>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <div className="flex items-center gap-2">
                    <SeverityBadge severity={group.severity} />
                    <span className="text-xs text-muted-foreground tabular-nums">{group.daysOpen}d</span>
                  </div>
                  <ReturnedAfterFixBadge fix={group.returnedAfterFix} severity={group.severity} />
                </div>
              </div>
              <GroupIssues group={group} />
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span className="flex items-center gap-1">
                  Route:{" "}
                  <span
                    className={cn(
                      "font-medium text-foreground",
                      group.swapMismatch && "text-blue-700 dark:text-blue-400"
                    )}
                  >
                    {groupRouteLabel(group)}
                  </span>
                </span>
                <span>
                  Status:{" "}
                  <span className="font-medium text-foreground">
                    {groupInterventionStatusLabel(group.axles)}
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

function GroupSwapTriggers({ group }: { group: TyreVehicleQueueGroup }) {
  if (group.axles.length === 1) return <SwapTriggers row={group.axles[0]} />
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {group.axles.map((axle) => (
        <div key={axle.key} className="min-w-0">
          <span className="text-sm font-semibold">{axle.axleLabel}:</span>
          <SwapTriggers row={axle} />
        </div>
      ))}
    </div>
  )
}

function SwapMismatches({
  groups,
  onOpen,
}: {
  groups: TyreVehicleQueueGroup[]
  onOpen: (group: TyreVehicleQueueGroup) => void
}) {
  if (groups.length === 0) {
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
            {groups.map((group) => (
              <TableRow key={group.fleetId} className="cursor-pointer" onClick={() => onOpen(group)}>
                <TableCell className="align-top whitespace-nowrap">
                  <span className="font-mono font-semibold">{group.fleetId}</span>
                  <span className="block text-xs text-muted-foreground">{groupAssetText(group)}</span>
                </TableCell>
                <TableCell className="align-top">
                  <div className="flex flex-col items-start gap-1">
                    <SeverityBadge severity={group.severity} />
                    <ReturnedAfterFixBadge fix={group.returnedAfterFix} severity={group.severity} />
                  </div>
                </TableCell>
                <TableCell className="max-w-md align-top whitespace-normal">
                  <GroupIssues group={group} />
                </TableCell>
                <TableCell className="max-w-xs align-top whitespace-normal">
                  <GroupSwapTriggers group={group} />
                </TableCell>
                <TableCell className="align-top text-sm whitespace-nowrap">
                  {groupInterventionStatusLabel(group.axles)}
                </TableCell>
                <TableCell className="text-right align-top tabular-nums">{group.daysOpen}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <ul className="flex flex-col divide-y md:hidden">
        {groups.map((group) => (
          <li key={group.fleetId}>
            <button
              type="button"
              onClick={() => onOpen(group)}
              className="flex w-full min-w-0 flex-col gap-2 p-3 text-left transition-colors hover:bg-muted/50"
            >
              <div className="flex min-w-0 items-start justify-between gap-2">
                <div className="min-w-0">
                  <span className="block font-mono font-bold">{group.fleetId}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {groupAssetText(group)}
                  </span>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <div className="flex items-center gap-2">
                    <SeverityBadge severity={group.severity} />
                    <span className="text-xs text-muted-foreground tabular-nums">{group.daysOpen}d</span>
                  </div>
                  <ReturnedAfterFixBadge fix={group.returnedAfterFix} severity={group.severity} />
                </div>
              </div>
              <GroupIssues group={group} />
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-xs text-muted-foreground">Triggering swap</span>
                <GroupSwapTriggers group={group} />
              </div>
              <span className="text-xs text-muted-foreground">
                Status:{" "}
                <span className="font-medium text-foreground">
                  {groupInterventionStatusLabel(group.axles)}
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
// Action Diary: what is in the Workshop / Tyre Bay now, and what was done
// ---------------------------------------------------------------------------

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-md bg-muted p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "rounded px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors",
            value === option.value && "bg-background text-foreground shadow-sm"
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

const DIARY_STATUS_OPTIONS: readonly { value: TyreDiaryStatus; label: string }[] = [
  { value: "DISPATCHED", label: "Dispatched" },
  { value: "COMPLETED", label: "Completed" },
]

const DIARY_DESTINATION_OPTIONS: readonly { value: TyreDiaryDestination; label: string }[] = [
  { value: "ALL", label: "All" },
  { value: "WORKSHOP", label: "Workshop" },
  { value: "TYRE_BAY", label: "Tyre Bay" },
]

const DIARY_TYPE_OPTIONS: readonly { value: TyreDiaryType; label: string }[] = [
  { value: "MANUAL", label: "Manual Resets" },
  { value: "AUTO", label: "Auto-Cleared" },
  { value: "ALL", label: "All" },
]

const DIARY_PERIOD_OPTIONS: readonly { value: TyreDiaryPeriod; label: string }[] = [
  { value: "MONTH", label: "This Month" },
  { value: "LAST_90_DAYS", label: "Last 90 Days" },
]

/** Who dispatched (Dispatched view) or marked it done (Completed view). */
function actorOf(row: TyreInterventionRow, dispatched: boolean): string | null {
  const name = (dispatched ? row.dispatchedBy : row.resolvedBy)?.trim()
  return name ? name : null
}

function ByCell({
  row,
  dispatched,
  className = "text-sm",
}: {
  row: TyreInterventionRow
  dispatched: boolean
  className?: string
}) {
  const name = actorOf(row, dispatched)
  if (name) return <span className={cn("text-foreground", className)}>{name}</span>
  return (
    <span className={cn("text-muted-foreground", className)}>
      {!dispatched && !row.baselineResetDate ? "System" : "—"}
    </span>
  )
}

function completedCaption(type: TyreDiaryType, period: TyreDiaryPeriod): string {
  const what = type === "MANUAL" ? "Manual resets" : type === "AUTO" ? "Auto-cleared" : "Resolved"
  return `${what} ${period === "MONTH" ? "this month" : "in the last 90 days"}`
}

function destinationName(row: TyreInterventionRow): string {
  return row.routeTo === "TYRE_BAY" ? "Tyre Bay" : "Workshop"
}

function DestinationBadge({ row }: { row: TyreInterventionRow }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        row.routeTo === "TYRE_BAY"
          ? "border-blue-500/60 text-blue-700 dark:text-blue-400"
          : "border-indigo-500/60 text-indigo-700 dark:text-indigo-400"
      )}
    >
      {destinationName(row)}
    </Badge>
  )
}

/** "12 Dec · 3d in bay" from the dispatch time (falls back to creation). */
function sentText(row: TyreInterventionRow, today: string): { day: string; days: string } {
  const day = toWorkshopDay(new Date(row.dispatchedAt ?? row.createdAt))
  const days = Math.max(0, daysBetweenIso(day, today))
  return { day: formatShortDay(day), days: days === 0 ? "Sent today" : `${days}d in bay` }
}

function completedDay(row: TyreInterventionRow): string {
  return row.resolvedAt ? formatShortDay(toWorkshopDay(new Date(row.resolvedAt))) : "—"
}

function baselineText(row: TyreInterventionRow): string {
  return row.baselineResetDate ? formatShortDay(row.baselineResetDate) : "Auto-cleared"
}

function AssetAxle({ row }: { row: TyreInterventionRow }) {
  return (
    <>
      <span className="font-mono font-semibold">{row.fleetId}</span>
      <span className="block text-xs text-muted-foreground">
        {axleLabelOf(row.axleKey)} ·{" "}
        {row.assetType === "TRUCK" ? "Truck" : "Trailer"}
      </span>
    </>
  )
}

function ActionDiary({
  overview,
  status,
  onStatusChange,
  destination,
  onDestinationChange,
  type,
  onTypeChange,
  period,
  onPeriodChange,
  today,
  onOpen,
}: {
  overview: TyreHealthOverview
  status: TyreDiaryStatus
  onStatusChange: (status: TyreDiaryStatus) => void
  destination: TyreDiaryDestination
  onDestinationChange: (destination: TyreDiaryDestination) => void
  type: TyreDiaryType
  onTypeChange: (type: TyreDiaryType) => void
  period: TyreDiaryPeriod
  onPeriodChange: (period: TyreDiaryPeriod) => void
  today: string
  onOpen: (row: TyreInterventionRow) => void
}) {
  const rows = diaryRows(overview, status, destination, { type, period })
  const dispatched = status === "DISPATCHED"

  return (
    <div className="flex min-w-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b p-2.5">
        <Segmented label="Diary status" value={status} options={DIARY_STATUS_OPTIONS} onChange={onStatusChange} />
        <Segmented
          label="Destination"
          value={destination}
          options={DIARY_DESTINATION_OPTIONS}
          onChange={onDestinationChange}
        />
        {dispatched ? null : (
          <>
            <Segmented label="Resolution type" value={type} options={DIARY_TYPE_OPTIONS} onChange={onTypeChange} />
            <Segmented label="Period" value={period} options={DIARY_PERIOD_OPTIONS} onChange={onPeriodChange} />
          </>
        )}
        <span className="ml-auto text-xs text-muted-foreground">
          {dispatched ? "Currently in the Workshop / Tyre Bay" : completedCaption(type, period)}
        </span>
      </div>

      {rows.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          {dispatched
            ? "Nothing is currently in the workshop or tyre bay."
            : `Nothing matches: ${completedCaption(type, period).toLowerCase()}.`}
        </p>
      ) : (
        <>
          <div className="hidden overflow-x-auto md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Asset &amp; Axle</TableHead>
                  <TableHead>Destination</TableHead>
                  {dispatched ? (
                    <>
                      <TableHead>Issue</TableHead>
                      <TableHead>By</TableHead>
                      <TableHead className="text-right">Sent</TableHead>
                    </>
                  ) : (
                    <>
                      <TableHead>Action Taken</TableHead>
                      <TableHead>Baseline Reset</TableHead>
                      <TableHead>By</TableHead>
                      <TableHead className="text-right">Completed</TableHead>
                    </>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => {
                  const sent = sentText(row, today)
                  return (
                    <TableRow key={row.id} className="cursor-pointer" onClick={() => onOpen(row)}>
                      <TableCell className="align-top whitespace-nowrap">
                        <AssetAxle row={row} />
                      </TableCell>
                      <TableCell className="align-top">
                        <DestinationBadge row={row} />
                      </TableCell>
                      {dispatched ? (
                        <>
                          <TableCell className="max-w-md align-top text-sm whitespace-normal">
                            {row.issueSummary}
                          </TableCell>
                          <TableCell className="align-top whitespace-nowrap">
                            <ByCell row={row} dispatched />
                          </TableCell>
                          <TableCell className="text-right align-top whitespace-nowrap">
                            <span className="text-sm">{sent.day}</span>
                            <span className="block text-xs text-muted-foreground tabular-nums">{sent.days}</span>
                          </TableCell>
                        </>
                      ) : (
                        <>
                          <TableCell className="max-w-md align-top text-sm whitespace-normal">
                            {row.resolutionNote || "—"}
                          </TableCell>
                          <TableCell
                            className={cn(
                              "align-top text-sm whitespace-nowrap",
                              !row.baselineResetDate && "text-muted-foreground"
                            )}
                          >
                            {baselineText(row)}
                          </TableCell>
                          <TableCell className="align-top whitespace-nowrap">
                            <ByCell row={row} dispatched={false} />
                          </TableCell>
                          <TableCell className="text-right align-top text-sm whitespace-nowrap">
                            {completedDay(row)}
                          </TableCell>
                        </>
                      )}
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>

          <ul className="flex flex-col divide-y md:hidden">
            {rows.map((row) => {
              const sent = sentText(row, today)
              return (
                <li key={row.id}>
                  <button
                    type="button"
                    onClick={() => onOpen(row)}
                    className="flex w-full min-w-0 flex-col gap-2 p-3 text-left transition-colors hover:bg-muted/50"
                  >
                    <div className="flex min-w-0 items-start justify-between gap-2">
                      <div className="min-w-0">
                        <AssetAxle row={row} />
                      </div>
                      <DestinationBadge row={row} />
                    </div>
                    <p className="text-sm break-words">
                      {dispatched ? row.issueSummary : row.resolutionNote || "—"}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      {dispatched ? (
                        <span>
                          Sent <span className="font-medium text-foreground">{sent.day}</span> · {sent.days}
                        </span>
                      ) : (
                        <>
                          <span>
                            Baseline: <span className="font-medium text-foreground">{baselineText(row)}</span>
                          </span>
                          <span>
                            Completed: <span className="font-medium text-foreground">{completedDay(row)}</span>
                          </span>
                        </>
                      )}
                      <span>
                        By: <ByCell row={row} dispatched={dispatched} className="font-medium" />
                      </span>
                    </div>
                  </button>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Global Fleet ID search (every unit, whatever its status)
// ---------------------------------------------------------------------------

type SearchStatus = "PULL_NOW" | "SWAP_MISMATCH" | "MONITOR" | "HEALTHY"

const SEARCH_STATUS: Record<SearchStatus, { label: string; tone: Tone; badge: string }> = {
  PULL_NOW: { label: "Pull Now", tone: "red", badge: "border-red-500/60 text-red-700 dark:text-red-400" },
  SWAP_MISMATCH: {
    label: "Swap Mismatch",
    tone: "blue",
    badge: "border-blue-500/60 text-blue-700 dark:text-blue-400",
  },
  MONITOR: { label: "Monitor", tone: "amber", badge: "border-amber-500/60 text-amber-700 dark:text-amber-400" },
  HEALTHY: {
    label: "Healthy",
    tone: "green",
    badge: "border-emerald-500/60 text-emerald-700 dark:text-emerald-400",
  },
}

const SEARCH_LIMIT = 50

type SearchResult = {
  vehicle: VehicleAnalysis
  status: SearchStatus
  issues: TyreQueueRow[]
  dataChecks: number
}

function searchStatusOf(rows: TyreQueueRow[]): SearchStatus {
  if (rows.some(isMechanicalPull)) return "PULL_NOW"
  if (rows.some((row) => row.swapMismatch)) return "SWAP_MISMATCH"
  if (rows.some(isMechanicalMonitor)) return "MONITOR"
  return "HEALTHY"
}

function SearchStatusBadge({ status }: { status: SearchStatus }) {
  const meta = SEARCH_STATUS[status]
  return (
    <Badge variant="outline" className={cn("gap-1.5", meta.badge)}>
      <Dot tone={meta.tone} />
      {meta.label}
    </Badge>
  )
}

function vehicleTypeText(vehicle: VehicleAnalysis): string {
  return `${vehicle.assetType === "TRUCK" ? "Truck" : "Trailer"} · ${axleConfigLabel(vehicle.axleConfig)}`
}

function ResultSummary({ result }: { result: SearchResult }) {
  if (result.issues.length === 0) {
    return (
      <span className="text-sm text-muted-foreground">
        Latest check {formatShortDay(result.vehicle.latestDate)}
      </span>
    )
  }
  const [first] = result.issues
  return (
    <span className="text-sm break-words">
      <span className="text-muted-foreground">{first.axleLabel}:</span> {first.issueSummary}
      {result.issues.length > 1 ? (
        <span className="text-xs text-muted-foreground"> · +{result.issues.length - 1} more axle(s)</span>
      ) : null}
    </span>
  )
}

function DataCheckCount({ count }: { count: number }) {
  if (count === 0) return null
  return (
    <Badge variant="secondary" className="tabular-nums">
      {count} data check{count === 1 ? "" : "s"}
    </Badge>
  )
}

function SearchResults({
  term,
  results,
  total,
  onClear,
  onOpen,
}: {
  term: string
  results: SearchResult[]
  total: number
  onClear: () => void
  onOpen: (fleetId: string) => void
}) {
  return (
    <section aria-label="Search results" className="min-w-0 overflow-hidden rounded-xl border">
      <div className="flex items-center justify-between gap-2 border-b p-2.5">
        <span className="text-sm">
          <span className="font-semibold">Search Results</span>{" "}
          <span className="text-muted-foreground">
            for “{term}” · {total} unit{total === 1 ? "" : "s"}
            {total > results.length ? ` (showing first ${results.length})` : ""}
          </span>
        </span>
        <Button size="sm" variant="ghost" onClick={onClear}>
          <XIcon />
          Clear
        </Button>
      </div>

      {results.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">No fleet matches “{term}”.</p>
      ) : (
        <>
          <div className="hidden overflow-x-auto md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Fleet ID</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Active Issues / Latest Check</TableHead>
                  <TableHead className="text-right">Data Checks</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {results.map((result) => (
                  <TableRow
                    key={result.vehicle.fleetId}
                    className="cursor-pointer"
                    onClick={() => onOpen(result.vehicle.fleetId)}
                  >
                    <TableCell className="align-top font-mono font-semibold whitespace-nowrap">
                      {result.vehicle.fleetId}
                    </TableCell>
                    <TableCell className="align-top text-sm whitespace-nowrap">
                      {vehicleTypeText(result.vehicle)}
                    </TableCell>
                    <TableCell className="align-top">
                      <SearchStatusBadge status={result.status} />
                    </TableCell>
                    <TableCell className="max-w-md align-top whitespace-normal">
                      <ResultSummary result={result} />
                    </TableCell>
                    <TableCell className="text-right align-top">
                      {result.dataChecks > 0 ? (
                        <DataCheckCount count={result.dataChecks} />
                      ) : (
                        <span className="text-sm text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <ul className="flex flex-col divide-y md:hidden">
            {results.map((result) => (
              <li key={result.vehicle.fleetId}>
                <button
                  type="button"
                  onClick={() => onOpen(result.vehicle.fleetId)}
                  className="flex w-full min-w-0 flex-col gap-1.5 p-3 text-left transition-colors hover:bg-muted/50"
                >
                  <div className="flex min-w-0 items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="block font-mono font-bold">{result.vehicle.fleetId}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {vehicleTypeText(result.vehicle)}
                      </span>
                    </div>
                    <SearchStatusBadge status={result.status} />
                  </div>
                  <ResultSummary result={result} />
                  <div>
                    <DataCheckCount count={result.dataChecks} />
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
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

type Selection = { fleetId: string; axle: TyreAxleKey | null; view: TyreDrawerView }

export function TyreHealthWorkspace({ overview }: { overview: TyreHealthOverview }) {
  const [tab, setTab] = useState<TabValue>("red")
  const [diaryStatus, setDiaryStatus] = useState<TyreDiaryStatus>("DISPATCHED")
  const [diaryDestination, setDiaryDestination] = useState<TyreDiaryDestination>("ALL")
  const [diaryType, setDiaryType] = useState<TyreDiaryType>("MANUAL")
  const [diaryPeriod, setDiaryPeriod] = useState<TyreDiaryPeriod>("MONTH")
  const [search, setSearch] = useState("")
  const [selected, setSelected] = useState<Selection | null>(null)
  const [exporting, setExporting] = useState(false)

  const term = normalizeTyreFleetId(search)
  // Derived from the snapshot time so rendering stays pure / hydration-safe.
  const today = toWorkshopDay(new Date(overview.generatedAt))

  const queueByFleet = useMemo(() => {
    const map = new Map<string, TyreQueueRow[]>()
    for (const row of overview.queue) map.set(row.fleetId, [...(map.get(row.fleetId) ?? []), row])
    return map
  }, [overview.queue])
  // One row per truck / trailer in the triage tabs; counts follow the rows.
  const pullNowGroups = useMemo(() => groupQueueByVehicle(overview.pullNow), [overview.pullNow])
  const monitorGroups = useMemo(() => groupQueueByVehicle(overview.monitor), [overview.monitor])
  const swapMismatchGroups = useMemo(
    () => groupQueueByVehicle(overview.swapMismatches),
    [overview.swapMismatches]
  )
  // Matches the PDF's grouped Workshop + Tyre Bay rows (a vehicle in both is in both).
  const openItemCount =
    groupQueueByVehicle([...overview.pullNow, ...overview.monitor]).length + swapMismatchGroups.length
  const dataChecksByFleet = useMemo(() => {
    const map = new Map<string, number>()
    for (const row of overview.dataChecks) map.set(row.fleetId, (map.get(row.fleetId) ?? 0) + 1)
    return map
  }, [overview.dataChecks])

  const searchMatches =
    term === ""
      ? []
      : overview.vehicles
          .filter((vehicle) => vehicle.fleetId.includes(term))
          .sort(
            (a, b) =>
              // Exact match first, then natural fleet-id order.
              Number(b.fleetId === term) - Number(a.fleetId === term) ||
              a.fleetId.localeCompare(b.fleetId, "en", { numeric: true })
          )
  const searchResults: SearchResult[] = searchMatches.slice(0, SEARCH_LIMIT).map((vehicle) => {
    const issues = queueByFleet.get(vehicle.fleetId) ?? []
    return {
      vehicle,
      status: searchStatusOf(issues),
      issues,
      dataChecks: dataChecksByFleet.get(vehicle.fleetId) ?? 0,
    }
  })

  const selectedVehicle =
    selected === null
      ? null
      : (overview.vehicles.find((vehicle) => vehicle.fleetId === selected.fleetId) ?? null)

  const open = (fleetId: string, axle: TyreAxleKey | null = null, view: TyreDrawerView = 0) =>
    setSelected({ fleetId, axle, view })

  const showTab = (next: TabValue, status?: TyreDiaryStatus) => {
    setSearch("")
    setTab(next)
    if (status) setDiaryStatus(status)
  }
  const searching = term !== ""
  const kpiActive = (next: TabValue, status?: TyreDiaryStatus) =>
    !searching && tab === next && (status === undefined || diaryStatus === status)

  const exportWeekly = async (filter: TyrePdfReportFilter) => {
    setExporting(true)
    try {
      const { buildTyreWeeklyReportPdf } = await import("@/lib/tyre-health/report-pdf")
      const result = buildTyreWeeklyReportPdf(overview, new Date(), filter)
      saveAs(new Blob([result.buffer], { type: "application/pdf" }), result.fileName)
      toast.add({ title: "Weekly report downloaded", description: result.fileName, type: "success" })
    } catch {
      toast.add({ title: "Could not build the weekly report", type: "error" })
    } finally {
      setExporting(false)
    }
  }

  const pdfOptions: { value: TyrePdfReportFilter; label: string; count: number }[] = [
    { value: "ALL_OPEN", label: "All Open Items", count: openItemCount },
    { value: "PULL_NOW", label: "Pull Now Only", count: pullNowGroups.length },
    { value: "MONITOR", label: "Monitor Only", count: monitorGroups.length },
    { value: "SWAP_MISMATCHES", label: "Swap Mismatches Only", count: swapMismatchGroups.length },
    { value: "DISPATCHED", label: "In Workshop / Bay", count: overview.kpis.inWorkshopOrBay },
  ]

  return (
    <div className="flex max-w-full min-w-0 flex-col gap-6 overflow-x-hidden">
      <TyreUploadPanel syncedThrough={overview.syncedThrough} />

      <section aria-label="Tyre KPIs" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          label="Pull Now"
          value={pullNowGroups.length}
          detail="Mechanical Red units"
          tone="red"
          icon={OctagonAlertIcon}
          active={kpiActive("red")}
          onSelect={() => showTab("red")}
        />
        <KpiCard
          label="Monitor"
          value={monitorGroups.length}
          detail="Mechanical Amber units"
          tone="amber"
          icon={TriangleAlertIcon}
          active={kpiActive("amber")}
          onSelect={() => showTab("amber")}
        />
        <KpiCard
          label="In Workshop / Bay"
          value={overview.kpis.inWorkshopOrBay}
          detail="Dispatched, not done"
          tone="blue"
          icon={WrenchIcon}
          active={kpiActive("diary", "DISPATCHED")}
          onSelect={() => showTab("diary", "DISPATCHED")}
        />
        <KpiCard
          label="Resolved (Month)"
          value={overview.kpis.resolvedThisMonth}
          detail="Done or auto-cleared"
          tone="green"
          icon={CircleCheckIcon}
          active={kpiActive("diary", "COMPLETED")}
          onSelect={() => showTab("diary", "COMPLETED")}
        />
      </section>

      <section className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-xs">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setSearch("")
              }}
              placeholder="Search Fleet ID..."
              className="pr-8 pl-8"
              aria-label="Search Fleet ID"
            />
            {search !== "" ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearch("")}
                className="absolute top-1/2 right-1.5 flex size-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <XIcon className="size-4" />
              </button>
            ) : null}
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" size="sm" disabled={exporting} />}>
              {exporting ? <Loader2Icon className="animate-spin" /> : <FileDownIcon />}
              Weekly A4 Report (PDF)
              <ChevronDownIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-60">
              {pdfOptions.map((option, index) => (
                <Fragment key={option.value}>
                  {index === 1 ? <DropdownMenuSeparator /> : null}
                  <DropdownMenuItem onClick={() => void exportWeekly(option.value)}>
                    {option.label}
                    <span className="ml-auto pl-4 text-xs text-muted-foreground tabular-nums">
                      ({option.count})
                    </span>
                  </DropdownMenuItem>
                </Fragment>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {searching ? (
          <SearchResults
            term={term}
            results={searchResults}
            total={searchMatches.length}
            onClear={() => setSearch("")}
            onOpen={(fleetId) => open(fleetId)}
          />
        ) : (
          <Tabs value={tab} onValueChange={(value: TabValue) => setTab(value)} className="min-w-0 gap-3">
            <TabsList className="grid h-auto! w-full grid-cols-2 gap-1 p-1 sm:inline-flex sm:w-auto">
              <TabsTrigger value="red" className="min-w-0 px-2 py-1.5">
                <TabLabel tone="red" label="Pull Now" count={pullNowGroups.length} />
              </TabsTrigger>
              <TabsTrigger value="amber" className="min-w-0 px-2 py-1.5">
                <TabLabel tone="amber" label="Monitor" count={monitorGroups.length} />
              </TabsTrigger>
              <TabsTrigger value="data" className="min-w-0 px-2 py-1.5">
                <TabLabel tone="slate" label="Data Checks" count={overview.dataChecks.length} />
              </TabsTrigger>
              <TabsTrigger value="swapMismatches" className="min-w-0 px-2 py-1.5">
                <TabLabel tone="blue" label="Swap Mismatches" count={swapMismatchGroups.length} />
              </TabsTrigger>
              <TabsTrigger value="diary" className="col-span-2 min-w-0 px-2 py-1.5 sm:col-span-1">
                <TabLabel tone="green" label="Action Diary" count={overview.dispatchedInterventions.length} />
              </TabsTrigger>
            </TabsList>
            <TabsContent value="red" className="min-w-0 overflow-hidden rounded-xl border">
              <ActionQueue
                groups={pullNowGroups}
                emptyText="Nothing to pull. No axle is mechanically Red."
                onOpen={(group) => open(group.fleetId, group.primaryAxleKey)}
              />
            </TabsContent>
            <TabsContent value="amber" className="min-w-0 overflow-hidden rounded-xl border">
              <ActionQueue
                groups={monitorGroups}
                emptyText="No axle needs monitoring."
                onOpen={(group) => open(group.fleetId, group.primaryAxleKey)}
              />
            </TabsContent>
            <TabsContent value="data" className="min-w-0 overflow-hidden rounded-xl border">
              <DataChecks rows={overview.dataChecks} onOpen={(fleetId) => open(fleetId)} />
            </TabsContent>
            <TabsContent value="swapMismatches" className="min-w-0 overflow-hidden rounded-xl border">
              <SwapMismatches
                groups={swapMismatchGroups}
                onOpen={(group) => open(group.fleetId, group.primaryAxleKey)}
              />
            </TabsContent>
            <TabsContent value="diary" className="min-w-0 overflow-hidden rounded-xl border">
              <ActionDiary
                overview={overview}
                status={diaryStatus}
                onStatusChange={setDiaryStatus}
                destination={diaryDestination}
                onDestinationChange={setDiaryDestination}
                type={diaryType}
                onTypeChange={setDiaryType}
                period={diaryPeriod}
                onPeriodChange={setDiaryPeriod}
                today={today}
                onOpen={(row) => open(row.fleetId, row.axleKey, 2)}
              />
            </TabsContent>
          </Tabs>
        )}
      </section>

      <TyreVehicleDrawer
        vehicle={selectedVehicle}
        queueRows={overview.queue}
        initialAxle={selected?.axle ?? null}
        initialView={selected?.view ?? 0}
        onClose={() => setSelected(null)}
      />
    </div>
  )
}
