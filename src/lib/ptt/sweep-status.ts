// Single source of truth for the truck-level diagnostic sweep / handover
// status shown by the Works Tracker, the Executive Directives, the Fault
// Report, both Excel workbooks and the UI badges. Pure and client-safe (no
// `@/db` import). The verdict is derived from the photos and fault counts we
// already store, never from the per-scan reconciliation verdict
// (`PARTIAL_BLOCKED` / `REJECTED_NO_PROGRESS`), so every surface agrees.

export const SWEEP_PRIMARIES = ["PENDING", "PARTIAL", "COMPLETE"] as const
export type SweepPrimary = (typeof SWEEP_PRIMARIES)[number]

export const SWEEP_OUTCOMES = [
  "Awaiting Baseline",
  "Awaiting After-Scan",
  "Unresolved (No Progress)",
  "Outstanding (Action Required)",
  "Closed (Accepted Residuals)",
  "Clean Closure",
] as const
export type SweepOutcome = (typeof SWEEP_OUTCOMES)[number]

export type SweepStatus = {
  primary: SweepPrimary
  outcome: SweepOutcome
  /** `<PRIMARY> - <Outcome>` (ASCII hyphen, PDF safe). */
  label: string
}

export type SweepStatusInput = {
  /** A baseline (BEFORE) photo exists. */
  hasBaseline: boolean
  /** An after-work verification (AFTER) photo exists. */
  hasAfterScan: boolean
  /** A manager formally closed the case with accepted residual faults. */
  acceptedResiduals: boolean
  /** Actionable faults the after-scan no longer shows. */
  clearedCount: number
  /** Actionable faults still open (residuals, regressions included). */
  outstandingCount: number
}

/** Colour family of an outcome; each surface maps it to its own palette. */
export type SweepTone = "gray" | "amber" | "red" | "orange" | "teal" | "green"

export const SWEEP_STATUS_TONE: Record<SweepOutcome, SweepTone> = {
  "Awaiting Baseline": "gray",
  "Awaiting After-Scan": "amber",
  "Unresolved (No Progress)": "red",
  "Outstanding (Action Required)": "orange",
  "Closed (Accepted Residuals)": "teal",
  "Clean Closure": "green",
}

export const SWEEP_PRIMARY_TONE: Record<SweepPrimary, SweepTone> = {
  PENDING: "gray",
  PARTIAL: "amber",
  COMPLETE: "green",
}

/** The primary status every outcome belongs to. */
export const SWEEP_OUTCOME_PRIMARY: Record<SweepOutcome, SweepPrimary> = {
  "Awaiting Baseline": "PENDING",
  "Awaiting After-Scan": "PARTIAL",
  "Unresolved (No Progress)": "COMPLETE",
  "Outstanding (Action Required)": "COMPLETE",
  "Closed (Accepted Residuals)": "COMPLETE",
  "Clean Closure": "COMPLETE",
}

/** `<PRIMARY> - <Outcome>`. */
export const sweepStatusLabel = (outcome: SweepOutcome): string =>
  `${SWEEP_OUTCOME_PRIMARY[outcome]} - ${outcome}`

export function sweepStatusOf(outcome: SweepOutcome): SweepStatus {
  return {
    primary: SWEEP_OUTCOME_PRIMARY[outcome],
    outcome,
    label: sweepStatusLabel(outcome),
  }
}

/**
 * Rules, in order:
 *  1. no baseline photo                         -> PENDING - Awaiting Baseline
 *  2. manager closure with accepted residuals   -> COMPLETE - Closed (Accepted Residuals)
 *     (also a baseline-only closure: the release finishes the sweep)
 *  3. no after-scan                             -> PARTIAL - Awaiting After-Scan
 *  4. nothing actionable left open              -> COMPLETE - Clean Closure
 *  5. nothing cleared                           -> COMPLETE - Unresolved (No Progress)
 *  6. some cleared, some still open             -> COMPLETE - Outstanding (Action Required)
 */
export function resolveSweepStatus(input: SweepStatusInput): SweepStatus {
  if (!input.hasBaseline) return sweepStatusOf("Awaiting Baseline")
  if (input.acceptedResiduals) return sweepStatusOf("Closed (Accepted Residuals)")
  if (!input.hasAfterScan) return sweepStatusOf("Awaiting After-Scan")
  if (input.outstandingCount === 0) return sweepStatusOf("Clean Closure")
  if (input.clearedCount === 0) return sweepStatusOf("Unresolved (No Progress)")
  return sweepStatusOf("Outstanding (Action Required)")
}

/** True when the outcome is COMPLETE but still has open actionable faults. */
export const isResidualOutcome = (outcome: SweepOutcome): boolean =>
  outcome === "Unresolved (No Progress)" ||
  outcome === "Outstanding (Action Required)"
