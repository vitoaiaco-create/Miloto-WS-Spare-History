"use client"

import { useRef, useState } from "react"
import {
  ExternalLinkIcon,
  FileTextIcon,
  ImageIcon,
  Loader2Icon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react"

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { toast } from "@/components/ui/toast"
import {
  formatCaseDateTime,
  type DisciplinaryCase,
} from "@/lib/disciplinary-cases"
import {
  HR_ATTACHMENT_DOC_LABELS,
  HR_ATTACHMENT_EXTENSIONS,
  HR_ATTACHMENT_MAX_BYTES,
  type HrAttachmentDocLabel,
} from "@/lib/hr-disciplinary"
import { cn } from "@/lib/utils"

type Attachment = DisciplinaryCase["attachments"][number]

// Images above this size are downscaled/re-encoded in the browser so phone
// photos stay under Vercel's 4.5 MB request-body limit.
const COMPRESS_THRESHOLD_BYTES = 1.5 * 1024 * 1024
const MAX_IMAGE_DIMENSION = 2000
const JPEG_QUALITY = 0.82

const DOC_LABEL_ITEMS = Object.fromEntries(
  HR_ATTACHMENT_DOC_LABELS.map((label) => [label, label])
)

function extensionOf(name: string) {
  const dot = name.lastIndexOf(".")
  return dot === -1 ? "" : name.slice(dot).toLowerCase()
}

function isImageName(name: string) {
  const ext = extensionOf(name)
  return ext === ".jpg" || ext === ".jpeg" || ext === ".png"
}

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

// Resizes (longest side <= 2000 px) and re-encodes a large image as JPEG on a
// canvas. Falls back to the original file if anything goes wrong or the
// result isn't actually smaller. PDFs and small images are never touched.
async function prepareFile(file: File): Promise<File> {
  if (!isImageName(file.name) || file.size <= COMPRESS_THRESHOLD_BYTES) {
    return file
  }

  try {
    // `from-image` applies the EXIF rotation phones record.
    const bitmap = await createImageBitmap(file, {
      imageOrientation: "from-image",
    })
    const scale = Math.min(
      1,
      MAX_IMAGE_DIMENSION / Math.max(bitmap.width, bitmap.height)
    )
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))

    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext("2d")
    if (!context) {
      bitmap.close()
      return file
    }
    // JPEG has no alpha channel: paint white so transparent PNGs don't go black.
    context.fillStyle = "#ffffff"
    context.fillRect(0, 0, width, height)
    context.drawImage(bitmap, 0, 0, width, height)
    bitmap.close()

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY)
    )
    if (!blob || blob.size >= file.size) return file

    const ext = extensionOf(file.name)
    const stem = file.name.slice(0, file.name.length - ext.length)
    return new File([blob], `${stem}.jpg`, {
      type: "image/jpeg",
      lastModified: file.lastModified,
    })
  } catch {
    return file
  }
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong."
}

async function readError(response: Response, fallback: string) {
  try {
    const body: unknown = await response.json()
    if (
      typeof body === "object" &&
      body !== null &&
      "error" in body &&
      typeof body.error === "string"
    ) {
      return body.error
    }
  } catch {
    // Non-JSON error body — use the fallback.
  }
  return fallback
}

