/**
 * Parses `OPERATOR_EMAILS` into a normalized lowercase Set.
 * Returns an empty Set when unset or blank so operator privileges are disabled by default.
 */
export function parseOperatorEmailAllowlist(rawValue?: string): Set<string> {
  if (!rawValue) {
    return new Set();
  }
  const emails = rawValue
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0 && entry.includes("@"));
  return new Set(emails);
}

export function isOperatorEmail(
  email: string,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const allowlist = parseOperatorEmailAllowlist(env.OPERATOR_EMAILS);
  if (allowlist.size === 0) {
    return false;
  }
  return allowlist.has(email.trim().toLowerCase());
}
