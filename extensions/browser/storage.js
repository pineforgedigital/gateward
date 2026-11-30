/**
 * Strict allowlisted extension settings storage.
 * Persists ONLY `serverOrigin` and scoped `apiKey` in `storage.local`.
 * Never persists MTK, plaintext, selections, or generated #fragment links.
 */

export const DEFAULT_SERVER_ORIGIN = "https://gateward.dev";
const ALLOWED_STORAGE_KEYS = ["serverOrigin", "apiKey"];
const API_KEY_PATTERN = /^gw_live_[A-Za-z0-9_-]{32,128}$/;

function getExtApi() {
  const api = globalThis.browser ?? globalThis.chrome;
  if (!api || !api.storage || !api.storage.local) {
    throw new Error("Extension storage API is unavailable.");
  }
  return api;
}

/**
 * Validates and normalizes a Gateward server origin.
 * Allows HTTPS origins or explicit local loopback (`http://localhost`, `http://127.0.0.1`).
 */
export function normalizeServerOrigin(rawInput) {
  const trimmed = String(rawInput ?? "").trim();
  if (!trimmed) {
    return DEFAULT_SERVER_ORIGIN;
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Enter a valid server URL (e.g. https://gateward.dev).");
  }

  if (parsed.username || parsed.password) {
    throw new Error("Server URL must not contain embedded credentials.");
  }

  const isLoopbackHttp =
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");

  if (parsed.protocol !== "https:" && !isLoopbackHttp) {
    throw new Error(
      "Server URL must use HTTPS (or http://localhost / http://127.0.0.1 for local dev).",
    );
  }

  return parsed.origin;
}

/**
 * Validates Gateward scoped API key format (`gw_live_...`).
 */
export function isValidApiKeyFormat(rawKey) {
  return API_KEY_PATTERN.test(String(rawKey ?? "").trim());
}

/**
 * Loads only `serverOrigin` and `apiKey` from `storage.local`.
 */
export async function loadSettings() {
  const api = getExtApi();
  const stored = await api.storage.local.get(ALLOWED_STORAGE_KEYS);

  let serverOrigin = DEFAULT_SERVER_ORIGIN;
  if (typeof stored?.serverOrigin === "string" && stored.serverOrigin.trim()) {
    try {
      serverOrigin = normalizeServerOrigin(stored.serverOrigin);
    } catch {
      serverOrigin = DEFAULT_SERVER_ORIGIN;
    }
  }

  const apiKey =
    typeof stored?.apiKey === "string" && isValidApiKeyFormat(stored.apiKey)
      ? stored.apiKey.trim()
      : "";

  return { serverOrigin, apiKey };
}

/**
 * Saves validated `serverOrigin` and `apiKey` to `storage.local`.
 */
export async function saveSettings({ serverOrigin, apiKey }) {
  const normalizedOrigin = normalizeServerOrigin(serverOrigin);
  const trimmedKey = String(apiKey ?? "").trim();

  if (trimmedKey && !isValidApiKeyFormat(trimmedKey)) {
    throw new Error("API key must match the gw_live_... format.");
  }

  const api = getExtApi();
  await api.storage.local.set({
    serverOrigin: normalizedOrigin,
    apiKey: trimmedKey,
  });

  return {
    serverOrigin: normalizedOrigin,
    apiKey: trimmedKey,
  };
}

/**
 * Disconnects and wipes all extension settings from `storage.local`.
 */
export async function wipeSettings() {
  const api = getExtApi();
  await api.storage.local.remove(ALLOWED_STORAGE_KEYS);
  await api.storage.local.clear();
}
