// Client-safe URL helper. Kept out of `spares-history.ts` so Workshop
// Analytics can link into Spares History without pulling the Drizzle
// client into the browser bundle. `subEquipment` is the raw ERP value —
// Spares History filters `mechanical_spares.sub_equipment` with an exact
// match, so pass it verbatim (not title-cased).
export function sparesHistoryHref({
  fleetNo,
  subEquipment,
  startDate,
  endDate,
}: {
  fleetNo?: string
  subEquipment?: string
  startDate?: string
  endDate?: string
}) {
  const params = new URLSearchParams()
  if (fleetNo) params.set("fleetNo", fleetNo)
  if (subEquipment) params.set("subEquipment", subEquipment)
  if (startDate) params.set("startDate", startDate)
  if (endDate) params.set("endDate", endDate)
  const query = params.toString()
  return query ? `/spares-history?${query}` : "/spares-history"
}