// Mount this only while a case's documents are open; `onClose` unmounts it.
// `caseItem` should come from the workspace's live `cases` state so the list
// updates as soon as `onChanged` has refreshed it.
export function DisciplinaryAttachmentsModal({
  caseItem,
  onClose,
  onChanged,
}: {
  caseItem: DisciplinaryCase
  onClose: () => void
  // Called after files are uploaded or deleted; refreshes the cases list.
  onChanged: () => Promise<void> | void
}) {
  const [docLabel, setDocLabel] = useState<HrAttachmentDocLabel>(
    HR_ATTACHMENT_DOC_LABELS[0]
  )
  const [selected, setSelected] = useState<File[]>([])
  const [inputKey, setInputKey] = useState(0)
  const [uploading, setUploading] = useState(false)
  const [uploadErrors, setUploadErrors] = useState<string[]>([])
  const [deleteTarget, setDeleteTarget] = useState<Attachment | null>(null)
  // Stays set until the list has refreshed, so a deleted row can't be
  // deleted twice.
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const deleting = deletingId !== null
  const busyRef = useRef(false)

  const attachments = [...caseItem.attachments].sort(
    (a, b) => b.uploadedAt.getTime() - a.uploadedAt.getTime()
  )

  function handleFilesChosen(files: FileList | null) {
    setSelected(files ? Array.from(files) : [])
    setUploadErrors([])
  }

  function handleRemoveSelected(index: number) {
    const next = selected.filter((_, i) => i !== index)
    setSelected(next)
    // Clear the native input too, otherwise it keeps naming the removed file
    // and ignores picking that same file again.
    if (next.length === 0) setInputKey((key) => key + 1)
  }

  async function handleUpload() {
    if (busyRef.current || selected.length === 0) return
    busyRef.current = true
    setUploading(true)
    setUploadErrors([])

    let uploaded = 0
    const failures: string[] = []

    // One request per file: Vercel's 4.5 MB limit applies to the whole
    // request body, so batching several files could exceed it.
    for (const original of selected) {
      try {
        const ext = extensionOf(original.name)
        if (
          !(HR_ATTACHMENT_EXTENSIONS as readonly string[]).includes(ext)
        ) {
          throw new Error("Only PDF, JPG and PNG files are allowed.")
        }

        const file = await prepareFile(original)
        if (file.size > HR_ATTACHMENT_MAX_BYTES) {
          throw new Error(
            `Larger than 4.5 MB (${formatFileSize(file.size)}).`
          )
        }

        const body = new FormData()
        body.append("docLabel", docLabel)
        body.append("files", file)
        const response = await fetch(
          `/api/hr/cases/${caseItem.id}/attachments`,
          { method: "POST", body }
        )
        if (!response.ok) {
          throw new Error(await readError(response, "Upload failed."))
        }
        uploaded += 1
      } catch (error) {
        failures.push(`${original.name}: ${errorMessage(error)}`)
      }
    }

    if (uploaded > 0) {
      toast.add({
        title:
          uploaded === 1 ? "Document uploaded" : `${uploaded} documents uploaded`,
        description: `Filed as "${docLabel}".`,
        type: "success",
      })
      await onChanged()
    }
    if (failures.length > 0) {
      setUploadErrors(failures)
      toast.add({
        title:
          failures.length === 1
            ? "Upload failed"
            : `${failures.length} uploads failed`,
        description: "See the details in the Signed Documents window.",
        type: "error",
      })
    }

    // Reset the picker (a file input can't be re-filled programmatically);
    // failed files are named in the inline alert so they can be re-picked.
    setSelected([])
    setInputKey((key) => key + 1)
    setUploading(false)
    busyRef.current = false
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return
    setDeletingId(deleteTarget.id)
    try {
      const response = await fetch(`/api/hr/attachments/${deleteTarget.id}`, {
        method: "DELETE",
      })
      if (!response.ok) {
        throw new Error(await readError(response, "Delete failed."))
      }
      toast.add({
        title: "Document deleted",
        description: (
          <span className="wrap-anywhere">{deleteTarget.fileName}</span>
        ),
        type: "success",
      })
      setDeleteTarget(null)
      await onChanged()
    } catch (error) {
      toast.add({
        title: "Could not delete document",
        description: errorMessage(error),
        type: "error",
      })
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open && !uploading) onClose()
        }}
      >
        <DialogContent
          showCloseButton={!uploading}
          className="flex max-h-[85vh] w-[calc(100vw-2rem)] max-w-2xl flex-col overflow-hidden sm:max-w-2xl"
        >
          <DialogHeader className="min-w-0 shrink-0 pr-8">
            <DialogTitle>Signed Documents</DialogTitle>
            <DialogDescription>
              Upload signed paperwork or dispute statements (PDF, JPG or PNG,
              up to 4.5 MB each).
            </DialogDescription>
          </DialogHeader>

          {/* Scrolls as a whole only when the viewport is too short for the
              form plus a usable list; otherwise just the list scrolls. The
              negative margin keeps focus rings from being clipped. */}
          <div className="-mx-1 flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto px-1 pb-1">
            <dl className="grid min-w-0 shrink-0 grid-cols-1 gap-2 rounded-lg border bg-muted/40 p-3 text-xs sm:grid-cols-3">
              {(
                [
                  ["Case Ref", caseItem.caseRef],
                  ["Offender", caseItem.driverName],
                  ["Fleet ID", caseItem.fleetId],
                ] as const
              ).map(([label, value]) => (
                <div key={label} className="min-w-0">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="font-medium wrap-anywhere">{value || "—"}</dd>
                </div>
              ))}
            </dl>

            <div className="flex min-w-0 shrink-0 flex-col gap-3">
              <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Label htmlFor="attachment-doc-label">Document label</Label>
                  <Select
                    items={DOC_LABEL_ITEMS}
                    value={docLabel}
                    disabled={uploading}
                    onValueChange={(value) => {
                      if (
                        value &&
                        (
                          HR_ATTACHMENT_DOC_LABELS as readonly string[]
                        ).includes(value)
                      ) {
                        setDocLabel(value as HrAttachmentDocLabel)
                      }
                    }}
                  >
                    <SelectTrigger
                      id="attachment-doc-label"
                      className="w-full min-w-0"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {HR_ATTACHMENT_DOC_LABELS.map((label) => (
                        <SelectItem key={label} value={label}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Label htmlFor="attachment-files">Files</Label>
                  <Input
                    key={inputKey}
                    id="attachment-files"
                    type="file"
                    multiple
                    accept="application/pdf,image/jpeg,image/png"
                    className="w-full min-w-0"
                    disabled={uploading}
                    onChange={(event) => handleFilesChosen(event.target.files)}
                  />
                </div>
              </div>

              {selected.length > 0 && (
                <ul className="flex max-h-28 min-w-0 flex-col gap-1 overflow-y-auto text-xs text-muted-foreground">
                  {selected.map((file, index) => (
                    <li
                      key={`${file.name}-${index}`}
                      className="flex min-w-0 shrink-0 items-center gap-1.5"
                    >
                      {isImageName(file.name) ? (
                        <ImageIcon className="size-3 shrink-0" />
                      ) : (
                        <FileTextIcon className="size-3 shrink-0" />
                      )}
                      <span className="min-w-0 truncate" title={file.name}>
                        {file.name}
                      </span>
                      <span className="shrink-0">
                        ({formatFileSize(file.size)})
                      </span>
                      <button
                        type="button"
                        className="ml-auto shrink-0 rounded p-1 hover:bg-muted disabled:invisible"
                        disabled={uploading}
                        aria-label={`Remove ${file.name}`}
                        onClick={() => handleRemoveSelected(index)}
                      >
                        <XIcon className="size-3" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {uploadErrors.length > 0 && (
                <Alert variant="destructive" className="min-w-0">
                  <AlertTitle>Not uploaded</AlertTitle>
                  <AlertDescription className="min-w-0">
                    <ul className="flex max-h-28 min-w-0 flex-col gap-1 overflow-y-auto text-xs wrap-anywhere">
                      {uploadErrors.map((message, index) => (
                        <li key={index}>{message}</li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              )}

              <div className="flex min-w-0 justify-end">
                <Button
                  disabled={uploading || selected.length === 0}
                  onClick={() => void handleUpload()}
                >
                  {uploading ? (
                    <Loader2Icon className="animate-spin" />
                  ) : (
                    <UploadIcon />
                  )}
                  {uploading
                    ? "Uploading…"
                    : `Upload${selected.length > 1 ? ` ${selected.length} files` : ""}`}
                </Button>
              </div>
            </div>

            <div
              className={cn(
                "flex min-w-0 flex-col gap-2 border-t pt-3",
                // Long lists may shrink and scroll, but never below ~2 cards.
                attachments.length > 2 ? "min-h-48 flex-1" : "shrink-0"
              )}
            >
              <h3 className="shrink-0 text-xs font-medium text-muted-foreground">
                Uploaded documents ({attachments.length})
              </h3>
              {attachments.length === 0 ? (
                <p className="rounded-lg border border-dashed px-3 py-6 text-center text-xs text-muted-foreground">
                  No signed documents uploaded yet.
                </p>
              ) : (
                <ul className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-y-auto pr-1">
                  {attachments.map((attachment) => (
                    <li
                      key={attachment.id}
                      className="flex min-w-0 shrink-0 flex-col gap-2 rounded-lg border p-2.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                          <Badge variant="secondary">
                            {attachment.docLabel}
                          </Badge>
                          <span
                            className="max-w-full min-w-0 truncate text-sm font-medium"
                            title={attachment.fileName}
                          >
                            {attachment.fileName}
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {formatFileSize(attachment.fileSize)} · Uploaded{" "}
                          {formatCaseDateTime(attachment.uploadedAt)}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <a
                          href={`/api/hr/attachments/${attachment.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`View or download ${attachment.fileName}`}
                          className={cn(
                            buttonVariants({ variant: "outline", size: "xs" })
                          )}
                        >
                          <ExternalLinkIcon />
                          View / Download
                        </a>
                        <Button
                          variant="destructive"
                          size="xs"
                          disabled={uploading || deletingId !== null}
                          aria-label={`Delete ${attachment.fileName}`}
                          onClick={() => setDeleteTarget(attachment)}
                        >
                          {deletingId === attachment.id ? (
                            <Loader2Icon className="animate-spin" />
                          ) : (
                            <Trash2Icon />
                          )}
                          Delete
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {deleteTarget && (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open && !deleting) setDeleteTarget(null)
          }}
        >
          <AlertDialogContent className="max-h-[85vh] w-[calc(100vw-2rem)] overflow-y-auto">
            <AlertDialogHeader className="min-w-0">
              <AlertDialogTitle>Delete this document?</AlertDialogTitle>
              <AlertDialogDescription className="min-w-0 wrap-anywhere">
                {deleteTarget.fileName} will be permanently removed from{" "}
                {caseItem.caseRef}. This cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
              <Button
                variant="destructive"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
              >
                {deleting ? (
                  <Loader2Icon className="animate-spin" />
                ) : (
                  <Trash2Icon />
                )}
                Delete document
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  )
}
