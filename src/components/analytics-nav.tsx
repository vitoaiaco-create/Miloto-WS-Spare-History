"use client"

import Link from "next/link"
import { useSearchParams, useSelectedLayoutSegments } from "next/navigation"

import { cn } from "@/lib/utils"

type NavTab = {
  id: string
  label: string
  href: string
  // Costings views share `year` / `month` / `fleet`, so switching between
  // them keeps the selected period and fleet.
  keepsPeriod?: boolean
  adminOnly?: boolean
}

const NAV_TABS: readonly NavTab[] = [
  { id: "financials", label: "Financials", href: "/analytics/financials" },
  {
    id: "sub-equipment",
    label: "Sub-Equipment",
    href: "/analytics/sub-equipment",
    keepsPeriod: true,
  },
  {
    id: "assets",
    label: "Asset Comparison",
    href: "/analytics/assets",
    keepsPeriod: true,
  },
  {
    id: "table",
    label: "Master Costings",
    href: "/analytics/assets/table",
    keepsPeriod: true,
  },
  {
    id: "event-compliance",
    label: "Event Compliance",
    href: "/analytics/event-compliance",
    adminOnly: true,
  },
  { id: "settings", label: "Settings", href: "/analytics/settings" },
]

const PERIOD_PARAMS = ["year", "month", "fleet"] as const

function activeTabId(segments: string[]) {
  const [section, child] = segments
  if (section === "assets") return child === "table" ? "table" : "assets"
  return section ?? "financials"
}

export function AnalyticsNav({
  className,
  isAdmin = false,
}: {
  className?: string
  isAdmin?: boolean
}) {
  const segments = useSelectedLayoutSegments()
  const searchParams = useSearchParams()
  const activeId = activeTabId(segments)
  const activeTab = NAV_TABS.find((tab) => tab.id === activeId)

  const periodQuery = (() => {
    if (!activeTab?.keepsPeriod) return ""
    const params = new URLSearchParams()
    for (const key of PERIOD_PARAMS) {
      const value = searchParams.get(key)
      if (value) params.set(key, value)
    }
    const query = params.toString()
    return query ? `?${query}` : ""
  })()

  return (
    <nav
      aria-label="Analytics sections"
      className={cn(
        "w-full overflow-x-auto rounded-lg border bg-background",
        className
      )}
    >
      <ul className="flex min-w-max items-center gap-1 p-1">
        {NAV_TABS.filter((tab) => !tab.adminOnly || isAdmin).map((tab) => {
          const isActive = tab.id === activeId
          return (
            <li key={tab.id}>
              <Link
                href={tab.keepsPeriod ? `${tab.href}${periodQuery}` : tab.href}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "inline-flex h-9 items-center rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors",
                  isActive
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                )}
              >
                {tab.label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
