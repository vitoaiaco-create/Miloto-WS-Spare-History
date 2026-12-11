"use client"

import { CircleCheckIcon, FileSpreadsheetIcon, Loader2Icon, RefreshCwIcon } from "lucide-react"
import { useRouter } from "next/navigation"
import { useRef, useState, type DragEvent } from "react"

import {
  finalizeTyreUpload,
  importTyreMmChunk,
  importTyreMovementsChunk,
  type TyreUploadSummary,
} from "@/actions/tyre-health"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { toast } from "@/components/ui/toast"
import { TYRE_UPLOAD_CHUNK_SIZE, type TyreUploadFileType } from "@/lib/tyre-health/constants"
import { formatIsoDay } from "@/lib/tyre-health/messages"
import {
  MM_FILE_MAX_COLUMNS,
  MOVEMENTS_MAX_COLUMNS,
  isMmFileSheet,
  parseMmSheets,
  parseMovementSheets,
  readWorkbookGrids,
} from "@/lib/tyre-health/parsers"
import { cn } from "@/lib/utils"

type UploadOutcome = TyreUploadSummary & {
  fileType: TyreUploadFileType
  fileName: string
  warnings: string[]
}

function chunked<T>(items: readonly T[]): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += TYRE_UPLOAD_CHUNK_SIZE) {
    chunks.push(items.slice(i, i + TYRE_UPLOAD_CHUNK_SIZE))
  }
  return chunks.length === 0 ? [[]] : chunks
}

function minOf(values: readonly string[]): string | null {
  let min: string | null = null
  for (const value of values) if (min === null || value < min) min = value
  return min
}

async function uploadMmFile(file: File): Promise<UploadOutcome> {
  const grids = await readWorkbookGrids(await file.arrayBuffer(), MM_FILE_MAX_COLUMNS, isMmFileSheet)
  const parsed = parseMmSheets(grids)
  if (parsed.readings.length === 0 && parsed.anomalies.length === 0) {
    throw new Error(parsed.warnings[0] ?? "No mm readings were found in this file.")
  }
  const readingChunks = chunked(parsed.readings)
  const anomalyChunks = chunked(parsed.anomalies)
  const rounds = Math.max(readingChunks.length, anomalyChunks.length)
  for (let i = 0; i < rounds; i++) {
    const result = await importTyreMmChunk({
      fileName: file.name,
      readings: readingChunks[i] ?? [],
      anomalies: anomalyChunks[i] ?? [],
    })
    if (!result.success) throw new Error(result.error)
  }
  const final = await finalizeTyreUpload({
    fileType: "MM_FILE",
    fileName: file.name,
    rowsImported: parsed.readings.length,
    rowsSkipped: parsed.rowsSkipped,
    anomaliesCount: parsed.anomalies.length,
    maxRecordDate: parsed.maxRecordDate,
    minRecordDate: minOf(parsed.readings.map((reading) => reading.inspectionDate)),
  })
  if (!final.success) throw new Error(final.error)
  return { ...final.data, fileType: "MM_FILE", fileName: file.name, warnings: parsed.warnings }
}

async function uploadMovements(file: File): Promise<UploadOutcome> {
  // Read every sheet: raw TyreExplor exports keep a default name such as
  // `Sheet1`; `parseMovementSheets` picks the movement sheet by name or header.
  const grids = await readWorkbookGrids(await file.arrayBuffer(), MOVEMENTS_MAX_COLUMNS, () => true)
  const parsed = parseMovementSheets(grids)
  if (parsed.movements.length === 0) {
    throw new Error(parsed.warnings[0] ?? "No tyre movements were found in this file.")
  }
  let inserted = 0
  for (const group of chunked(parsed.movements)) {
    const result = await importTyreMovementsChunk({
      movements: group.map((movement) => ({
        ...movement,
        movementAt: movement.movementAt.toISOString(),
      })),
    })
    if (!result.success) throw new Error(result.error)
    inserted += result.data.inserted
  }
  const final = await finalizeTyreUpload({
    fileType: "MOVEMENTS",
    fileName: file.name,
    rowsImported: inserted,
    rowsSkipped: parsed.rowsSkipped + (parsed.movements.length - inserted),
    anomaliesCount: 0,
    maxRecordDate: parsed.maxRecordDate,
    minRecordDate: minOf(parsed.movements.map((movement) => movement.movementAt.toISOString().slice(0, 10))),
  })
  if (!final.success) throw new Error(final.error)
  return { ...final.data, fileType: "MOVEMENTS", fileName: file.name, warnings: parsed.warnings }
}

