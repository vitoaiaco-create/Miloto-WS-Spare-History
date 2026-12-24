import { auth } from "@clerk/nextjs/server"
import { redirect } from "next/navigation"

import { getSubEquipmentSummary } from "@/actions/analytics"
import {
  SubEquipmentInsights,
  type SubEquipmentFleet,
} from "@/components/sub-equipment-insights"

type SearchParams = { [key: string]: string | string[] | undefined }

function toSearchString(value: string | string[] | undefined) {
  return typeof value === "string" ? value : ""
}

function toSelectedYear(value: string | string[] | undefined) {
  const year = Number(toSearchString(value))
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    return new Date().getFullYear()
  }
  return year
}

function toSelectedMonth(value: string | string[] | undefined) {
  const month = Number(toSearchString(value))
  if (!Number.isInteger(month) || month < 1 || month > 12) return undefined
  return month
}

// `fleet` is shared with Asset Comparison / Master Costings (`trucks` /
// `trailers`); anything else means the whole fleet.
function toSelectedFleet(value: string | string[] | undefined): SubEquipmentFleet {
  const raw = toSearchString(value)
  return raw === "trucks" || raw === "trailers" ? raw : "all"
}

const FLEET_SCOPE = {
  all: "combined",
  trucks: "motive",
  trailers: "towed",
} as const

export default async function AnalyticsSubEquipmentPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  const { userId, sessionClaims } = await auth()

  if (!userId) {
    redirect("/sign-in")
  }

  const role = sessionClaims?.metadata?.role
  const isAdmin = role === "admin"
  const hasAnalyticsModule =
    sessionClaims?.metadata?.modules?.includes("workshop_analytics") ?? false

  if (role === "oils_only" || (!isAdmin && !hasAnalyticsModule)) {
    redirect("/")
  }

  const resolvedSearchParams = await searchParams
  const year = toSelectedYear(resolvedSearchParams.year)
  const month = toSelectedMonth(resolvedSearchParams.month)
  const fleet = toSelectedFleet(resolvedSearchParams.fleet)
  const fleetType = FLEET_SCOPE[fleet]
  const summary = await getSubEquipmentSummary({ year, month, fleetType })

  return (
    <SubEquipmentInsights
      summary={summary}
      fleet={fleet}
      fleetType={fleetType}
      year={year}
      month={month}
    />
  )
}
