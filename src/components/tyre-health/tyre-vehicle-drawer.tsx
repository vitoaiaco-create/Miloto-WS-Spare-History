"use client"

import { saveAs } from "file-saver"
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  ClipboardCopyIcon,
  Loader2Icon,
  PrinterIcon,
  WrenchIcon,
} from "lucide-react"
import { useRouter } from "next/navigation"
import { useRef, useState, type ReactNode, type TouchEvent } from "react"

import { dispatchTyreIntervention, resolveTyreIntervention } from "@/actions/tyre-health"
import {
  AxleStatusBadge,
  SelectedAxleSummary,
  TyreAxleDiagram,
  TyreTrendStrip,
} from "@/components/tyre-health/tyre-axle-diagram"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { toast } from "@/components/ui/toast"
import {
  interventionStatusLabelOf,
  routeLabelOf,
  type TyreAxleKey,
  type TyreRoute,
} from "@/lib/tyre-health/constants"
import {
  axleConfigLabel,
  buildDispatchMessage,
  formatIsoDay,
  formatShortDay,
} from "@/lib/tyre-health/messages"
import type { TyreQueueRow } from "@/lib/tyre-health/overview"
import type { AxleStatus, VehicleAnalysis } from "@/lib/tyre-health/rules"
import { cn } from "@/lib/utils"

