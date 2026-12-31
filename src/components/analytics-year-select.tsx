"use client"

import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { analyticsYearOptions } from "@/lib/analytics-period"
import { cn } from "@/lib/utils"

/** Year dropdown shared by the Workshop and Logistics Analytics controls. */
export function AnalyticsYearSelect({
  id,
  year,
  onYearChange,
  currentYear,
  className,
}: {
  id: string
  year: number
  onYearChange: (year: number) => void
  /** Newest year offered; defaults to today's. */
  currentYear?: number
  className?: string
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <Label htmlFor={id}>Year</Label>
      <Select
        value={String(year)}
        onValueChange={(value) => {
          if (value && value !== String(year)) onYearChange(Number(value))
        }}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder="Year" />
        </SelectTrigger>
        <SelectContent>
          {analyticsYearOptions(year, currentYear).map((option) => (
            <SelectItem key={option} value={String(option)}>
              {option}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
