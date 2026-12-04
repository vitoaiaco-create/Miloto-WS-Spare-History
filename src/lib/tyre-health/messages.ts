import type { TyreAxleConfig, TyreRoute, TyreSeverity } from "./constants"

// Plain-text helpers shared by the UI, the WhatsApp hand-over and the PDFs.
// No emojis anywhere: the copy has to survive WhatsApp, jsPDF and printers.

const MONTH_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
]

/** `2026-11-17` -> `17 Nov 2026` (no timezone shifts: parsed as text). */
export function formatIsoDay(iso: string | null): string {
  if (!iso) return "—"
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (!match) return iso
  return `${match[3]} ${MONTH_SHORT[Number(match[2]) - 1]} ${match[1]}`
}

/** `2026-11-02` -> `02 Nov` (compact dates for cards and issue text). */
export function formatShortDay(iso: string | null): string {
  if (!iso) return "—"
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (!match) return iso
  return `${match[3]} ${MONTH_SHORT[Number(match[2]) - 1]}`
}

export function severityHeadline(severity: TyreSeverity): string {
  return severity === "RED" ? "PULL NOW" : "MONITOR"
}

export function severityLabel(severity: TyreSeverity): string {
  return severity === "RED" ? "Pull Now" : "Monitor"
}

export function axleConfigLabel(config: TyreAxleConfig): string {
  switch (config) {
    case "TRUCK_10":
      return "10-Wheel"
    case "TRAILER_12":
      return "12-Wheel"
    case "TRAILER_6":
      return "6-Wheel"
  }
}

export type DispatchMessageInput = {
  fleetId: string
  axleLabel: string
  severity: TyreSeverity
  issueSummary: string
  latestDate: string
}

/** The crisp 2-line, emoji-free WhatsApp hand-over copied on Dispatch. */
export function buildDispatchMessage(input: DispatchMessageInput, routeTo: TyreRoute): string {
  const destination = routeTo === "TYRE_BAY" ? "Tyre Bay" : "Workshop"
  const swapNote = routeTo === "TYRE_BAY" ? " (swap mismatch - re-pair tyres, do not strip axle)" : ""
  return [
    `${severityHeadline(input.severity)} — ${input.fleetId} ${input.axleLabel} -> ${destination}${swapNote}`,
    `${input.issueSummary} | mm check ${formatIsoDay(input.latestDate)}`,
  ].join("\n")
}