const VIEWS = ["Axle Map", "30-Day History", "Handover & Swaps"] as const
type ViewIndex = 0 | 1 | 2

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
  onClose,
}: {
  vehicle: VehicleAnalysis | null
  queueRows: TyreQueueRow[]
  initialAxle: TyreAxleKey | null
  onClose: () => void
}) {
  return (
    <Dialog open={vehicle !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[90vh] w-[calc(100vw-1rem)] max-w-2xl flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        {vehicle ? (
          <VehicleCard
            key={`${vehicle.fleetId}|${initialAxle ?? ""}`}
            vehicle={vehicle}
            queueRows={queueRows.filter((row) => row.fleetId === vehicle.fleetId)}
            initialAxle={initialAxle}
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
}: {
  vehicle: VehicleAnalysis
  queueRows: TyreQueueRow[]
  initialAxle: TyreAxleKey | null
}) {
  const [view, setView] = useState<ViewIndex>(0)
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
              {axleKey ? <TyreTrendStrip vehicle={vehicle} axleKey={axleKey} /> : null}
              <p className="text-[11px] text-muted-foreground">
                Amber / red cells: edge wear (|IN − OUT|) of 2.0 / 3.0 mm or more. L/R Δ: amber 1.0–1.9, red 2.0+. ⇄ marks a logged swap (hover or tap for detail). 30d Δ: net average change, oldest → latest reading.
              </p>
            </div>
          </ViewPane>

          <ViewPane label={VIEWS[2]} active={view === 2}>
            <HandoverView
              vehicle={vehicle}
              queueRow={queueRows.find((row) => row.axleKey === axleKey) ?? null}
              axleKey={axleKey}
              onSelectAxle={setAxleKey}
            />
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

function HandoverView({
  vehicle,
  queueRow,
  axleKey,
  onSelectAxle,
}: {
  vehicle: VehicleAnalysis
  queueRow: TyreQueueRow | null
  axleKey: TyreAxleKey | null
  onSelectAxle: (axle: TyreAxleKey) => void
}) {
  const router = useRouter()
  const [busy, setBusy] = useState<"dispatch" | "resolve" | "print" | null>(null)
  const [note, setNote] = useState("")
  const [error, setError] = useState<string | null>(null)

  const axle = vehicle.axles.find((entry) => entry.key === axleKey) ?? null
  const finding = vehicle.findings.find((entry) => entry.axleKey === axleKey) ?? null
  const swaps = vehicle.swaps.filter((swap) => swap.axleKey === axleKey).slice(-6).reverse()

  const dispatch = async (routeTo: TyreRoute) => {
    if (!axle) return
    setBusy("dispatch")
    setError(null)
    try {
      const message = buildDispatchMessage(
        {
          fleetId: vehicle.fleetId,
          axleLabel: axle.label,
          severity: finding?.severity ?? "AMBER",
          issueSummary: finding?.summary ?? "Manual tyre check requested",
          latestDate: axle.latestDate ?? vehicle.latestDate ?? "",
        },
        routeTo
      )
      const copied = await copyToClipboard(message)
      const result = await dispatchTyreIntervention({
        fleetId: vehicle.fleetId,
        axleKey: axle.key,
        routeTo,
      })
      if (!result.success) {
        setError(result.error)
        return
      }
      toast.add({
        title: `${vehicle.fleetId} ${axle.label} dispatched to ${routeTo === "TYRE_BAY" ? "Tyre Bay" : "Workshop"}`,
        description: copied
          ? "WhatsApp message copied to clipboard — paste it into the group."
          : `Clipboard blocked. Message:\n${message}`,
        type: "success",
      })
      router.refresh()
    } finally {
      setBusy(null)
    }
  }

  const resolve = async () => {
    if (!axle) return
    setBusy("resolve")
    setError(null)
    try {
      const result = await resolveTyreIntervention({
        fleetId: vehicle.fleetId,
        axleKey: axle.key,
        note,
      })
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

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <AxlePills vehicle={vehicle} axleKey={axleKey} onSelect={onSelectAxle} />

      <section className="flex flex-col gap-2 rounded-xl border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Handover · {axle?.label ?? "—"}</h3>
          {queueRow?.interventionStatus ? (
            <Badge variant="secondary">{interventionStatusLabelOf(queueRow.interventionStatus)}</Badge>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground">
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
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Button size="sm" disabled={!axle || busy !== null} onClick={() => void dispatch("WORKSHOP")}>
            {busy === "dispatch" ? <Loader2Icon className="animate-spin" /> : <WrenchIcon />}
            Dispatch to Workshop
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!axle || busy !== null}
            onClick={() => void dispatch("TYRE_BAY")}
          >
            <ClipboardCopyIcon />
            Dispatch to Tyre Bay
          </Button>
          <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void printSlip()}>
            {busy === "print" ? <Loader2Icon className="animate-spin" /> : <PrinterIcon />}
            Print A4 Check Slip
          </Button>
        </div>
        <p className="text-[11px] text-muted-foreground">Dispatch copies a 2-line WhatsApp message.</p>
      </section>

      <section className="flex flex-col gap-2 rounded-xl border p-3">
        <h3 className="text-sm font-semibold">Mark Done (Reset Baseline)</h3>
        {axle?.baselineResetDate ? (
          <p className="text-xs text-muted-foreground">
            Baseline reset: {formatIsoDay(axle.baselineResetDate)}
          </p>
        ) : null}
        <form
          className="flex flex-col gap-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            void resolve()
          }}
        >
          <Label htmlFor="tyre-resolution-note" className="text-xs text-muted-foreground">
            One-line note · resets baseline to {formatIsoDay(vehicle.latestDate)}
          </Label>
          <div className="flex gap-2">
            <Input
              id="tyre-resolution-note"
              value={note}
              maxLength={300}
              placeholder="e.g. Re-paired P5/P6, alignment set"
              onChange={(event) => setNote(event.target.value)}
              className="min-w-0"
            />
            <Button
              type="submit"
              size="sm"
              variant="secondary"
              disabled={!axle || busy !== null || note.trim().length < 3}
            >
              {busy === "resolve" ? <Loader2Icon className="animate-spin" /> : <CircleCheckIcon />}
              Mark Done
            </Button>
          </div>
        </form>
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
      </section>

      <section className="flex flex-col gap-2 rounded-xl border p-3">
        <h3 className="text-sm font-semibold">Matched Swaps</h3>
        {swaps.length === 0 ? (
          <p className="text-xs text-muted-foreground">No logged swaps matched on this axle.</p>
        ) : (
          <ol className="flex flex-col gap-2">
            {swaps.map((swap) => (
              <li
                key={`${swap.position}-${swap.currDate}`}
                className="flex items-start gap-2 border-l-2 border-blue-500/60 pl-2 text-xs"
              >
                <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">
                  {swap.direction === "UP" ? "↑" : "↓"} P{swap.position}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="font-mono tabular-nums">
                    {swap.prevAvg.toFixed(1)} → {swap.currAvg.toFixed(1)} ({swap.delta > 0 ? "+" : ""}
                    {swap.delta.toFixed(1)} mm)
                  </span>
                  <span className="block text-muted-foreground">
                    {formatShortDay(swap.movementDate)} · {swap.visualId} ·{" "}
                    {swap.balancedAfter ? "Axle stayed balanced" : "Left axle imbalanced"}
                  </span>
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  )
}
