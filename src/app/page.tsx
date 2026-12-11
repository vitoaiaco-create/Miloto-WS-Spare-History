import { auth } from "@clerk/nextjs/server";
import {
  BarChart3,
  CircleGauge,
  ClipboardCheck,
  Droplets,
  Gavel,
  PackageSearch,
  ShieldCheck,
  Stethoscope,
  TrendingUp,
  UploadCloud,
} from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { hasTyreHealthAccess } from "@/lib/tyre-health/access";
import { canUseWorkshopEvents } from "@/lib/workshop-events";

export default async function Home() {
  const { userId, sessionClaims } = await auth();

  console.log("sessionClaims:", JSON.stringify(sessionClaims, null, 2));

  if (!userId) {
    redirect("/sign-in");
  }

  const allowedModules = sessionClaims?.metadata?.modules || [];
  const role = sessionClaims?.metadata?.role;
  const isOilsOnly = role === "oils_only";
  // Data Ingestion isn't a module grant like the others — it's gated by the
  // "admin" role (see src/actions/ingestion.ts and
  // src/app/data-ingestion/page.tsx), so it's kept out of `allowedModules`.
  const isAdmin = role === "admin";
  // Workshop Events is likewise role-gated (admin or workshop_technician).
  const canLogWorkshopEvents = canUseWorkshopEvents(role);
  // Tyre Tread Health: admins or the `tyre_tread_health` module grant.
  const canUseTyreHealth = hasTyreHealthAccess(sessionClaims);

  if (isOilsOnly) {
    redirect("/oils-and-servicing");
  }

  return (
    <main className="flex-1 bg-zinc-50 dark:bg-black">
      <section className="mx-auto flex w-full max-w-7xl flex-col items-start gap-4 px-6 py-16 sm:px-10 lg:px-16">
        <h1 className="text-3xl font-semibold tracking-tight text-black sm:text-4xl dark:text-zinc-50">
          Central Hub
        </h1>
        <p className="max-w-2xl text-base leading-7 text-zinc-600 dark:text-zinc-400">
          Jump into the modules assigned to your account.
        </p>
      </section>

      <section className="mx-auto w-full max-w-7xl px-6 pb-24 sm:px-10 lg:px-16">
        {allowedModules.length === 0 && !isAdmin && !canLogWorkshopEvents ? (
          <Alert>
            <AlertTitle>No modules assigned</AlertTitle>
            <AlertDescription>
              You haven&apos;t been assigned any modules yet. Please contact
              an administrator to get access.
            </AlertDescription>
          </Alert>
        ) : (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {!isOilsOnly && allowedModules.includes("spares_history") && (
              <Link href="/spares-history">
                <Card className="h-full transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-900">
                  <CardHeader>
                    <PackageSearch
                      className="mb-2 size-6 text-foreground"
                      strokeWidth={1.75}
                    />
                    <CardTitle className="text-lg">Spares History</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <CardDescription className="text-sm leading-relaxed">
                      Search and browse the full spare parts catalog and
                      service history for every asset in the fleet.
                    </CardDescription>
                  </CardContent>
                </Card>
              </Link>
            )}

            {!isOilsOnly &&
              (isAdmin || allowedModules.includes("workshop_analytics")) && (
              <Link href="/analytics">
                <Card className="h-full transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-900">
                  <CardHeader>
                    <BarChart3
                      className="mb-2 size-6 text-foreground"
                      strokeWidth={1.75}
                    />
                    <CardTitle className="text-lg">
                      Workshop Analytics
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <CardDescription className="text-sm leading-relaxed">
                      Explore trends, costs, and performance metrics across
                      the workshop.
                    </CardDescription>
                  </CardContent>
                </Card>
              </Link>
            )}

            {!isOilsOnly &&
              (isAdmin || allowedModules.includes("logistics_analytics")) && (
              <Link href="/logistics">
                <Card className="h-full transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-900">
                  <CardHeader>
                    <TrendingUp
                      className="mb-2 size-6 text-foreground"
                      strokeWidth={1.75}
                    />
                    <CardTitle className="text-lg">
                      Logistics Analytics
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <CardDescription className="text-sm leading-relaxed">
                      Track driver performance and the asset yield matrix
                      across the fleet.
                    </CardDescription>
                  </CardContent>
                </Card>
              </Link>
            )}

            {(isOilsOnly || allowedModules.includes("oils_servicing")) && (
              <Link href="/oils-and-servicing">
                <Card className="h-full transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-900">
                  <CardHeader>
                    <Droplets
                      className="mb-2 size-6 text-foreground"
                      strokeWidth={1.75}
                    />
                    <CardTitle className="text-lg">
                      Oils &amp; Servicing
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <CardDescription className="text-sm leading-relaxed">
                      Track oil changes, servicing schedules, and maintenance
                      intervals across the fleet.
                    </CardDescription>
                  </CardContent>
                </Card>
              </Link>
            )}

            {!isOilsOnly && canLogWorkshopEvents && (
              <Link href="/workshop/events">
                <Card className="h-full transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-900">
                  <CardHeader>
                    <ClipboardCheck
                      className="mb-2 size-6 text-foreground"
                      strokeWidth={1.75}
                    />
                    <CardTitle className="text-lg">Workshop Events</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <CardDescription className="text-sm leading-relaxed">
                      Log wheel alignments and air system checks against
                      trucks and trailers.
                    </CardDescription>
                  </CardContent>
                </Card>
              </Link>
            )}

            {!isOilsOnly && isAdmin && (
              <Link href="/analytics/event-compliance">
                <Card className="h-full transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-900">
                  <CardHeader>
                    <ShieldCheck
                      className="mb-2 size-6 text-foreground"
                      strokeWidth={1.75}
                    />
                    <CardTitle className="text-lg">Event Compliance</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <CardDescription className="text-sm leading-relaxed">
                      Cross-check which units are missing alignments or air
                      system checks. Admins only.
                    </CardDescription>
                  </CardContent>
                </Card>
              </Link>
            )}

            {!isOilsOnly && isAdmin && (
              <Link href="/hr/disciplinary">
                <Card className="h-full transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-900">
                  <CardHeader>
                    <Gavel
                      className="mb-2 size-6 text-foreground"
                      strokeWidth={1.75}
                    />
                    <CardTitle className="text-lg">
                      Automated HR Charges
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <CardDescription className="text-sm leading-relaxed">
                      Analyze a charge summary against the Disciplinary Code
                      and generate Notices of Charge and Penalty. Admins only.
                    </CardDescription>
                  </CardContent>
                </Card>
              </Link>
            )}

            {!isOilsOnly && isAdmin && (
              <Link href="/diagnostics">
                <Card className="h-full transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-900">
                  <CardHeader>
                    <Stethoscope
                      className="mb-2 size-6 text-foreground"
                      strokeWidth={1.75}
                    />
                    <CardTitle className="text-lg">
                      Fleet Diagnostics (PTT Intel)
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <CardDescription className="text-sm leading-relaxed">
                      Volvo PTT fault triage, Computer-First SOP directives
                      &amp; fleet scan coverage. Admins only.
                    </CardDescription>
                  </CardContent>
                </Card>
              </Link>
            )}

            {!isOilsOnly && canUseTyreHealth && (
              <Link href="/tyre-tread-health">
                <Card className="h-full transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-900">
                  <CardHeader>
                    <CircleGauge
                      className="mb-2 size-6 text-foreground"
                      strokeWidth={1.75}
                    />
                    <CardTitle className="text-lg">
                      Tyre Tread Health &amp; Balance
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <CardDescription className="text-sm leading-relaxed">
                      Axle balance, twin pairing &amp; wear triage from the mm
                      File and tyre movements.
                    </CardDescription>
                  </CardContent>
                </Card>
              </Link>
            )}

            {!isOilsOnly && isAdmin && (
              <Link href="/data-ingestion">
                <Card className="h-full transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-900">
                  <CardHeader>
                    <UploadCloud
                      className="mb-2 size-6 text-foreground"
                      strokeWidth={1.75}
                    />
                    <CardTitle className="text-lg">Data Ingestion</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <CardDescription className="text-sm leading-relaxed">
                      Import fleet asset lists, job card reports, and mileage
                      logs into the database. Admins only.
                    </CardDescription>
                  </CardContent>
                </Card>
              </Link>
            )}
          </div>
        )}
      </section>
    </main>
  );
}
