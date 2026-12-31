"use client"

import { useCallback, useState } from "react"

import { getDisciplinaryCases } from "@/actions/hr-cases"
import { DisciplinaryAttachmentsModal } from "@/components/disciplinary-attachments-modal"
import { DisciplinaryChargeGenerator } from "@/components/disciplinary-charge-generator"
import { DisciplinaryHistoryTable } from "@/components/disciplinary-history-table"
import { DisciplinaryKanban } from "@/components/disciplinary-kanban"
import { DisciplinaryPdfExportButton } from "@/components/disciplinary-pdf-export-button"
import { DisciplinarySummaryModal } from "@/components/disciplinary-summary-modal"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { toast } from "@/components/ui/toast"
import { useDisciplinaryCaseActions } from "@/hooks/use-disciplinary-case-actions"
import {
  countActiveCases,
  type DisciplinaryCase,
} from "@/lib/disciplinary-cases"

type TabValue = "generate" | "kanban" | "history"

export function DisciplinaryWorkspace({
  initialCases,
  initialError,
}: {
  initialCases: DisciplinaryCase[]
  initialError?: string
}) {
  const [tab, setTab] = useState<TabValue>("generate")
  const [cases, setCases] = useState(initialCases)
  const [docsCaseId, setDocsCaseId] = useState<number | null>(null)
  const [summaryCaseId, setSummaryCaseId] = useState<number | null>(null)
  const actions = useDisciplinaryCaseActions(setCases)

  const refreshCases = useCallback(async () => {
    try {
      const result = await getDisciplinaryCases()
      if (result.success) {
        setCases(result.data)
      } else {
        toast.add({
          title: "Could not refresh cases",
          description: result.error,
          type: "error",
        })
      }
    } catch (error) {
      toast.add({
        title: "Could not refresh cases",
        description:
          error instanceof Error ? error.message : "Something went wrong.",
        type: "error",
      })
    }
  }, [])

  // Keyed by id (not the case object) so the modals always show the latest
  // data after `refreshCases` replaces the list. They close themselves if the
  // case disappears.
  const docsCase =
    docsCaseId === null ? null : (cases.find((c) => c.id === docsCaseId) ?? null)

  const summaryCase =
    summaryCaseId === null
      ? null
      : (cases.find((c) => c.id === summaryCaseId) ?? null)

  // Also reached from the summary modal, which it replaces.
  function openSignedDocs(caseItem: DisciplinaryCase) {
    setSummaryCaseId(null)
    setDocsCaseId(caseItem.id)
  }

  function openSummary(caseItem: DisciplinaryCase) {
    setSummaryCaseId(caseItem.id)
  }

  function handleTabChange(value: unknown) {
    if (value !== "generate" && value !== "kanban" && value !== "history") {
      return
    }
    setTab(value)
    // Always show fresh data when opening the tracker or the log.
    if (value !== "generate") void refreshCases()
  }

  return (
    <div className="flex flex-col gap-6">
      {initialError && (
        <Alert variant="destructive">
          <AlertTitle>Could not load cases</AlertTitle>
          <AlertDescription className="wrap-anywhere">{initialError}</AlertDescription>
        </Alert>
      )}

      <Tabs value={tab} onValueChange={handleTabChange} className="gap-4">
        {/* Stacks on phones, where the three labels don't fit side by side. */}
        <TabsList className="w-full max-w-xl justify-start group-data-horizontal/tabs:h-9 max-sm:grid max-sm:grid-cols-1 max-sm:group-data-horizontal/tabs:h-auto">
          <TabsTrigger className="px-3 max-sm:h-8" value="generate">
            Generate Charge
          </TabsTrigger>
          <TabsTrigger className="px-3 max-sm:h-8" value="kanban">
            Kanban Tracker
            <Badge variant="secondary" title="Active cases">
              {countActiveCases(cases)}
            </Badge>
          </TabsTrigger>
          <TabsTrigger className="px-3 max-sm:h-8" value="history">
            Historical Log
            <Badge variant="secondary" title="Total cases">
              {cases.length}
            </Badge>
          </TabsTrigger>
        </TabsList>

        {/* Kept mounted so an in-progress charge isn't lost when switching tabs. */}
        <TabsContent className="min-w-0" value="generate" keepMounted>
          <DisciplinaryChargeGenerator
            onCaseLogged={() => void refreshCases()}
          />
        </TabsContent>

        <TabsContent className="min-w-0" value="kanban">
          <DisciplinaryKanban
            cases={cases}
            actions={actions}
            headerSlot={<DisciplinaryPdfExportButton cases={cases} />}
            onOpenSignedDocs={openSignedDocs}
            onOpenSummary={openSummary}
          />
        </TabsContent>

        <TabsContent className="min-w-0" value="history">
          <DisciplinaryHistoryTable
            cases={cases}
            actions={actions}
            headerSlot={<DisciplinaryPdfExportButton cases={cases} />}
            onOpenSignedDocs={openSignedDocs}
            onOpenSummary={openSummary}
          />
        </TabsContent>
      </Tabs>

      {docsCase && (
        <DisciplinaryAttachmentsModal
          caseItem={docsCase}
          onClose={() => setDocsCaseId(null)}
          onChanged={refreshCases}
        />
      )}
      {summaryCase && (
        <DisciplinarySummaryModal
          caseItem={summaryCase}
          actions={actions}
          onClose={() => setSummaryCaseId(null)}
          onOpenSignedDocs={openSignedDocs}
        />
      )}
    </div>
  )
}