function Dropzone({
  label,
  hint,
  busy,
  disabled,
  onFile,
}: {
  label: string
  hint: string
  busy: boolean
  disabled: boolean
  onFile: (file: File) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)

  const onDrop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault()
    setDragging(false)
    const file = event.dataTransfer.files[0]
    if (file && !disabled) onFile(file)
  }

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => inputRef.current?.click()}
      onDragOver={(event) => {
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      className={cn(
        "flex items-center gap-3 rounded-xl border border-dashed px-4 py-3 text-left transition-colors hover:bg-muted/50 disabled:cursor-not-allowed disabled:opacity-60",
        dragging && "border-primary bg-muted/60"
      )}
    >
      {busy ? (
        <Loader2Icon className="size-5 shrink-0 animate-spin text-muted-foreground" />
      ) : (
        <FileSpreadsheetIcon className="size-5 shrink-0 text-muted-foreground" />
      )}
      <span className="flex min-w-0 flex-col">
        <span className="text-sm font-medium">{label}</span>
        <span className="truncate text-xs text-muted-foreground">{busy ? "Importing…" : hint}</span>
      </span>
      <input
        ref={inputRef}
        type="file"
        accept=".xlsx"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (file) onFile(file)
        }}
      />
    </button>
  )
}

export function TyreUploadPanel({
  syncedThrough,
}: {
  syncedThrough: { mmFile: string | null; movements: string | null }
}) {
  const router = useRouter()
  const [busy, setBusy] = useState<TyreUploadFileType | null>(null)
  const [outcome, setOutcome] = useState<UploadOutcome | null>(null)
  const [error, setError] = useState<string | null>(null)

  const run = async (fileType: TyreUploadFileType, file: File) => {
    if (!file.name.toLowerCase().endsWith(".xlsx")) {
      setError("Please upload the .xlsx workbook.")
      return
    }
    setBusy(fileType)
    setError(null)
    try {
      const result = fileType === "MM_FILE" ? await uploadMmFile(file) : await uploadMovements(file)
      setOutcome(result)
      toast.add({
        title: fileType === "MM_FILE" ? "mm File imported" : "Tyre movements imported",
        description: `${result.rowsImported} ${fileType === "MM_FILE" ? "readings" : "new movements"} imported, ${result.swapsMatched} swaps matched, ${result.anomaliesQuarantined} data anomalies quarantined.`,
        type: "success",
      })
      router.refresh()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Upload failed. Please try again.")
    } finally {
      setBusy(null)
    }
  }

  return (
    <section aria-label="Incremental upload" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1 rounded-xl border bg-card px-4 py-3 text-sm">
        <span className="flex items-center gap-2">
          <RefreshCwIcon className="size-3.5 text-muted-foreground" />
          <span>
            mm File synced through: <strong>{formatIsoDay(syncedThrough.mmFile)}</strong>
          </span>
        </span>
        <span className="flex items-center gap-2">
          <RefreshCwIcon className="size-3.5 text-muted-foreground" />
          <span>
            Movements synced through: <strong>{formatIsoDay(syncedThrough.movements)}</strong>
            {syncedThrough.movements
              ? " — export & upload only pending dates from this date onward."
              : " — upload the full movements history once to start."}
          </span>
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Dropzone
          label="mm File (.xlsx)"
          hint={"Truck Entries + Trailer Entries — drop or click"}
          busy={busy === "MM_FILE"}
          disabled={busy !== null}
          onFile={(file) => void run("MM_FILE", file)}
        />
        <Dropzone
          label="Tyre Movements (.xlsx)"
          hint={"Daily tyre movement updates — drop or click"}
          busy={busy === "MOVEMENTS"}
          disabled={busy !== null}
          onFile={(file) => void run("MOVEMENTS", file)}
        />
      </div>

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Upload failed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {outcome ? (
        <Alert>
          <CircleCheckIcon />
          <AlertTitle>
            {outcome.fileName}: {outcome.rowsImported}{" "}
            {outcome.fileType === "MM_FILE" ? "readings" : "new movements"} imported,{" "}
            {outcome.swapsMatched} swaps matched, {outcome.anomaliesQuarantined} data anomalies quarantined
          </AlertTitle>
          <AlertDescription>
            Queue now: {outcome.pullNow} Pull Now{" · "}{outcome.monitor} Monitor.
            {outcome.warnings.length > 0 ? ` ${outcome.warnings.join(" ")}` : ""}
          </AlertDescription>
        </Alert>
      ) : null}
    </section>
  )
}
