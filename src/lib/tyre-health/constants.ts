// Client-safe constants and types for the Tyre Tread Health & Balance module.
// Imported by the Drizzle schema (relative path, no `@/` alias), the rules
// engine, the parsers and the Client Components, so it must stay free of
// server-only imports.

export const TYRE_ASSET_TYPES = ["TRUCK", "TRAILER"] as const
export type TyreAssetType = (typeof TYRE_ASSET_TYPES)[number]

export const TYRE_AXLE_CONFIGS = ["TRUCK_10", "TRAILER_12", "TRAILER_6"] as const
export type TyreAxleConfig = (typeof TYRE_AXLE_CONFIGS)[number]

export const TYRE_AXLE_KEYS = [
  "STEER",
  "DRIVE_1",
  "DRIVE_2",
  "AXLE_1",
  "AXLE_2",
  "AXLE_3",
] as const
export type TyreAxleKey = (typeof TYRE_AXLE_KEYS)[number]

export const TYRE_ROUTES = ["WORKSHOP", "TYRE_BAY"] as const
export type TyreRoute = (typeof TYRE_ROUTES)[number]

export const TYRE_SEVERITIES = ["RED", "AMBER"] as const
export type TyreSeverity = (typeof TYRE_SEVERITIES)[number]

export const TYRE_INTERVENTION_STATUSES = [
  "OPEN",
  "IN_WORKSHOP",
  "IN_TYRE_BAY",
  "RESOLVED",
] as const
export type TyreInterventionStatus = (typeof TYRE_INTERVENTION_STATUSES)[number]

export const TYRE_ACTIVE_INTERVENTION_STATUSES: readonly TyreInterventionStatus[] =
  ["OPEN", "IN_WORKSHOP", "IN_TYRE_BAY"]

export const TYRE_ANOMALY_TYPES = [
  "INVALID_DATE",
  "IMPOSSIBLE_MM",
  "BOUNCE_TYPO",
] as const
export type TyreAnomalyType = (typeof TYRE_ANOMALY_TYPES)[number]

export const TYRE_UPLOAD_FILE_TYPES = ["MM_FILE", "MOVEMENTS"] as const
export type TyreUploadFileType = (typeof TYRE_UPLOAD_FILE_TYPES)[number]

/** Client sends parsed rows in chunks well under the Server Action body limit. */
export const TYRE_UPLOAD_CHUNK_SIZE = 2000

/** Sanity gate: any IN/OUT reading outside this range is quarantined. */
export const MM_MIN = 0
export const MM_MAX = 25

export type AxleDefinition = {
  key: TyreAxleKey
  label: string
  left: readonly number[]
  right: readonly number[]
  /** Dual twin pairs on this axle (empty for single-tyre axles). */
  pairs: readonly (readonly [number, number])[]
  isSteer: boolean
}

export const AXLE_LAYOUTS: Record<TyreAxleConfig, readonly AxleDefinition[]> = {
  TRUCK_10: [
    { key: "STEER", label: "Steer", left: [1], right: [2], pairs: [], isSteer: true },
    {
      key: "DRIVE_1",
      label: "Drive 1",
      left: [3, 4],
      right: [5, 6],
      pairs: [
        [3, 4],
        [5, 6],
      ],
      isSteer: false,
    },
    {
      key: "DRIVE_2",
      label: "Drive 2",
      left: [7, 8],
      right: [9, 10],
      pairs: [
        [7, 8],
        [9, 10],
      ],
      isSteer: false,
    },
  ],
  TRAILER_12: [
    {
      key: "AXLE_1",
      label: "Axle 1",
      left: [11, 12],
      right: [13, 14],
      pairs: [
        [11, 12],
        [13, 14],
      ],
      isSteer: false,
    },
    {
      key: "AXLE_2",
      label: "Axle 2",
      left: [15, 16],
      right: [17, 18],
      pairs: [
        [15, 16],
        [17, 18],
      ],
      isSteer: false,
    },
    {
      key: "AXLE_3",
      label: "Axle 3",
      left: [19, 20],
      right: [21, 22],
      pairs: [
        [19, 20],
        [21, 22],
      ],
      isSteer: false,
    },
  ],
  TRAILER_6: [
    { key: "AXLE_1", label: "Axle 1", left: [11], right: [12], pairs: [], isSteer: false },
    { key: "AXLE_2", label: "Axle 2", left: [13], right: [14], pairs: [], isSteer: false },
    { key: "AXLE_3", label: "Axle 3", left: [15], right: [16], pairs: [], isSteer: false },
  ],
}

export function axlePositions(axle: AxleDefinition): number[] {
  return [...axle.left, ...axle.right]
}

export function axleLabelOf(key: TyreAxleKey): string {
  switch (key) {
    case "STEER":
      return "Steer"
    case "DRIVE_1":
      return "Drive 1"
    case "DRIVE_2":
      return "Drive 2"
    case "AXLE_1":
      return "Axle 1"
    case "AXLE_2":
      return "Axle 2"
    case "AXLE_3":
      return "Axle 3"
  }
}

/** `Workshop`, `Tyre Bay`, or `Tyre Bay · Swap Mismatch`. */
export function routeLabelOf(route: TyreRoute, swapMismatch = false): string {
  if (route === "WORKSHOP") return "Workshop"
  return swapMismatch ? "Tyre Bay · Swap Mismatch" : "Tyre Bay"
}

export function interventionStatusLabelOf(
  status: TyreInterventionStatus | null
): string {
  switch (status) {
    case "OPEN":
      return "Open"
    case "IN_WORKSHOP":
      return "In Workshop"
    case "IN_TYRE_BAY":
      return "In Tyre Bay"
    case "RESOLVED":
      return "Resolved"
    case null:
      return "Not dispatched"
  }
}

/** Trim, uppercase and drop inner whitespace: `" mt 42 "` -> `"MT42"`. */
export function normalizeTyreFleetId(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, "")
}

/**
 * `MTL..` fleets are trucks (positions 1..10); other `MT..` fleets are
 * trailers (movement positions 1..12, mm positions 11..22).
 */
export function assetTypeOfFleet(fleetId: string): TyreAssetType | null {
  const id = normalizeTyreFleetId(fleetId)
  if (id.startsWith("MTL")) return "TRUCK"
  if (id.startsWith("MT")) return "TRAILER"
  return null
}

/** Movement-file position -> mm-file position (trailers are offset by 10). */
export function mmPositionOfMovement(
  assetType: TyreAssetType,
  movementPosition: number
): number {
  return assetType === "TRAILER" ? movementPosition + 10 : movementPosition
}
