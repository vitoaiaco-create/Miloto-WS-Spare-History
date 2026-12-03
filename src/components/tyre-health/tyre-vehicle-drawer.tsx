"use client"

import { saveAs } from "file-saver"
import {
  CheckCircle2Icon,
  ClipboardCopyIcon,
  Loader2Icon,
  PrinterIcon,
  WrenchIcon,
} from "lucide-react"
import { useRouter } from "next/navigation"
import { useState } from "react"

import { dispatchTyreIntervention, resolveTyreIntervention } from "@/actions/tyre-health"
import { TyreAxleDiagram, TyreTrendStrip, AXLE_TONE } from "@/components/tyre-health/tyre-axle-diagram"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { toast } from "@/components/ui/toast"
import {
  interventionStatusLabelOf,
  routeLabelOf,
  type TyreAxleKey,
  type TyreRoute,
} from "@/lib/tyre-health/constants"
import { buildDispatchMessage, formatIsoDay } from "@/lib/tyre-health/messages"
import type { TyreQueueRow } from "@/lib/tyre-health/overview"
import type { VehicleAnalysis } from "@/lib/tyre-health/rules"
import { cn } from "@/lib/utils"

function defaultAxle(vehicle: VehicleAnalysis, preferred: TyreAxleKey | null): TyreAxleKey | null {
  if (preferred && vehicle.axles.some((axle) => axle.key === preferred)) return preferred
  const flagged =
    vehicle.axles.find((axle) => axle.status === "RED") ??
    vehicle.axles.find((axle) => axle.status === "AMBER")
  return flagged?.key ?? vehicle.axles[0]?.key ?? null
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
      <DialogContent className="flex max-h-[92vh] flex-col gap-0 overflow-y-auto p-0 sm:max-w-4xl">
        {vehicle ? (
          <DrawerBody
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

function DrawerBody({
  vehicle,
  queueRows,
  initialAxle,
}: {
  vehicle: VehicleAnalysis
  queueRows: TyreQueueRow[]
  initialAxle: TyreAxleKey | null
}) {
  const router = useRouter()
  const [axleKey, setAxleKey] = useState<TyreAxleKey | null>(() =>
    defaultAxle(vehicle, initialAxle)
  )
  const [busy, setBusy] = useState<"dispatch" | "resolve" | "print" | null>(null)
  const [note, setNote] = useState("")
  const [error, setError] = useState<string | null>(null)

  const axle = vehicle.axles.find((entry) => entry.key === axleKey) ?? null
  const finding = vehicle.findings.find((entry) => entry.axleKey === axleKey) ?? null
  const queueRow = queueRows.find((row) => row.axleKey === axleKey) ?? null
  const axleSwaps = vehicle.swaps.filter((swap) => swap.axleKey === axleKey).slice(-5).reverse()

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
    <>
      <DialogHeader className="gap-2 border-b p-4 pr-12">
        <DialogTitle className="font-mono text-xl font-semibold">{vehicle.fleetId}</DialogTitle>
        <DialogDescription className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          <span>{vehicle.assetType === "TRUCK" ? "Truck" : "Trailer"}</span>
          <span>{vehicle.axleConfig.replace("_", " ")}</span>
          {vehicle.vehicleType ? <span>{vehicle.vehicleType}</span> : null}
          <span>Latest mm check: {formatIsoDay(vehicle.latestDate)}</span>
        </DialogDescription>
      </DialogHeader>

      <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-3">
          <TyreAxleDiagram vehicle={vehicle} selectedAxle={axleKey} onSelectAxle={setAxleKey} />
          {axleKey ? (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold text-muted-foreground">
                Last 5 readings — {axle?.label}
              </span>
              <TyreTrendStrip vehicle={vehicle} axleKey={axleKey} />
            </div>
          ) : null}
        </div>

        <div className="flex flex-col gap-4">
          {axle ? (
            <section className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className={cn("text-base font-semibold", AXLE_TONE[axle.status])}>
                  {axle.label}
                </h3>
                <Badge
                  variant="outline"
                  className={cn(
                    axle.status === "RED" && "border-red-500/60 text-red-700 dark:text-red-400",
                    axle.status === "AMBER" && "border-amber-500/60 text-amber-700 dark:text-amber-400",
                    axle.status === "GREEN" && "border-emerald-500/60 text-emerald-700 dark:text-emerald-400"
                  )}
                >
                  {axle.status === "RED" ? "Pull Now" : axle.status === "AMBER" ? "Monitor" : "Balanced"}
                </Badge>
                {finding?.swapMismatch ? (
                  <Badge variant="outline" className="border-blue-500/60 text-blue-700 dark:text-blue-400">
                    SWAP MISMATCH — TYRE BAY
                  </Badge>
                ) : null}
                {queueRow?.interventionStatus ? (
                  <Badge variant="secondary">
                    {interventionStatusLabelOf(queueRow.interventionStatus)}
                  </Badge>
                ) : null}
              </div>
              {axle.baselineResetDate ? (
                <p className="text-xs text-muted-foreground">
                  Baseline reset {formatIsoDay(axle.baselineResetDate)} — only later readings count.
                </p>
              ) : null}
              {axle.issues.length === 0 ? (
                <p className="text-sm text-muted-foreground">No rule is tripped on this axle.</p>
              ) : (
                <ul className="flex flex-col gap-1.5 text-sm">
                  {axle.issues.map((issue, index) => (
                    <li key={`${issue.code}-${index}`} className="flex gap-2">
                      <span
                        className={cn(
                          "mt-1.5 size-2 shrink-0 rounded-full",
                          issue.severity === "RED" ? "bg-red-500" : "bg-amber-500"
                        )}
                      />
                      <span>{issue.message}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}

          {axleSwaps.length > 0 ? (
            <section className="flex flex-col gap-1.5">
              <h4 className="text-xs font-semibold text-muted-foreground">Matched swaps on this axle</h4>
              <ul className="flex flex-col gap-1 text-xs">
                {axleSwaps.map((swap) => (
                  <li key={`${swap.position}-${swap.currDate}`} className="text-blue-700 dark:text-blue-400">
                    P{swap.position} {swap.direction === "UP" ? "↑" : "↓"} {swap.prevAvg.toFixed(1)}
                    {" → "}
                    {swap.currAvg.toFixed(1)} mm ({swap.movementType} {formatIsoDay(swap.movementDate)}, {swap.visualId})
                    {swap.balancedAfter ? "" : " — left the axle imbalanced"}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section className="flex flex-col gap-2 rounded-xl border p-3">
            <h4 className="text-sm font-semibold">Handover</h4>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={!axle || busy !== null}
                onClick={() => void dispatch("WORKSHOP")}
              >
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
            {finding ? (
              <p className="text-xs text-muted-foreground">
                Suggested route: {routeLabelOf(finding.routeTo)}. Dispatch copies a 2-line WhatsApp message.
              </p>
            ) : null}

            <form
              className="mt-1 flex flex-col gap-1.5"
              onSubmit={(event) => {
                event.preventDefault()
                void resolve()
              }}
            >
              <Label htmlFor="tyre-resolution-note" className="text-xs">
                Mark Done (resets baseline to {formatIsoDay(vehicle.latestDate)})
              </Label>
              <div className="flex gap-2">
                <Input
                  id="tyre-resolution-note"
                  value={note}
                  maxLength={300}
                  placeholder="e.g. Re-paired P5/P6, alignment set"
                  onChange={(event) => setNote(event.target.value)}
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="secondary"
                  disabled={!axle || busy !== null || note.trim().length < 3}
                >
                  {busy === "resolve" ? <Loader2Icon className="animate-spin" /> : <CheckCircle2Icon />}
                  Mark Done
                </Button>
              </div>
            </form>
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
          </section>
        </div>
      </div>
    </>
  )
}
