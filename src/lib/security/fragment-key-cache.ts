/**
 * Strict-Mode-safe `#fragment` key extraction.
 *
 * Magic-link and room keys live only in the URL hash. We read them into RAM and
 * scrub the address bar with `history.replaceState` so they never linger in
 * history, screenshots, or shoulder-surfing range.
 *
 * In `next dev`, React Strict Mode mounts → unmounts → remounts every client
 * component. If mount #1 scrubs the hash, mount #2 sees an empty fragment and
 * renders "Incomplete link". To survive that, the extracted fragment is parked
 * in a tiny module-level Map (keyed by a scope such as `transfer:<id>`) BEFORE
 * scrubbing. Clean unmounts schedule a deferred eviction (cancelled if the
 * component immediately remounts), and `pagehide` evicts synchronously, so the
 * key never outlives the page.
 *
 * The key never leaves the browser: nothing here touches the network, storage,
 * or logs.
 */

export interface FragmentWindowLike {
  readonly location: {
    readonly hash: string;
    readonly pathname: string;
    readonly search: string;
  };
  readonly history: {
    readonly state: unknown;
    replaceState(data: unknown, unused: string, url?: string | null): void;
  };
}

export interface ConsumeUrlTokenOptions {
  /** Query parameter name to fall back to when `#fragment` is absent. Defaults to `"token"`. */
  readonly queryParam?: string;
  /** Pathname to scrub to via `history.replaceState`. Defaults to `window.location.pathname`. */
  readonly cleanPath?: string;
}

const fragmentKeyCache = new Map<string, string>();
const pendingEvictions = new Map<string, ReturnType<typeof setTimeout>>();

function cancelPendingEviction(scopeId: string): void {
  const timer = pendingEvictions.get(scopeId);
  if (timer !== undefined) {
    clearTimeout(timer);
    pendingEvictions.delete(scopeId);
  }
}

function resolveWindow(win?: FragmentWindowLike): FragmentWindowLike | null {
  if (win) return win;
  if (typeof window === "undefined") return null;
  return window;
}

/**
 * Reads the `#fragment` key for `scopeId`, preserves it in RAM, and scrubs it
 * from the address bar. On a Strict Mode remount (hash already scrubbed) the key
 * is recovered from the in-memory cache. Returns `""` when no key is available.
 */
export function consumeFragmentKey(
  scopeId: string,
  win?: FragmentWindowLike,
): string {
  cancelPendingEviction(scopeId);

  const target = resolveWindow(win);
  if (!target) {
    return fragmentKeyCache.get(scopeId) ?? "";
  }

  const rawHash = target.location.hash;
  const fromHash = rawHash.startsWith("#") ? rawHash.slice(1).trim() : "";

  // Preserve in RAM first so a remount can recover it after the scrub below.
  if (fromHash) {
    fragmentKeyCache.set(scopeId, fromHash);
  }

  if (rawHash) {
    // Keep the framework's history state intact; only the URL changes.
    target.history.replaceState(
      target.history.state,
      "",
      target.location.pathname + target.location.search,
    );
  }

  return fromHash || (fragmentKeyCache.get(scopeId) ?? "");
}

/**
 * Strict-Mode-safe extraction for auth URL tokens (e.g. password reset, email
 * verification) that may arrive in `#fragment` or as a `?token=` query param.
 * Preserves the token in RAM BEFORE scrubbing both hash and query string.
 */
export function consumeUrlToken(
  scopeId: string,
  options: ConsumeUrlTokenOptions = {},
  win?: FragmentWindowLike,
): string {
  cancelPendingEviction(scopeId);

  const target = resolveWindow(win);
  if (!target) {
    return fragmentKeyCache.get(scopeId) ?? "";
  }

  const queryParam = options.queryParam ?? "token";
  const rawHash = target.location.hash;
  const hashToken = rawHash.startsWith("#") ? rawHash.slice(1).trim() : "";
  const queryToken =
    new URLSearchParams(target.location.search).get(queryParam)?.trim() ?? "";
  const resolved = hashToken || queryToken;

  // Preserve in RAM first so a Strict Mode remount recovers it after scrubbing.
  if (resolved) {
    fragmentKeyCache.set(scopeId, resolved);
  }

  if (target.location.hash || target.location.search) {
    const cleanPath = options.cleanPath ?? target.location.pathname;
    target.history.replaceState(target.history.state, "", cleanPath);
  }

  return resolved || (fragmentKeyCache.get(scopeId) ?? "");
}

/**
 * Defers eviction to the next macrotask. A Strict Mode remount runs
 * synchronously within the same commit and cancels this via
 * `consumeFragmentKey`, while a real unmount lets it fire.
 */
export function scheduleFragmentKeyEviction(scopeId: string): void {
  cancelPendingEviction(scopeId);
  const timer = setTimeout(() => {
    pendingEvictions.delete(scopeId);
    fragmentKeyCache.delete(scopeId);
  }, 0);
  pendingEvictions.set(scopeId, timer);
}

/** Synchronously drops the cached key (use on `pagehide`). */
export function forgetFragmentKey(scopeId: string): void {
  cancelPendingEviction(scopeId);
  fragmentKeyCache.delete(scopeId);
}

/** Test-only visibility into whether a scope still holds a cached key. */
export function hasCachedFragmentKey(scopeId: string): boolean {
  return fragmentKeyCache.has(scopeId);
}
