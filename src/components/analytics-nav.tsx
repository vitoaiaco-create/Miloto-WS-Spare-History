"use client"

import Link from "next/link"
import { useSearchParams, useSelectedLayoutSegments } from "next/navigation"

import { cn } from "@/lib/utils"

type NavTab = {
  id: string
  label: string
  href: string
  // Search params this view understands. They are carried over from the
  // current view, so switching tabs keeps the selected year (and, between the
  // costings views, the month and fleet).
  carries?: readonly string[]
  adminOnly?: boolean
}

const COSTINGS_PARAMS = ["year", "month", "fleet"] as const

const NAV_TABS: readonly NavTab[] = [
  {
    id: "financials",
    label: "Financials",
    href: "/analytics/financials",
    carries: ["year"],
  },
  {
    id: "sub-equipment",
    label: "Sub-Equipment",
    href: "/analytics/sub-equipment",
    carries: COSTINGS_PARAMS,
  },
  {
    id: "assets",
    label: "Asset Comparison",
    href: "/analytics/assets",
    carries: COSTINGS_PARAMS,
  },
  {
    id: "table",
    label: "Master Costings",
    href: "/analytics/assets/table",
    carries: COSTINGS_PARAMS,
  },
  {
    id: "event-compliance",
    label: "Event Compliance",
    href: "/analytics/event-compliance",
    adminOnly: true,
  },
  { id: "settings", label: "Settings", href: "/analytics/settings" },
]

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

  // Settings also has a `month` param, in another format, so nothing is
  // carried out of a view that does not take part.
  function hrefFor(tab: NavTab) {
    if (!activeTab?.carries || !tab.carries) return tab.href
    const params = new URLSearchParams()
    for (const key of tab.carries) {
      const value = searchParams.get(key)
      if (value) params.set(key, value)
    }
    const query = params.toString()
    return query ? `${tab.href}?${query}` : tab.href
  }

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
                href={hrefFor(tab)}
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
