import { auth } from "@clerk/nextjs/server"
import { ArrowLeft } from "lucide-react"
import Link from "next/link"
import { redirect } from "next/navigation"

import { Button } from "@/components/ui/button"
import { isTyreOnlyUser } from "@/lib/tyre-health/access"

// Shared chrome for the role-gated Workshop Events pages. Each page still
// enforces its own role check — this layout only guarantees a session.
export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const { userId, sessionClaims } = await auth()

  if (!userId) {
    redirect("/sign-in")
  }

  // Tyre-only users are isolated to Tyre Tread Health: no way back to the hub.
  const showHubLink = !isTyreOnlyUser(sessionClaims)

  return (
    <main className="flex-1 bg-zinc-50 dark:bg-black">
      <section className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-6 py-16 sm:px-10 lg:px-16">
        {showHubLink ? (
          <Button
            variant="ghost"
            size="sm"
            className="self-start"
            nativeButton={false}
            render={<Link href="/" />}
          >
            <ArrowLeft data-icon="inline-start" />
            Central Hub
          </Button>
        ) : null}

        {children}
      </section>
    </main>
  )
}
