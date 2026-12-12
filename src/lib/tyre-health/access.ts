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

/** Landing page for users isolated to this module. */
export const TYRE_HEALTH_PATH = "/tyre-tread-health"

/**
 * A non-admin whose only module grant is `tyre_tread_health`. Such users are
 * isolated to /tyre-tread-health (see src/proxy.ts): no Central Hub, no other
 * module links.
 */
export function isTyreOnlyUser(sessionClaims: TyreAccessClaims): boolean {
  const metadata = sessionClaims?.metadata
  if (metadata?.role === "admin") return false
  const modules = metadata?.modules ?? []
  return modules.length === 1 && modules[0] === TYRE_HEALTH_MODULE
}
