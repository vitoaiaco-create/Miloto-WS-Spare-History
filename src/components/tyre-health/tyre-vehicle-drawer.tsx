"use client"

import { saveAs } from "file-saver"
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  ClipboardCopyIcon,
  Loader2Icon,
  PrinterIcon,
  Undo2Icon,
  WrenchIcon,
} from "lucide-react"
import { useRouter } from "next/navigation"
import { useEffect, useMemo, useRef, useState, type ReactNode, type TouchEvent } from "react"

import {
  cancelTyreDispatch,
  dispatchTyreIntervention,
  getTyreVehicleContext,
  resolveTyreIntervention,
} from "@/actions/tyre-health"
import {
  AxleStatusBadge,
  SelectedAxleSummary,
  TyreAxleDiagram,
  TyreTrendStrip,
} from "@/components/tyre-health/tyre-axle-diagram"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { toast } from "@/components/ui/toast"
import {
  interventionStatusLabelOf,
  routeLabelOf,
  type TyreAxleKey,
  type TyreInterventionStatus,
  type TyreRoute,
} from "@/lib/tyre-health/constants"
import {
  ACTIVITY_KIND_LABEL,
  buildVehicleActivityLog,
  filterActivityLog,
  type ActivityEntry,
  type ActivityKind,
  type ActivityScope,
  type ContextIntervention,
  type TyreVehicleContext,
} from "@/lib/tyre-health/context"
import {
  axleConfigLabel,
  buildDispatchMessage,
  formatIsoDay,
  formatShortDay,
} from "@/lib/tyre-health/messages"
import type { TyreQueueRow } from "@/lib/tyre-health/overview"
import {
  daysBetweenIso,
  type AxleFinding,
  type AxleState,
  type AxleStatus,
  type VehicleAnalysis,
} from "@/lib/tyre-health/rules"
import { toWorkshopDay } from "@/lib/workshop-events"
import { cn } from "@/lib/utils"

const VIEWS = ["Axle Map", "30-Day History", "Action & Log"] as const
export type TyreDrawerView = 0 | 1 | 2
type ViewIndex = TyreDrawerView

/** Movement (px) before a touch is locked to a horizontal or vertical gesture. */
const DRAG_LOCK_PX = 8
/** Horizontal drag (px) needed on release to change view. */
const SWIPE_COMMIT_PX = 55
/** Drag resistance past the first / last view. */
const EDGE_RESISTANCE = 0.25

type DragAxis = "horizontal" | "vertical" | null

function defaultAxle(vehicle: VehicleAnalysis, preferred: TyreAxleKey | null): TyreAxleKey | null {
  if (preferred && vehicle.axles.some((axle) => axle.key === preferred)) return preferred
  const flagged =
    vehicle.axles.find((axle) => axle.status === "RED") ??
    vehicle.axles.find((axle) => axle.status === "AMBER")
  return flagged?.key ?? vehicle.axles[0]?.key ?? null
}

function worstStatus(vehicle: VehicleAnalysis): AxleStatus {
  if (vehicle.axles.some((axle) => axle.status === "RED")) return "RED"
  if (vehicle.axles.some((axle) => axle.status === "AMBER")) return "AMBER"
  return "GREEN"
}

/** `today` is captured when the context arrives (keeps render pure). */
type ContextState =
  | { status: "loading" }
  | { status: "ready"; context: TyreVehicleContext; today: string }
  | { status: "error"; error: string }

