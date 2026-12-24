"use server"

import { auth } from "@clerk/nextjs/server"
import {
  and,
  asc,
  between,
  count,
  desc,
  eq,
  gte,
  inArray,
  lt,
  not,
  sql,
  sum,
  type SQL,
} from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/db"
import {
  assetsTable,
  mechanicalSparesTable,
  monthlyFleetKmTable,
} from "@/db/schema"
import {
  buildSubEquipmentSummaryRows,
  groupLinesBySubEquipment,
  periodLabel,
  priorPeriod,
  roundUsd,
  sharePercentage,
  sortDrilldownLines,
  sumUsd,
  summarizeLinesBySubEquipment,
  type AnalyticsFleetScope,
  type DrilldownLine,
  type SubEquipmentSpendRow,
  type SubEquipmentSummaryRow,
} from "@/lib/analytics-sub-equipment"
import { trailerIdentityFilter } from "@/lib/fleet-identity"
import { toCanonicalFleetNumber } from "@/lib/spreadsheet"

const upsertMonthlyFleetKmSchema = z.object({
  year: z.number({ error: "Year is required" }).int().min(2000).max(2100),
  month: z
    .number({ error: "Month is required" })
    .int()
    .min(1, "Month must be between 1 and 12")
    .max(12, "Month must be between 1 and 12"),
  totalKm: z
    .number({ error: "Total KM must be a number" })
    .int("Total KM must be a whole number")
    .nonnegative("Total KM cannot be negative"),
})

type UpsertMonthlyFleetKmInput = z.infer<typeof upsertMonthlyFleetKmSchema>

export type UpsertMonthlyFleetKmResult = {
  id: number
  monthYear: string
  totalKm: number
  updatedAt: Date
}

// Manual fleet-KM entry lives on Workshop Analytics, so this action is
// gated to staff with that module (or admins). `oils_only` is rejected
// even if a module claim is present — see src/app/page.tsx.
async function requireWorkshopAnalyticsAccess() {
  const { userId, sessionClaims } = await auth()

  if (!userId) {
    throw new Error("Unauthorized")
  }

  if (sessionClaims?.metadata?.role === "oils_only") {
    throw new Error("Unauthorized")
  }

  const isAdmin = sessionClaims?.metadata?.role === "admin"
  const hasAnalyticsModule =
    sessionClaims?.metadata?.modules?.includes("workshop_analytics") ?? false

  if (!isAdmin && !hasAnalyticsModule) {
    throw new Error("Unauthorized")
  }
}

function toFirstOfMonthIso(year: number, month: number) {
  return `${year}-${String(month).padStart(2, "0")}-01`
}

function toIsoDate(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
}

function daysInCalendarMonth(year: number, month: number) {
  return new Date(year, month, 0).getDate()
}

function weekOfMonth(day: number) {
  return Math.ceil(day / 7)
}

// Calendar days from 1 Jan through the last day of the previous month.
// January has no completed YTD months, so the baseline is 0.
function ytdElapsedDaysExcludingCurrentMonth(year: number, month: number) {
  if (month <= 1) return 0

  let days = 0
  for (let calendarMonth = 1; calendarMonth < month; calendarMonth++) {
    days += daysInCalendarMonth(year, calendarMonth)
  }
  return days
}

const MONTH_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const

const getYtdAnalyticsSchema = z.object({
  year: z.number({ error: "Year is required" }).int().min(2000).max(2100),
  fleetType: z.enum(["combined", "motive", "towed"]),
})

type GetYtdAnalyticsInput = z.infer<typeof getYtdAnalyticsSchema>

export type AnalyticsFleetType = GetYtdAnalyticsInput["fleetType"]

export type YtdAnalyticsPoint = {
  month: string
  totalUsd: number
  totalKm: number
  cpk: number
}

export type YtdAnalytics = {
  months: YtdAnalyticsPoint[]
  avgTotalUsd: number | null
  avgCpk: number | null
}

