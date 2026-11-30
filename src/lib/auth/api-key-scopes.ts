export const API_KEY_SCOPES = [
  "transfers:write",
  "transfers:read",
  "dropboxes:manage",
  "audit:read",
  "orgs:manage",
] as const;

export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];