/** Loads the vehicle's 90-day cross-module context when its card opens. */
function useVehicleContext(fleetId: string) {
  const [state, setState] = useState<ContextState>({ status: "loading" })
  const [reloadToken, setReloadToken] = useState(0)

  useEffect(() => {
    let cancelled = false
    getTyreVehicleContext(fleetId)
      .then((result) => {
        if (cancelled) return
        setState(
          result.success
            ? { status: "ready", context: result.data, today: toWorkshopDay() }
            : { status: "error", error: result.error }
        )
      })
      .catch(() => {
        if (!cancelled) setState({ status: "error", error: "Could not load the activity log." })
      })
    return () => {
      cancelled = true
    }
  }, [fleetId, reloadToken])

  const reload = () => {
    setState({ status: "loading" })
    setReloadToken((token) => token + 1)
  }
  return { state, reload }
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

export function TyreVehicleDrawer({
  vehicle,
  queueRows,
  initialAxle,
  initialView = 0,
  onClose,
}: {
  vehicle: VehicleAnalysis | null
  queueRows: TyreQueueRow[]
  initialAxle: TyreAxleKey | null
  /** View to open on (2 = Action & Log). */
  initialView?: TyreDrawerView
  onClose: () => void
}) {
  return (
    <Dialog open={vehicle !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[90vh] w-[calc(100vw-1rem)] max-w-2xl flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        {vehicle ? (
          <VehicleCard
            key={`${vehicle.fleetId}|${initialAxle ?? ""}|${initialView}`}
            vehicle={vehicle}
            queueRows={queueRows.filter((row) => row.fleetId === vehicle.fleetId)}
            initialAxle={initialAxle}
            initialView={initialView}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function VehicleCard({
  vehicle,
  queueRows,
  initialAxle,
  initialView,
}: {
  vehicle: VehicleAnalysis
  queueRows: TyreQueueRow[]
  initialAxle: TyreAxleKey | null
  initialView: ViewIndex
}) {
  const [view, setView] = useState<ViewIndex>(initialView)
  const [axleKey, setAxleKey] = useState<TyreAxleKey | null>(() =>
    defaultAxle(vehicle, initialAxle)
  )
  const [dragOffsetPx, setDragOffsetPx] = useState(0)
  const [isDragging, setIsDragging] = useState(false)
  const touchStart = useRef<{ x: number; y: number } | null>(null)
  const dragAxis = useRef<DragAxis>(null)

  const go = (next: number) => setView(Math.max(0, Math.min(2, next)) as ViewIndex)

  const resetDrag = () => {
    touchStart.current = null
    dragAxis.current = null
    setDragOffsetPx(0)
    setIsDragging(false)
  }

  const onTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0]
    touchStart.current = touch ? { x: touch.clientX, y: touch.clientY } : null
    dragAxis.current = null
    setDragOffsetPx(0)
    setIsDragging(false)
  }

  const onTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    const start = touchStart.current
    const touch = event.touches[0]
    if (!start || !touch) return
    const dx = touch.clientX - start.x
    const dy = touch.clientY - start.y

    if (dragAxis.current === null) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < DRAG_LOCK_PX) return
      dragAxis.current = Math.abs(dx) > Math.abs(dy) ? "horizontal" : "vertical"
      if (dragAxis.current === "horizontal") setIsDragging(true)
    }
    // Vertical gestures are left to the pane's native scrolling.
    if (dragAxis.current !== "horizontal") return

    const pastEdge = (view === 0 && dx > 0) || (view === 2 && dx < 0)
    setDragOffsetPx(pastEdge ? dx * EDGE_RESISTANCE : dx)
  }

  const onTouchEnd = () => {
    if (dragAxis.current === "horizontal" && Math.abs(dragOffsetPx) >= SWIPE_COMMIT_PX) {
      go(dragOffsetPx < 0 ? view + 1 : view - 1)
    }
    resetDrag()
  }

  const { state: contextState, reload: reloadContext } = useVehicleContext(vehicle.fleetId)
  const activityLog = useMemo(
    () =>
      contextState.status === "ready"
        ? buildVehicleActivityLog({ context: contextState.context, swaps: vehicle.swaps })
        : null,
    [contextState, vehicle.swaps]
  )

  const axle = vehicle.axles.find((entry) => entry.key === axleKey) ?? null
  const subtitle = [
    vehicle.assetType === "TRUCK" ? "Truck" : "Trailer",
    axleConfigLabel(vehicle.axleConfig),
    vehicle.vehicleType || null,
    `Checked ${formatShortDay(vehicle.latestDate)}`,
  ]
    .filter(Boolean)
    .join(" · ")

  return (
    <>
      <header className="flex flex-col gap-3 border-b bg-popover p-4 pr-12">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <DialogTitle className="font-mono text-xl font-bold">{vehicle.fleetId}</DialogTitle>
          <AxleStatusBadge status={worstStatus(vehicle)} />
        </div>
        <DialogDescription className="text-xs">{subtitle}</DialogDescription>
        <div role="tablist" aria-label="Vehicle views" className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
          {VIEWS.map((label, index) => (
            <button
              key={label}
              type="button"
              role="tab"
              aria-selected={view === index}
              onClick={() => go(index)}
              className={cn(
                "truncate rounded-md px-1.5 py-1.5 text-[11px] font-medium text-muted-foreground transition-colors sm:text-xs",
                view === index && "bg-background text-foreground shadow-sm"
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      <div
        className="min-h-0 flex-1 touch-pan-y overflow-hidden"
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={resetDrag}
      >
        <div
          className={cn(
            "flex h-full",
            isDragging ? "transition-none" : "transition-transform duration-300 ease-out"
          )}
          style={{ transform: `translateX(calc(-${view * 100}% + ${dragOffsetPx}px))` }}
        >
          <ViewPane label={VIEWS[0]} active={view === 0}>
            <div className="flex min-w-0 flex-col gap-3">
              <TyreAxleDiagram vehicle={vehicle} selectedAxle={axleKey} onSelectAxle={setAxleKey} />
              {axle ? <SelectedAxleSummary axle={axle} onShowHistory={() => go(1)} /> : null}
            </div>
          </ViewPane>

          <ViewPane label={VIEWS[1]} active={view === 1}>
            <div className="flex min-w-0 flex-col gap-3">
              <AxlePills vehicle={vehicle} axleKey={axleKey} onSelect={setAxleKey} />
              {axleKey ? (
                <TyreTrendStrip
                  vehicle={vehicle}
                  axleKey={axleKey}
                  activityLog={activityLog}
                  onOpenLog={() => go(2)}
                />
              ) : null}
              <p className="text-[11px] text-muted-foreground">
                Amber / red cells: edge wear (|IN − OUT|) of 2.0 / 3.0 mm or more. L/R Δ: amber 1.0–1.9, red 2.0+. ⇄ marks a logged swap (hover or tap for detail). 30d Δ: net average change, oldest → latest reading. Tap a coloured row (reset, workshop check, spares) for the full log.
              </p>
            </div>
          </ViewPane>

          <ViewPane label={VIEWS[2]} active={view === 2}>
            <div className="flex min-w-0 flex-col gap-3">
              <AxlePills vehicle={vehicle} axleKey={axleKey} onSelect={setAxleKey} />
              {axle ? (
                <ActionCard
                  key={axle.key}
                  vehicle={vehicle}
                  axle={axle}
                  queueRow={queueRows.find((row) => row.axleKey === axle.key) ?? null}
                  contextState={contextState}
                  onChanged={reloadContext}
                />
              ) : null}
              <ActivityLogCard
                axleKey={axleKey}
                axleLabel={axle?.label ?? null}
                activityLog={activityLog}
                contextState={contextState}
                onRetry={reloadContext}
              />
            </div>
          </ViewPane>
        </div>
      </div>

      <footer className="flex items-center justify-between border-t px-3 py-2 sm:hidden">
        <Button size="sm" variant="ghost" disabled={view === 0} onClick={() => go(view - 1)}>
          <ChevronLeftIcon />
          Prev
        </Button>
        <div className="flex gap-1.5" aria-hidden>
          {VIEWS.map((label, index) => (
            <span
              key={label}
              className={cn(
                "size-1.5 rounded-full",
                view === index ? "bg-foreground" : "bg-muted-foreground/40"
              )}
            />
          ))}
        </div>
        <Button size="sm" variant="ghost" disabled={view === 2} onClick={() => go(view + 1)}>
          Next
          <ChevronRightIcon />
        </Button>
      </footer>
    </>
  )
}

/**
 * One full-width carousel pane. Off-screen panes are inert so keyboard focus
 * and screen readers stay on the visible view.
 */
function ViewPane({
  label,
  active,
  children,
}: {
  label: string
  active: boolean
  children: ReactNode
}) {
  return (
    <section
      aria-label={label}
      aria-hidden={!active}
      inert={!active}
      className="h-full w-full shrink-0 overflow-y-auto p-3 sm:p-4"
    >
      {children}
    </section>
  )
}

function AxlePills({
  vehicle,
  axleKey,
  onSelect,
}: {
  vehicle: VehicleAnalysis
  axleKey: TyreAxleKey | null
  onSelect: (axle: TyreAxleKey) => void
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {vehicle.axles.map((axle) => (
        <button
          key={axle.key}
          type="button"
          onClick={() => onSelect(axle.key)}
          aria-pressed={axleKey === axle.key}
          className={cn(
            "flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors hover:bg-muted",
            axleKey === axle.key && "border-foreground bg-muted"
          )}
        >
          <span
            className={cn(
              "size-2 rounded-full",
              axle.status === "RED" ? "bg-red-500" : axle.status === "AMBER" ? "bg-amber-500" : "bg-emerald-500"
            )}
          />
          {axle.label}
        </button>
      ))}
    </div>
  )
}

// Non-ERP mechanical work and non-swap tyre-bay work, logged in one tap (the
// note stays editable to append wheel positions, e.g. "P3 ↔ P8" or "P10").
const WORKSHOP_CHIPS = [
  "Wheel Alignment",
  "Welding / Hanger Repair",
  "Bushes / Suspension",
  "Hub / Bearings",
  "Brake Drag",
  "Torqued / Tightened",
] as const
const TYRE_BAY_CHIPS = [
  "Tyre Flipped (IN ↔ OUT)",
  "Positional Rotation",
  "Re-Paired Twins",
  "New Tyres Fitted",
] as const

const routeName = (route: TyreRoute) => (route === "TYRE_BAY" ? "Tyre Bay" : "Workshop")

/** Appends a chip to the one-line note unless it is already there. */
function appendChip(note: string, chip: string): string {
  const trimmed = note.trim()
  if (trimmed === "") return chip
  if (trimmed.toLowerCase().includes(chip.toLowerCase())) return trimmed
  return `${trimmed}, ${chip}`
}

function activeInterventionFor(
  contextState: ContextState,
  axleKey: TyreAxleKey
): ContextIntervention | null {
  if (contextState.status !== "ready") return null
  return (
    contextState.context.interventions.find(
      (row) => row.axleKey === axleKey && row.status !== "RESOLVED"
    ) ?? null
  )
}

function sentLabel(dispatchedAt: string | null, today: string | null): string | null {
  if (!dispatchedAt) return null
  const day = toWorkshopDay(new Date(dispatchedAt))
  const sent = `Sent ${formatShortDay(day)}`
  if (!today) return sent
  const days = Math.max(0, daysBetweenIso(day, today))
  return `${sent} (${days === 0 ? "today" : `${days}d ago`})`
}

/**
 * Status-adaptive action card: dispatch buttons while the axle is open, a
 * status strip + one-tap Mark Done form once it is in the Workshop / Tyre Bay.
 */
function ActionCard({
  vehicle,
  axle,
  queueRow,
  contextState,
  onChanged,
}: {
  vehicle: VehicleAnalysis
  axle: AxleState
  queueRow: TyreQueueRow | null
  contextState: ContextState
  onChanged: () => void
}) {
  const router = useRouter()
  const [busy, setBusy] = useState<"dispatch" | "resolve" | "print" | "copy" | "undo" | null>(null)
  const [note, setNote] = useState("")
  const [showResolve, setShowResolve] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const finding = vehicle.findings.find((entry) => entry.axleKey === axle.key) ?? null
  const active = activeInterventionFor(contextState, axle.key)
  const status: TyreInterventionStatus | null = active?.status ?? queueRow?.interventionStatus ?? null
  const dispatched = status === "IN_WORKSHOP" || status === "IN_TYRE_BAY"
  const suggestedRoute: TyreRoute = finding?.routeTo ?? "WORKSHOP"
  const activeRoute: TyreRoute = status === "IN_TYRE_BAY" ? "TYRE_BAY" : status === "IN_WORKSHOP" ? "WORKSHOP" : suggestedRoute
  const alternateRoute: TyreRoute = suggestedRoute === "WORKSHOP" ? "TYRE_BAY" : "WORKSHOP"
  const sent = sentLabel(
    active?.dispatchedAt ?? null,
    contextState.status === "ready" ? contextState.today : null
  )

  const messageFor = (routeTo: TyreRoute) =>
    buildDispatchMessage(
      {
        fleetId: vehicle.fleetId,
        axleLabel: axle.label,
        severity: finding?.severity ?? "AMBER",
        issueSummary: finding?.summary ?? "Manual tyre check requested",
        latestDate: axle.latestDate ?? vehicle.latestDate ?? "",
      },
      routeTo
    )

  const dispatch = async (routeTo: TyreRoute) => {
    setBusy("dispatch")
    setError(null)
    try {
      const message = messageFor(routeTo)
      const copied = await copyToClipboard(message)
      const result = await dispatchTyreIntervention({ fleetId: vehicle.fleetId, axleKey: axle.key, routeTo })
      if (!result.success) {
        setError(result.error)
        return
      }
      toast.add({
        title: `${vehicle.fleetId} ${axle.label} dispatched to ${routeName(routeTo)}`,
        description: copied
          ? "WhatsApp message copied to clipboard — paste it into the group."
          : `Clipboard blocked. Message:\n${message}`,
        type: "success",
      })
      onChanged()
      router.refresh()
    } finally {
      setBusy(null)
    }
  }

  const copyMessage = async () => {
    setBusy("copy")
    try {
      const message = messageFor(activeRoute)
      const copied = await copyToClipboard(message)
      toast.add({
        title: copied ? "WhatsApp message copied" : "Clipboard blocked",
        description: copied ? "Paste it into the group." : message,
        type: copied ? "success" : "error",
      })
    } finally {
      setBusy(null)
    }
  }

  const resolve = async () => {
    setBusy("resolve")
    setError(null)
    try {
      const result = await resolveTyreIntervention({ fleetId: vehicle.fleetId, axleKey: axle.key, note })
      if (!result.success) {
        setError(result.error)
        return
      }
      toast.add({
        title: `${vehicle.fleetId} ${axle.label} marked done`,
        description: `Baseline reset to ${formatIsoDay(result.data.baselineResetDate)}. Only newer readings will be evaluated.`,
        type: "success",
      })
      setNote("")
      setShowResolve(false)
      onChanged()
      router.refresh()
    } finally {
      setBusy(null)
    }
  }

  const undoDispatch = async () => {
    setBusy("undo")
    setError(null)
    try {
      const result = await cancelTyreDispatch({ fleetId: vehicle.fleetId, axleKey: axle.key })
      if (!result.success) {
        setError(result.error)
        return
      }
      toast.add({ title: `${vehicle.fleetId} ${axle.label} returned to Open`, type: "success" })
      setNote("")
      onChanged()
      router.refresh()
    } finally {
      setBusy(null)
    }
  }

  const printSlip = async () => {
    setBusy("print")
    try {
      const { buildTyreCheckSlipPdf } = await import("@/lib/tyre-health/report-pdf")
      const result = buildTyreCheckSlipPdf(vehicle)
      saveAs(new Blob([result.buffer], { type: "application/pdf" }), result.fileName)
    } catch {
      setError("Could not build the check slip.")
    } finally {
      setBusy(null)
    }
  }

  const resolveForm = (
    <ResolveForm
      route={activeRoute}
      note={note}
      onNoteChange={setNote}
      busy={busy}
      latestDate={vehicle.latestDate}
      onSubmit={() => void resolve()}
    />
  )

  return (
    <section className="flex flex-col gap-2.5 rounded-xl border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Action · {axle.label}</h3>
        <AxleStatusBadge status={axle.status} />
      </div>

      {dispatched ? (
        <>
          <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/60 px-2.5 py-1.5">
            <p className="min-w-0 truncate text-xs">
              <span className="font-semibold">{interventionStatusLabelOf(status)}</span>
              {sent ? ` · ${sent}` : ""}
            </p>
            <div className="flex shrink-0 gap-1">
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Copy WhatsApp message"
                title="Copy WhatsApp message"
                disabled={busy !== null}
                onClick={() => void copyMessage()}
              >
                <ClipboardCopyIcon />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Print A4 check slip"
                title="Print A4 check slip"
                disabled={busy !== null}
                onClick={() => void printSlip()}
              >
                {busy === "print" ? <Loader2Icon className="animate-spin" /> : <PrinterIcon />}
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Undo dispatch"
                title="Undo dispatch and return to Open"
                disabled={busy !== null}
                onClick={() => void undoDispatch()}
              >
                {busy === "undo" ? <Loader2Icon className="animate-spin" /> : <Undo2Icon />}
              </Button>
            </div>
          </div>
          {resolveForm}
        </>
      ) : (
        <>
          <IssueReminder axle={axle} finding={finding} />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Button size="sm" disabled={busy !== null} onClick={() => void dispatch(suggestedRoute)}>
              {busy === "dispatch" ? <Loader2Icon className="animate-spin" /> : <WrenchIcon />}
              Dispatch to {routeName(suggestedRoute)}
            </Button>
            <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void dispatch(alternateRoute)}>
              <ClipboardCopyIcon />
              Dispatch to {routeName(alternateRoute)}
            </Button>
            <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void printSlip()}>
              {busy === "print" ? <Loader2Icon className="animate-spin" /> : <PrinterIcon />}
              Print A4 Check Slip
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">Dispatch copies a 2-line WhatsApp message.</p>
          <button
            type="button"
            aria-expanded={showResolve}
            onClick={() => setShowResolve((open) => !open)}
            className="self-start text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            {showResolve ? "Hide reset form" : "Already fixed? Log & Reset Baseline"}
          </button>
          {showResolve ? resolveForm : null}
        </>
      )}

      {axle.baselineResetDate ? (
        <p className="text-[11px] text-muted-foreground">Last baseline reset {formatIsoDay(axle.baselineResetDate)}</p>
      ) : null}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </section>
  )
}

function IssueReminder({ axle, finding }: { axle: AxleState; finding: AxleFinding | null }) {
  const issue = axle.issues[0]?.message ?? null
  return (
    <div className="flex flex-col gap-1 text-xs">
      <p className={cn("min-w-0", issue ? "text-foreground" : "text-muted-foreground")}>
        {issue ?? "No rule is tripped on this axle."}
        {axle.issues.length > 1 ? (
          <span className="text-muted-foreground"> (+{axle.issues.length - 1} more)</span>
        ) : null}
      </p>
      <p className="text-muted-foreground">
        Suggested route:{" "}
        <span
          className={cn(
            "font-medium text-foreground",
            finding?.swapMismatch && "text-blue-700 dark:text-blue-400"
          )}
        >
          {finding ? routeLabelOf(finding.routeTo, finding.swapMismatch) : "None — axle is balanced"}
        </span>
      </p>
    </div>
  )
}

function ResolveForm({
  route,
  note,
  onNoteChange,
  busy,
  latestDate,
  onSubmit,
}: {
  route: TyreRoute
  note: string
  onNoteChange: (note: string) => void
  busy: string | null
  latestDate: string | null
  onSubmit: () => void
}) {
  const chips = route === "TYRE_BAY" ? TYRE_BAY_CHIPS : WORKSHOP_CHIPS
  return (
    <form
      className="flex flex-col gap-2 rounded-lg border border-dashed p-2.5"
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <Label htmlFor="tyre-resolution-note" className="text-xs text-muted-foreground">
        What was done? · resets baseline to {formatIsoDay(latestDate)}
      </Label>
      <div className="flex flex-wrap gap-1.5">
        {chips.map((chip) => {
          const picked = note.toLowerCase().includes(chip.toLowerCase())
          return (
            <button
              key={chip}
              type="button"
              aria-pressed={picked}
              onClick={() => onNoteChange(appendChip(note, chip))}
              className={cn(
                "rounded-full border px-2.5 py-1 text-xs transition-colors hover:bg-muted",
                picked && "border-emerald-500/60 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
              )}
            >
              {chip}
            </button>
          )
        })}
      </div>
      <Input
        id="tyre-resolution-note"
        value={note}
        maxLength={300}
        placeholder="Tap a chip or type a one-line note"
        onChange={(event) => onNoteChange(event.target.value)}
        className="min-w-0"
      />
      <Button type="submit" size="sm" variant="secondary" disabled={busy !== null || note.trim().length < 3}>
        {busy === "resolve" ? <Loader2Icon className="animate-spin" /> : <CircleCheckIcon />}
        Mark Done & Reset Baseline
      </Button>
    </form>
  )
}

const KIND_PILL: Record<ActivityKind, string> = {
  BASELINE_RESET: "border-emerald-500/50 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300",
  SWAP: "border-blue-500/50 bg-blue-50 text-blue-800 dark:bg-blue-950/40 dark:text-blue-300",
  WORKSHOP_EVENT: "border-indigo-500/50 bg-indigo-50 text-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-300",
  SPARES: "border-slate-400/60 bg-slate-100 text-slate-700 dark:bg-slate-900/60 dark:text-slate-300",
}

const SCOPES: { value: ActivityScope; label: string }[] = [
  { value: "ALL", label: "All Vehicle" },
  { value: "AXLE", label: "Axle Only" },
]

function ActivityLogCard({
  axleKey,
  axleLabel,
  activityLog,
  contextState,
  onRetry,
}: {
  axleKey: TyreAxleKey | null
  axleLabel: string | null
  activityLog: readonly ActivityEntry[] | null
  contextState: ContextState
  onRetry: () => void
}) {
  const [scope, setScope] = useState<ActivityScope>("ALL")
  const entries = activityLog ? filterActivityLog(activityLog, scope, axleKey) : []

  return (
    <section className="flex flex-col gap-2 rounded-xl border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Activity Log</h3>
        <div role="radiogroup" aria-label="Log scope" className="flex rounded-md bg-muted p-0.5">
          {SCOPES.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={scope === option.value}
              onClick={() => setScope(option.value)}
              className={cn(
                "rounded px-2 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors",
                scope === option.value && "bg-background text-foreground shadow-sm"
              )}
            >
              {option.value === "AXLE" && axleLabel ? axleLabel : option.label}
            </button>
          ))}
        </div>
      </div>

      {contextState.status === "loading" ? (
        <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading activity log">
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex items-center gap-2">
              <span className="h-3.5 w-10 animate-pulse rounded bg-muted" />
              <span className="h-4 w-20 animate-pulse rounded-full bg-muted" />
              <span className="h-3.5 flex-1 animate-pulse rounded bg-muted" />
            </div>
          ))}
        </div>
      ) : contextState.status === "error" ? (
        <p className="text-xs text-destructive">
          {contextState.error}{" "}
          <button type="button" onClick={onRetry} className="underline underline-offset-4">
            Retry
          </button>
        </p>
      ) : entries.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {scope === "AXLE"
            ? "No baseline resets or swaps on this axle in the last 90 days."
            : "No resets, swaps, alignments or axle / suspension / brake-valve spares in the last 90 days."}
        </p>
      ) : (
        <ol className="flex flex-col divide-y">
          {entries.map((entry) => (
            <ActivityRow key={entry.key} entry={entry} />
          ))}
        </ol>
      )}
    </section>
  )
}

function ActivityRow({ entry }: { entry: ActivityEntry }) {
  const line = (
    <span className="flex min-w-0 items-center gap-2">
      <span className="w-11 shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
        {formatShortDay(entry.date)}
      </span>
      <span
        className={cn(
          "shrink-0 rounded-full border px-1.5 py-px text-[10px] font-medium",
          KIND_PILL[entry.kind]
        )}
      >
        {ACTIVITY_KIND_LABEL[entry.kind]}
      </span>
      <span className="min-w-0 truncate">{entry.summary}</span>
    </span>
  )
  if (entry.detail.length === 0) {
    return <li className="py-1.5 text-xs">{line}</li>
  }
  return (
    <li className="py-1.5 text-xs">
      <details>
        <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">{line}</summary>
        <ul className="mt-1 ml-[3.25rem] flex flex-col gap-0.5 text-[11px] text-muted-foreground">
          {entry.detail.map((detail, index) => (
            <li key={`${entry.key}-${index}`} className="break-words">
              {detail}
            </li>
          ))}
        </ul>
      </details>
    </li>
  )
}