function average(values: number[]) {
  if (values.length === 0) return null
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

// A month is completed only after it has fully elapsed. The in-progress
// calendar month (and any future months) are excluded from MoM averages.
function isCompletedCalendarMonth(
  year: number,
  month: number,
  now: Date
) {
  const currentYear = now.getFullYear()
  const currentMonth = now.getMonth() + 1

  if (year < currentYear) return true
  if (year > currentYear) return false
  return month < currentMonth
}

function toNumber(value: string | number | null | undefined) {
  if (value === null || value === undefined) return 0
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function monthNumberFromIsoDate(value: string) {
  return Number(value.slice(5, 7))
}

function fleetTypeFilter(fleetType: AnalyticsFleetType) {
  if (fleetType === "motive") return not(trailerIdentityFilter())
  if (fleetType === "towed") return trailerIdentityFilter()
  return undefined
}

async function querySpendByOutwardDate(
  fleetType: AnalyticsFleetType,
  dateFilter: SQL
) {
  const identityFilter = fleetTypeFilter(fleetType)

  return db
    .select({
      outwardDate: mechanicalSparesTable.outwardDate,
      totalUsd: sum(mechanicalSparesTable.amountUsd),
    })
    .from(mechanicalSparesTable)
    .innerJoin(
      assetsTable,
      eq(mechanicalSparesTable.assetId, assetsTable.id)
    )
    .where(
      identityFilter ? and(dateFilter, identityFilter) : dateFilter
    )
    .groupBy(mechanicalSparesTable.outwardDate)
}

async function querySpendTotal(
  fleetType: AnalyticsFleetType,
  dateFilter: SQL
) {
  const identityFilter = fleetTypeFilter(fleetType)

  const [row] = await db
    .select({
      totalUsd: sum(mechanicalSparesTable.amountUsd),
    })
    .from(mechanicalSparesTable)
    .innerJoin(
      assetsTable,
      eq(mechanicalSparesTable.assetId, assetsTable.id)
    )
    .where(
      identityFilter ? and(dateFilter, identityFilter) : dateFilter
    )

  return toNumber(row?.totalUsd)
}

// Inserts a monthly fleet KM total, or overwrites the existing row for
// that calendar month. `monthYear` is always stored as the 1st of the
// month so the unique index in `src/db/schema.ts` can key the upsert.
export async function upsertMonthlyFleetKm(
  input: UpsertMonthlyFleetKmInput
): Promise<UpsertMonthlyFleetKmResult> {
  await requireWorkshopAnalyticsAccess()

  const data = upsertMonthlyFleetKmSchema.parse(input)
  const monthYear = toFirstOfMonthIso(data.year, data.month)
  const updatedAt = new Date()

  const [row] = await db
    .insert(monthlyFleetKmTable)
    .values({
      monthYear,
      totalKm: data.totalKm,
      updatedAt,
    })
    .onConflictDoUpdate({
      target: monthlyFleetKmTable.monthYear,
      set: {
        totalKm: data.totalKm,
        updatedAt,
      },
    })
    .returning({
      id: monthlyFleetKmTable.id,
      monthYear: monthlyFleetKmTable.monthYear,
      totalKm: monthlyFleetKmTable.totalKm,
      updatedAt: monthlyFleetKmTable.updatedAt,
    })

  if (!row) {
    throw new Error("Failed to save monthly fleet KM")
  }

  revalidatePath("/analytics/financials")

  return row
}

// Year-to-date spend vs cost-per-km for Workshop Analytics. KM totals are
// fleet-wide (one `monthly_fleet_km` row per calendar month); USD is
// filtered to motive/towed when requested.
export async function getYtdAnalytics(
  year: number,
  fleetType: AnalyticsFleetType
): Promise<YtdAnalytics> {
  await requireWorkshopAnalyticsAccess()

  const data = getYtdAnalyticsSchema.parse({ year, fleetType })
  const yearStart = `${data.year}-01-01`
  const yearEnd = `${data.year}-12-31`
  const fleetKmYearEnd = `${data.year}-12-01`
  const monthExpr = sql`extract(month from ${mechanicalSparesTable.outwardDate})`
  const identityFilter = fleetTypeFilter(data.fleetType)
  const spendInYear = between(
    mechanicalSparesTable.outwardDate,
    yearStart,
    yearEnd
  )

  const [spendRows, kmRows] = await Promise.all([
    db
      .select({
        month: monthExpr.mapWith(Number),
        totalUsd: sum(mechanicalSparesTable.amountUsd),
      })
      .from(mechanicalSparesTable)
      .innerJoin(
        assetsTable,
        eq(mechanicalSparesTable.assetId, assetsTable.id)
      )
      .where(
        identityFilter ? and(spendInYear, identityFilter) : spendInYear
      )
      .groupBy(monthExpr)
      .orderBy(monthExpr),
    db
      .select({
        monthYear: monthlyFleetKmTable.monthYear,
        totalKm: monthlyFleetKmTable.totalKm,
      })
      .from(monthlyFleetKmTable)
      .where(
        between(monthlyFleetKmTable.monthYear, yearStart, fleetKmYearEnd)
      ),
  ])

  const usdByMonth = new Map<number, number>()
  for (const row of spendRows) {
    usdByMonth.set(row.month, toNumber(row.totalUsd))
  }

  const kmByMonth = new Map<number, number>()
  for (const row of kmRows) {
    kmByMonth.set(monthNumberFromIsoDate(row.monthYear), row.totalKm)
  }

  const months = MONTH_LABELS.map((month, index) => {
    const totalUsd = usdByMonth.get(index + 1) ?? 0
    const totalKm = kmByMonth.get(index + 1) ?? 0

    return {
      month,
      totalUsd,
      totalKm,
      cpk: totalKm > 0 ? totalUsd / totalKm : 0,
    }
  })

  const now = new Date()
  const completedMonths = months.filter((_, index) =>
    isCompletedCalendarMonth(data.year, index + 1, now)
  )

  return {
    months,
    avgTotalUsd: average(completedMonths.map((point) => point.totalUsd)),
    avgCpk: average(completedMonths.map((point) => point.cpk)),
  }
}

const getSpendPacingSchema = z.object({
  fleetType: z.enum(["combined", "motive", "towed"]),
  year: z.number({ error: "Year is required" }).int().min(2000).max(2100),
  month: z
    .number({ error: "Month is required" })
    .int()
    .min(1, "Month must be between 1 and 12")
    .max(12, "Month must be between 1 and 12"),
})

// The calendar month to pace against. Defaults to the current month when
// omitted — see the `period` search param on the Financials page, which
// drives the Daily/Weekly pacing charts only (never the Monthly Spend
// chart, which stays on `getYtdAnalytics` and always shows the full year).
export type SpendPacingPeriod = {
  year: number
  month: number
}

export type DailyPacingPoint = {
  day: number
  actual: number
}

export type WeeklyPacingPoint = {
  week: number
  actual: number
}

export type SpendPacing = {
  dailyPacing: DailyPacingPoint[]
  weeklyPacing: WeeklyPacingPoint[]
  historicalDailyAvg: number
  historicalWeeklyAvg: number
}

function spendByIsoDate(
  rows: { outwardDate: string; totalUsd: string | number | null }[]
) {
  const totals = new Map<string, number>()
  for (const row of rows) {
    totals.set(row.outwardDate, toNumber(row.totalUsd))
  }
  return totals
}

// Selected-month spend vs a single YTD run-rate. Historical daily/weekly
// averages are total year-to-date spend (strictly excluding the selected
// calendar month) divided by elapsed YTD days and weeks. Week 1 is days
// 1–7, week 2 is 8–14, and so on. `period` defaults to the current month
// and is clamped to it if a future month is ever passed in.
export async function getSpendPacing(
  fleetType: AnalyticsFleetType,
  period?: SpendPacingPeriod
): Promise<SpendPacing> {
  await requireWorkshopAnalyticsAccess()

  const now = new Date()
  const currentYear = now.getFullYear()
  const currentMonth = now.getMonth() + 1
  const requestedYear = period?.year ?? currentYear
  const requestedMonth = period?.month ?? currentMonth
  const isFutureMonth =
    requestedYear > currentYear ||
    (requestedYear === currentYear && requestedMonth > currentMonth)

  const data = getSpendPacingSchema.parse({
    fleetType,
    year: isFutureMonth ? currentYear : requestedYear,
    month: isFutureMonth ? currentMonth : requestedMonth,
  })
  const year = data.year
  const month = data.month
  const daysInCurrentMonth = daysInCalendarMonth(year, month)
  const yearStart = toIsoDate(year, 1, 1)
  const currentMonthStart = toFirstOfMonthIso(year, month)
  const currentMonthEnd = toIsoDate(year, month, daysInCurrentMonth)
  const ytdBeforeCurrentMonth = and(
    gte(mechanicalSparesTable.outwardDate, yearStart),
    lt(mechanicalSparesTable.outwardDate, currentMonthStart)
  )

  if (!ytdBeforeCurrentMonth) {
    throw new Error("YTD date filter is required")
  }

  const elapsedDays = ytdElapsedDaysExcludingCurrentMonth(year, month)
  const elapsedWeeks = elapsedDays / 7

  const [totalYtdSpend, currentRows] = await Promise.all([
    querySpendTotal(data.fleetType, ytdBeforeCurrentMonth),
    querySpendByOutwardDate(
      data.fleetType,
      between(
        mechanicalSparesTable.outwardDate,
        currentMonthStart,
        currentMonthEnd
      )
    ),
  ])

  const historicalDailyAvg =
    elapsedDays > 0 ? totalYtdSpend / elapsedDays : 0
  const historicalWeeklyAvg =
    elapsedWeeks > 0 ? totalYtdSpend / elapsedWeeks : 0

  const currentByDay = new Map<number, number>()
  for (const [isoDate, totalUsd] of spendByIsoDate(currentRows)) {
    currentByDay.set(Number(isoDate.slice(8, 10)), totalUsd)
  }

  const dailyPacing: DailyPacingPoint[] = Array.from(
    { length: daysInCurrentMonth },
    (_, index) => {
      const day = index + 1
      return {
        day,
        actual: currentByDay.get(day) ?? 0,
      }
    }
  )

  const weeksInCurrentMonth = weekOfMonth(daysInCurrentMonth)
  const weeklyPacing: WeeklyPacingPoint[] = Array.from(
    { length: weeksInCurrentMonth },
    (_, index) => {
      const week = index + 1
      const startDay = (week - 1) * 7 + 1
      const endDay = Math.min(week * 7, daysInCurrentMonth)
      let actual = 0
      for (let day = startDay; day <= endDay; day++) {
        actual += currentByDay.get(day) ?? 0
      }

      return {
        week,
        actual,
      }
    }
  )

  return {
    dailyPacing,
    weeklyPacing,
    historicalDailyAvg,
    historicalWeeklyAvg,
  }
}

const getActiveAssetsSchema = z.object({
  year: z.number({ error: "Year is required" }).int().min(2000).max(2100),
})

export type ActiveAsset = {
  id: string
  name: string
}

export async function getActiveAssets(year: number): Promise<ActiveAsset[]> {
  await requireWorkshopAnalyticsAccess()

  const data = getActiveAssetsSchema.parse({ year })
  const yearStart = `${data.year}-01-01`
  const yearEnd = `${data.year}-12-31`

  const rows = await db
    .selectDistinct({
      id: assetsTable.id,
      name: assetsTable.assetName,
    })
    .from(mechanicalSparesTable)
    .innerJoin(
      assetsTable,
      eq(mechanicalSparesTable.assetId, assetsTable.id)
    )
    .where(
      between(mechanicalSparesTable.outwardDate, yearStart, yearEnd)
    )
    .orderBy(asc(assetsTable.assetName))

  return rows.map((row) => ({
    id: String(row.id),
    name: row.name,
  }))
}

const yearSchema = z
  .number({ error: "Year is required" })
  .int()
  .min(2000)
  .max(2100)

const optionalMonthSchema = z
  .number()
  .int()
  .min(1, "Month must be between 1 and 12")
  .max(12, "Month must be between 1 and 12")
  .optional()

const assetIdSchema = z
  .string({ error: "Asset is required" })
  .trim()
  .min(1, "Asset is required")
  .regex(/^\d+$/, "Asset id must be a number")
  .transform((value) => Number(value))

const getAssetSubEquipmentCostingsSchema = z.object({
  assetId: assetIdSchema,
  year: yearSchema,
  month: optionalMonthSchema,
})

export type AssetSubEquipmentCosting = {
  subEquipment: string
  totalUsd: number
  percentage: number
}

// Workshop Analytics groups spend by the raw ERP "Sub Equipment" column
// (`mechanical_spares.sub_equipment`), trimmed but otherwise verbatim —
// the same value Spares History filters on — so every Sub-Equipment figure
// reconciles cent-for-cent with Spares History. The Master Dictionary
// taxonomy columns are deliberately never read here.
function subEquipmentKeyExpr() {
  return sql<string>`btrim(${mechanicalSparesTable.subEquipment})`
}

function hasSubEquipmentFilter() {
  return sql`coalesce(btrim(${mechanicalSparesTable.subEquipment}), '') <> ''`
}

function spendDateFilter(year: number, month?: number) {
  if (month === undefined) {
    return between(
      mechanicalSparesTable.outwardDate,
      `${year}-01-01`,
      `${year}-12-31`
    )
  }

  return between(
    mechanicalSparesTable.outwardDate,
    toFirstOfMonthIso(year, month),
    toIsoDate(year, month, daysInCalendarMonth(year, month))
  )
}

function combineFilters(filters: (SQL | undefined)[]): SQL {
  const combined = and(...filters)
  if (!combined) throw new Error("Spend filter is required")
  return combined
}

export async function getAssetSubEquipmentCostings(
  assetId: string,
  year: number,
  month?: number
): Promise<AssetSubEquipmentCosting[]> {
  await requireWorkshopAnalyticsAccess()

  const data = getAssetSubEquipmentCostingsSchema.parse({
    assetId,
    year,
    month,
  })
  const subEquipmentKey = subEquipmentKeyExpr()

  const rows = await db
    .select({
      subEquipment: subEquipmentKey.mapWith(String),
      totalUsd: sum(mechanicalSparesTable.amountUsd),
    })
    .from(mechanicalSparesTable)
    .where(
      combineFilters([
        eq(mechanicalSparesTable.assetId, data.assetId),
        spendDateFilter(data.year, data.month),
        hasSubEquipmentFilter(),
      ])
    )
    .groupBy(subEquipmentKey)
    .orderBy(desc(sum(mechanicalSparesTable.amountUsd)))

  const costings = rows.flatMap((row) => {
    const subEquipment = row.subEquipment ?? ""
    if (!subEquipment) return []

    return [{ subEquipment, totalUsd: toNumber(row.totalUsd) }]
  })

  const grandTotal = sumUsd(costings.map((row) => row.totalUsd))

  return costings.map((row) => ({
    ...row,
    percentage: sharePercentage(row.totalUsd, grandTotal),
  }))
}

const getFleetAssetCostingsSchema = z.object({
  year: yearSchema,
  fleetType: z.enum(["Motive", "Towed"]),
  month: optionalMonthSchema,
})

type GetFleetAssetCostingsInput = z.infer<typeof getFleetAssetCostingsSchema>

export type FleetAssetCostingsFleetType = GetFleetAssetCostingsInput["fleetType"]

export type FleetAssetCosting = {
  assetId: string
  totalUsd: number
  subEquipmentSpend: Record<string, number>
}

export type FleetAssetCostings = {
  assets: FleetAssetCosting[]
  fleetOverallAverage: number
  subEquipmentAverages: Record<string, number>
}

function costingFleetTypeFilter(fleetType: FleetAssetCostingsFleetType) {
  return fleetTypeFilter(fleetType === "Motive" ? "motive" : "towed")
}

function meanSpendPerAsset(totalUsd: number, assetCount: number) {
  return assetCount > 0 ? totalUsd / assetCount : 0
}

// Per-asset spend vs fleet baselines for Workshop Analytics. USD is grouped
// by canonical Miloto No and raw ERP Sub Equipment. Active-asset count
// is year-scoped (same definition as `getActiveAssets`) even when spend is
// limited to a month, so monthly baselines stay fleet-wide means per asset
// rather than means among assets that happened to have work that month.
export async function getFleetAssetCostings(
  year: number,
  fleetType: "Motive" | "Towed",
  month?: number
): Promise<FleetAssetCostings | FleetAssetCosting[]> {
  try {
    // Ensure db is defined before querying
    if (!db) throw new Error("Database connection instance is undefined")

    await requireWorkshopAnalyticsAccess()

    const parsed = getFleetAssetCostingsSchema.parse({
      year,
      fleetType,
      month,
    })
    const identityFilter = costingFleetTypeFilter(parsed.fleetType)
    const subEquipmentKey = subEquipmentKeyExpr()
    const spendWhere = combineFilters([
      spendDateFilter(parsed.year, parsed.month),
      identityFilter,
      hasSubEquipmentFilter(),
    ])
    const activeWhere = combineFilters([
      spendDateFilter(parsed.year),
      identityFilter,
    ])

    const spendRows = await db
      .select({
        assetName: assetsTable.assetName,
        subEquipment: subEquipmentKey.mapWith(String),
        totalUsd: sum(mechanicalSparesTable.amountUsd),
      })
      .from(mechanicalSparesTable)
      .innerJoin(
        assetsTable,
        eq(mechanicalSparesTable.assetId, assetsTable.id)
      )
      .where(spendWhere)
      .groupBy(assetsTable.assetName, subEquipmentKey)
      .orderBy(asc(assetsTable.assetName))

    const countRows = await db
      .select({
        assetCount: sql<number>`count(distinct ${assetsTable.id})`.mapWith(
          Number
        ),
      })
      .from(mechanicalSparesTable)
      .innerJoin(
        assetsTable,
        eq(mechanicalSparesTable.assetId, assetsTable.id)
      )
      .where(activeWhere)

    const byAsset = new Map<string, FleetAssetCosting>()
    const categoryTotals = new Map<string, number>()

    for (const row of spendRows) {
      const subEquipment = row.subEquipment ?? ""
      if (!subEquipment) continue

      const assetId = toCanonicalFleetNumber(row.assetName)
      const totalUsd = toNumber(row.totalUsd)
      const existing = byAsset.get(assetId)

      if (existing) {
        existing.totalUsd = roundUsd(existing.totalUsd + totalUsd)
        existing.subEquipmentSpend[subEquipment] = roundUsd(
          (existing.subEquipmentSpend[subEquipment] ?? 0) + totalUsd
        )
      } else {
        byAsset.set(assetId, {
          assetId,
          totalUsd,
          subEquipmentSpend: { [subEquipment]: totalUsd },
        })
      }

      categoryTotals.set(
        subEquipment,
        roundUsd((categoryTotals.get(subEquipment) ?? 0) + totalUsd)
      )
    }

    const assets = [...byAsset.values()]
    const fleetTotalUsd = sumUsd(assets.map((asset) => asset.totalUsd))
    const activeAssetCount = countRows[0]?.assetCount ?? 0
    const subEquipmentAverages: Record<string, number> = {}

    for (const [subEquipment, totalUsd] of categoryTotals) {
      subEquipmentAverages[subEquipment] = meanSpendPerAsset(
        totalUsd,
        activeAssetCount
      )
    }

    const data: FleetAssetCostings = {
      assets,
      fleetOverallAverage: meanSpendPerAsset(fleetTotalUsd, activeAssetCount),
      subEquipmentAverages,
    }

    return data
  } catch (error) {
    console.error("Failed to fetch fleet asset costings:", error)
    return []
  }
}

const fleetScopeSchema = z.enum(["combined", "motive", "towed"])

const getSubEquipmentSummarySchema = z.object({
  year: yearSchema,
  month: optionalMonthSchema,
  fleetType: fleetScopeSchema,
})

export type SubEquipmentSummary = {
  totalUsd: number
  priorPeriodTotalUsd: number
  activeUnits: number
  avgPerUnit: number
  topSubEquipment: string | null
  rows: SubEquipmentSummaryRow[]
}

// Raw ERP Sub-Equipment ranking for the Sub-Equipment Insights page. Units
// are canonical Miloto Nos (several asset rows can share one), counted only
// when they have Sub-Equipment-tagged spend in the period.
export async function getSubEquipmentSummary(input: {
  year: number
  month?: number
  fleetType: AnalyticsFleetScope
}): Promise<SubEquipmentSummary> {
  await requireWorkshopAnalyticsAccess()

  const data = getSubEquipmentSummarySchema.parse(input)
  const identityFilter = fleetTypeFilter(data.fleetType)
  const prior = priorPeriod(data.year, data.month)
  const subEquipmentKey = subEquipmentKeyExpr()

  const [spendRows, priorRows] = await Promise.all([
    db
      .select({
        subEquipment: subEquipmentKey.mapWith(String),
        assetName: assetsTable.assetName,
        totalUsd: sum(mechanicalSparesTable.amountUsd),
        lineCount: count(),
      })
      .from(mechanicalSparesTable)
      .innerJoin(
        assetsTable,
        eq(mechanicalSparesTable.assetId, assetsTable.id)
      )
      .where(
        combineFilters([
          spendDateFilter(data.year, data.month),
          identityFilter,
          hasSubEquipmentFilter(),
        ])
      )
      .groupBy(subEquipmentKey, assetsTable.assetName),
    db
      .select({
        subEquipment: subEquipmentKey.mapWith(String),
        totalUsd: sum(mechanicalSparesTable.amountUsd),
      })
      .from(mechanicalSparesTable)
      .innerJoin(
        assetsTable,
        eq(mechanicalSparesTable.assetId, assetsTable.id)
      )
      .where(
        combineFilters([
          spendDateFilter(prior.year, prior.month),
          identityFilter,
          hasSubEquipmentFilter(),
        ])
      )
      .groupBy(subEquipmentKey),
  ])

  const spend: SubEquipmentSpendRow[] = spendRows.flatMap((row) => {
    if (!row.subEquipment) return []
    return [
      {
        subEquipment: row.subEquipment,
        fleetId: toCanonicalFleetNumber(row.assetName),
        totalUsd: toNumber(row.totalUsd),
        lineCount: row.lineCount,
      },
    ]
  })

  const priorTotals = new Map<string, number>()
  for (const row of priorRows) {
    if (!row.subEquipment) continue
    priorTotals.set(row.subEquipment, toNumber(row.totalUsd))
  }

  const rows = buildSubEquipmentSummaryRows(spend, priorTotals)
  const totalUsd = sumUsd(rows.map((row) => row.totalUsd))
  const activeUnits = new Set(spend.map((row) => row.fleetId)).size

  return {
    totalUsd,
    priorPeriodTotalUsd: sumUsd(priorTotals.values()),
    activeUnits,
    avgPerUnit: activeUnits > 0 ? totalUsd / activeUnits : 0,
    topSubEquipment: rows[0]?.subEquipment ?? null,
    rows,
  }
}

const getAnalyticsSparesDrilldownSchema = z.object({
  year: yearSchema,
  month: optionalMonthSchema,
  fleetType: fleetScopeSchema.optional(),
  fleetId: z.string().trim().min(1).optional(),
  subEquipment: z.string().trim().min(1).optional(),
})

export type AnalyticsSparesDrilldownQuery = z.input<
  typeof getAnalyticsSparesDrilldownSchema
>

export type AnalyticsSparesDrilldown = {
  totalUsd: number
  rows: DrilldownLine[]
}

// Every asset row whose name resolves to the given canonical Miloto No
// (matching how `getFleetAssetCostings` folds asset names together).
async function assetIdsForFleetId(fleetId: string) {
  const canonical = toCanonicalFleetNumber(fleetId)
  const assets = await db
    .select({ id: assetsTable.id, assetName: assetsTable.assetName })
    .from(assetsTable)

  return assets
    .filter((asset) => toCanonicalFleetNumber(asset.assetName) === canonical)
    .map((asset) => asset.id)
}

async function querySparesLines(filters: (SQL | undefined)[]) {
  const rows = await db
    .select({
      id: mechanicalSparesTable.id,
      outwardDate: mechanicalSparesTable.outwardDate,
      jobCardNo: mechanicalSparesTable.jobCardNo,
      assetName: assetsTable.assetName,
      subEquipment: subEquipmentKeyExpr().mapWith(String),
      materialName: mechanicalSparesTable.materialName,
      partNumber: mechanicalSparesTable.partNumber,
      quantity: mechanicalSparesTable.quantity,
      priceUsd: mechanicalSparesTable.priceUsd,
      amountUsd: mechanicalSparesTable.amountUsd,
    })
    .from(mechanicalSparesTable)
    .innerJoin(
      assetsTable,
      eq(mechanicalSparesTable.assetId, assetsTable.id)
    )
    .where(combineFilters([...filters, hasSubEquipmentFilter()]))
    .orderBy(
      desc(mechanicalSparesTable.outwardDate),
      desc(mechanicalSparesTable.amountUsd),
      desc(mechanicalSparesTable.id)
    )

  const lines: DrilldownLine[] = rows.map((row) => ({
    id: row.id,
    outwardDate: row.outwardDate,
    jobCardNo: row.jobCardNo,
    fleetId: toCanonicalFleetNumber(row.assetName),
    subEquipment: row.subEquipment ?? "",
    materialName: row.materialName,
    partNumber: row.partNumber,
    quantity: toNumber(row.quantity),
    priceUsd:
      row.priceUsd === null || row.priceUsd === undefined
        ? null
        : toNumber(row.priceUsd),
    amountUsd: toNumber(row.amountUsd),
  }))

  // `amount_usd` can be NULL; SQL sorts those first under DESC, whereas a
  // NULL amount counts as $0 everywhere else — re-sort on the parsed values.
  return sortDrilldownLines(lines)
}

// The individual `mechanical_spares` lines behind any Workshop Analytics
// figure. Uses the same date, fleet-type, canonical Miloto No and raw ERP
// Sub-Equipment filters as the aggregates, so the total always matches.
export async function getAnalyticsSparesDrilldown(
  query: AnalyticsSparesDrilldownQuery
): Promise<AnalyticsSparesDrilldown> {
  await requireWorkshopAnalyticsAccess()

  const data = getAnalyticsSparesDrilldownSchema.parse(query)
  const filters: (SQL | undefined)[] = [
    spendDateFilter(data.year, data.month),
    data.fleetType ? fleetTypeFilter(data.fleetType) : undefined,
  ]

  if (data.fleetId) {
    const assetIds = await assetIdsForFleetId(data.fleetId)
    if (assetIds.length === 0) return { totalUsd: 0, rows: [] }
    filters.push(inArray(mechanicalSparesTable.assetId, assetIds))
  }

  if (data.subEquipment) {
    filters.push(sql`${subEquipmentKeyExpr()} = ${data.subEquipment}`)
  }

  const rows = await querySparesLines(filters)

  return {
    totalUsd: sumUsd(rows.map((row) => row.amountUsd)),
    rows,
  }
}

const getAssetCostReportDataSchema = z.object({
  assetId: assetIdSchema,
  year: yearSchema,
  month: optionalMonthSchema,
})

export type AssetCostReportData = {
  fleetId: string
  periodLabel: string
  totalUsd: number
  summary: AssetSubEquipmentCosting[]
  linesBySubEquipment: Record<string, DrilldownLine[]>
}

// One asset's Sub-Equipment summary plus every underlying Spares History
// line, for the expandable single-asset table and its A4 PDF report. The
// summary is derived from the same lines, so the two always agree.
export async function getAssetCostReportData(
  assetId: string,
  year: number,
  month?: number
): Promise<AssetCostReportData> {
  await requireWorkshopAnalyticsAccess()

  const data = getAssetCostReportDataSchema.parse({ assetId, year, month })

  const [asset] = await db
    .select({ assetName: assetsTable.assetName })
    .from(assetsTable)
    .where(eq(assetsTable.id, data.assetId))
    .limit(1)

  const lines = await querySparesLines([
    eq(mechanicalSparesTable.assetId, data.assetId),
    spendDateFilter(data.year, data.month),
  ])
  const summary = summarizeLinesBySubEquipment(lines)

  return {
    fleetId: asset ? toCanonicalFleetNumber(asset.assetName) : assetId,
    periodLabel: periodLabel(data.year, data.month),
    totalUsd: sumUsd(summary.map((row) => row.totalUsd)),
    summary,
    linesBySubEquipment: groupLinesBySubEquipment(lines),
  }
}
