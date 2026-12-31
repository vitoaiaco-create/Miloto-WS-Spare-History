"use client"

import {
  BanknoteIcon,
  DownloadIcon,
  ExternalLinkIcon,
  Loader2Icon,
  UploadIcon,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import type { DisciplinaryCaseActions } from "@/hooks/use-disciplinary-case-actions"
import {
  formatCaseDateTime,
  STATUS_SHORT_LABELS,
  type DisciplinaryCase,
  type HrDisciplinaryStatus,
} from "@/lib/disciplinary-cases"

const STATUS_BADGE_CLASS: Record<HrDisciplinaryStatus, string> = {
  AWAITING_SIGNATURE:
    "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  DISPUTED: "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300",
  CLOSED:
    "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
}

function SummarySection({
  title,
  text,
}: {
  title: string
  text: string | null | undefined
}) {
  return (
    <section className="flex min-w-0 shrink-0 flex-col gap-1">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      <p className="min-w-0 text-sm wrap-anywhere whitespace-pre-wrap">
        {text || "—"}
      </p>
    </section>
  )
}

function SignedDocumentsSection({
  caseItem,
  onOpenSignedDocs,
}: {
  caseItem: DisciplinaryCase
  onOpenSignedDocs?: (caseItem: DisciplinaryCase) => void
}) {
  const attachments = [...caseItem.attachments].sort(
    (a, b) => b.uploadedAt.getTime() - a.uploadedAt.getTime()
  )

  return (
    <section className="flex min-w-0 shrink-0 flex-col gap-2 border-t pt-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-medium text-muted-foreground">
          Signed Documents &amp; Dispute Letters ({attachments.length})
        </h3>
        {onOpenSignedDocs && (
          <Button
            variant="outline"
            size="xs"
            onClick={() => onOpenSignedDocs(caseItem)}
          >
            <UploadIcon />
            Upload / Manage Docs
          </Button>
        )}
      </div>
      {attachments.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No signed documents or dispute letters uploaded yet.
        </p>
      ) : (
        <ul className="flex min-w-0 flex-col gap-2">
          {attachments.map((attachment) => (
            <li
              key={attachment.id}
              className="flex min-w-0 flex-col gap-2 rounded-lg border p-2.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <Badge variant="secondary">{attachment.docLabel}</Badge>
                <span
                  className="min-w-0 truncate text-sm font-medium"
                  title={attachment.fileName}
                >
                  {attachment.fileName}
                </span>
              </div>
              <a
                href={`/api/hr/attachments/${attachment.id}`}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`View or download ${attachment.fileName}`}
                className={buttonVariants({
                  variant: "outline",
                  size: "xs",
                  className: "self-start sm:self-auto",
                })}
              >
                <ExternalLinkIcon />
                View / Download
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

// Read-only view of a case's stored charge. Mount this only while a summary is
// open; `onClose` unmounts it. `caseItem` should come from the workspace's
// live `cases` state.
export function DisciplinarySummaryModal({
  caseItem,
  actions,
  onClose,
  onOpenSignedDocs,
}: {
  caseItem: DisciplinaryCase
  actions: DisciplinaryCaseActions
  onClose: () => void
  // Switches to the Signed Documents modal, where files are uploaded/deleted.
  onOpenSignedDocs?: (caseItem: DisciplinaryCase) => void
}) {
  const payload = caseItem.documentPayload

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="flex max-h-[85vh] w-[calc(100vw-2rem)] max-w-2xl flex-col overflow-hidden sm:max-w-2xl">
        <DialogHeader className="min-w-0 shrink-0 pr-8">
          <DialogTitle>Charge Summary</DialogTitle>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <DialogDescription className="min-w-0 wrap-anywhere">
              {caseItem.caseRef}
            </DialogDescription>
            <Badge
              variant="secondary"
              className={STATUS_BADGE_CLASS[caseItem.status]}
            >
              {STATUS_SHORT_LABELS[caseItem.status]}
            </Badge>
          </div>
        </DialogHeader>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto pr-1">
          <dl className="grid min-w-0 shrink-0 grid-cols-1 gap-2 rounded-lg border bg-muted/40 p-3 text-xs sm:grid-cols-3">
            {(
              [
                ["Offender", caseItem.driverName],
                ["ID No", caseItem.employeeNo],
                ["Fleet ID", caseItem.fleetId],
                ["Incident Date", payload.date],
                ["Generated", formatCaseDateTime(caseItem.generatedAt)],
                [
                  "Closed",
                  caseItem.closedAt
                    ? formatCaseDateTime(caseItem.closedAt)
                    : "—",
                ],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="font-medium wrap-anywhere">{value || "—"}</dd>
              </div>
            ))}
          </dl>

          <div className="flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
            <span className="flex items-center gap-1.5 text-xs font-medium">
              <BanknoteIcon className="size-4 shrink-0" />
              Penalty Amount
            </span>
            <span className="min-w-0 text-lg font-semibold tabular-nums wrap-anywhere">
              {payload.penalty_amount || "—"}
            </span>
          </div>

          <SummarySection
            title="Incident Details"
            text={payload.incident_details}
          />
          <SummarySection
            title="Charges / Clauses"
            text={payload.formatted_charges}
          />
          <SummarySection
            title="Deduction Clause"
            text={payload.deduction_clause}
          />
          {caseItem.disputeNote && (
            <SummarySection title="Dispute Note" text={caseItem.disputeNote} />
          )}
          <SignedDocumentsSection
            caseItem={caseItem}
            onOpenSignedDocs={onOpenSignedDocs}
          />
        </div>

        <DialogFooter className="min-w-0 shrink-0">
          {(
            [
              ["charge", "Charge .docx"],
              ["penalty", "Penalty .docx"],
            ] as const
          ).map(([template, label]) => {
            const downloading = actions.isDownloading(caseItem.id, template)
            return (
              <Button
                key={template}
                variant="outline"
                disabled={downloading}
                onClick={() => void actions.downloadDocument(caseItem, template)}
              >
                {downloading ? (
                  <Loader2Icon className="animate-spin" />
                ) : (
                  <DownloadIcon />
                )}
                {label}
              </Button>
            )
          })}
          <Button onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
