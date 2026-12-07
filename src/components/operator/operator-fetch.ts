import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";

/**
 * Redirects back to `/operator/unlock` when any operator API returns `403 OPERATOR_UNLOCK_REQUIRED`.
 */
export function redirectIfOperatorUnlockRequired(
  res: Response,
  payload: { readonly code?: string | null } | null | undefined,
  router: Pick<AppRouterInstance, "push">,
  nextPath: string,
): boolean {
  if (res.status === 403 && payload?.code === "OPERATOR_UNLOCK_REQUIRED") {
    router.push(`/operator/unlock?next=${encodeURIComponent(nextPath)}`);
    return true;
  }
  return false;
}
