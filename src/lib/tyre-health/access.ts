// Client-safe access rule for the Tyre Tread Health & Balance module, shared
// by the page, the Central Hub card and the Server Actions (via ./auth).

export const TYRE_HEALTH_MODULE = "tyre_tread_health"

type TyreAccessClaims = {
  metadata?: Partial<CustomJwtSessionClaims["metadata"]>
} | null | undefined

/**
 * Admins, or users granted the `tyre_tread_health` module. The module grant
 * opens this module only: HR Charges, Data Ingestion and Fleet Diagnostics
 * stay admin-only.
 */
export function hasTyreHealthAccess(sessionClaims: TyreAccessClaims): boolean {
  const metadata = sessionClaims?.metadata
  if (metadata?.role === "admin") return true
  return metadata?.modules?.includes(TYRE_HEALTH_MODULE) ?? false
}
