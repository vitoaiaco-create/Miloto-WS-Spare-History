import { auth } from "@clerk/nextjs/server"
import { redirect } from "next/navigation"

import { TyreHealthWorkspace } from "@/components/tyre-health/tyre-health-workspace"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { hasTyreHealthAccess } from "@/lib/tyre-health/access"
import { getTyreHealthOverview } from "@/lib/tyre-health/db"
import type { TyreHealthOverview } from "@/lib/tyre-health/overview"

export default async function TyreTreadHealthPage() {
  const { userId, sessionClaims } = await auth()

  if (!userId) {
    redirect("/sign-in")
  }

  // Admins or the `tyre_tread_health` module (the actions enforce it too).
  if (!hasTyreHealthAccess(sessionClaims)) {
    redirect("/")
  }

  let overview: TyreHealthOverview | null = null
  let loadError: string | null = null

  try {
    overview = await getTyreHealthOverview()
  } catch (error) {
    console.error("[tyre-tread-health] failed to load overview:", error)
    loadError = error instanceof Error ? error.message : "Could not load tyre tread health."
  }

  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight text-black sm:text-4xl dark:text-zinc-50">
          Tyre Tread Health &amp; Balance
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
          Rule-based axle balance, twin pairing and wear checks from the monthly mm File and the
          tyre movement log.
        </p>
      </div>

      {overview ? (
        <TyreHealthWorkspace overview={overview} />
      ) : (
        <Alert variant="destructive">
          <AlertTitle>Could not load tyre tread health</AlertTitle>
          <AlertDescription>{loadError}</AlertDescription>
        </Alert>
      )}
    </>
  )
}
