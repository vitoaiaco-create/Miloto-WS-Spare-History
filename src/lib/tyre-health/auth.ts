import "server-only"

import { auth } from "@clerk/nextjs/server"

import { HrAuthError } from "@/lib/hr-admin-auth"
import { hasTyreHealthAccess } from "./access"

export { hasTyreHealthAccess } from "./access"

// Server Action gate for the Tyre Tread Health module, mirroring
// `requireAdmin` (src/lib/hr-admin-auth.ts): 401 when signed out, 403 when
// signed in without the admin role or the `tyre_tread_health` module.
export async function requireTyreHealthAccess(): Promise<string> {
  const { userId, sessionClaims } = await auth()
  if (!userId) throw new HrAuthError("Unauthorized", 401)
  if (!hasTyreHealthAccess(sessionClaims)) {
    throw new HrAuthError("Forbidden", 403)
  }
  return userId
}
