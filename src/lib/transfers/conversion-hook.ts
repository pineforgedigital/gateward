/**
 * Pure helpers for the post-download / post-expiry "Send Something Back"
 * conversion hook shown to unauthenticated recipients.
 */

export const CONVERSION_SIGNUP_HREF = "/signup";

const CONVERSION_ELIGIBLE_STATES = new Set([
  "revealed_secret",
  "revealed_files",
  "unavailable",
]);

/**
 * Returns true only for unauthenticated recipients who have reached a
 * post-reveal/download view or an expired/burned link state.
 */
export function shouldShowPostDownloadConversionHook(params: {
  isAuthenticated: boolean;
  stateKind: string;
}): boolean {
  if (params.isAuthenticated) {
    return false;
  }
  return CONVERSION_ELIGIBLE_STATES.has(params.stateKind);
}
