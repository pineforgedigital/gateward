import { afterEach, describe, expect, it, vi } from "vitest";
import {
  consumeFragmentKey,
  consumeUrlToken,
  type FragmentWindowLike,
  forgetFragmentKey,
  hasCachedFragmentKey,
  scheduleFragmentKeyEviction,
} from "@/lib/security/fragment-key-cache";

const KEY = "q7Xb3k9_ZtR2mN8vL1pW4yH6cJ0aE5sD-uFgKiOoPlA";

function createFakeWindow(href: string) {
  const url = new URL(href);
  const historyState = { __NA: true };
  const replaceState = vi.fn(
    (_data: unknown, _unused: string, next?: string | null) => {
      if (next) {
        const nextUrl = new URL(next, url);
        url.pathname = nextUrl.pathname;
        url.search = nextUrl.search;
        url.hash = nextUrl.hash;
      }
    },
  );
  const win: FragmentWindowLike = {
    location: {
      get hash() {
        return url.hash;
      },
      get pathname() {
        return url.pathname;
      },
      get search() {
        return url.search;
      },
    },
    history: {
      get state() {
        return historyState;
      },
      replaceState,
    },
  };
  return { win, url, replaceState, historyState };
}

/**
 * Mirrors the RevealTransferClient effect: consume on mount, register pagehide,
 * schedule a deferred eviction on cleanup.
 */
function mountEffect(scope: string, win: FragmentWindowLike) {
  const key = consumeFragmentKey(scope, win);
  const cleanup = () => scheduleFragmentKeyEviction(scope);
  return { key, cleanup };
}

describe("fragment key cache (React Strict Mode safety)", () => {
  afterEach(() => {
    vi.useRealTimers();
    forgetFragmentKey("transfer:abc");
    forgetFragmentKey("room:xyz");
    forgetFragmentKey("auth:password-reset");
    forgetFragmentKey("auth:verify-email");
  });

  it("recovers the key on a Strict Mode double-mount after the hash is scrubbed", () => {
    vi.useFakeTimers();
    const { win, url, replaceState, historyState } = createFakeWindow(
      `http://localhost:3000/d/abc?x=1#${KEY}`,
    );

    // Mount #1: reads and scrubs the fragment.
    const first = mountEffect("transfer:abc", win);
    expect(first.key).toBe(KEY);
    expect(url.hash).toBe("");
    expect(url.pathname + url.search).toBe("/d/abc?x=1");
    expect(replaceState).toHaveBeenCalledWith(historyState, "", "/d/abc?x=1");

    // Strict Mode simulated unmount, then synchronous remount in the same commit.
    first.cleanup();
    const second = mountEffect("transfer:abc", win);
    expect(second.key).toBe(KEY);
    expect(replaceState).toHaveBeenCalledTimes(1);

    // The pending eviction from the simulated unmount was cancelled by the remount.
    vi.runAllTimers();
    expect(hasCachedFragmentKey("transfer:abc")).toBe(true);
  });

  it("evicts the key after a real (clean) unmount", () => {
    vi.useFakeTimers();
    const { win } = createFakeWindow(`http://localhost:3000/d/abc#${KEY}`);

    const mounted = mountEffect("transfer:abc", win);
    expect(mounted.key).toBe(KEY);
    mounted.cleanup();
    vi.runAllTimers();

    expect(hasCachedFragmentKey("transfer:abc")).toBe(false);
    expect(consumeFragmentKey("transfer:abc", win)).toBe("");
  });

  it("clears the key synchronously on pagehide", () => {
    const { win } = createFakeWindow(`http://localhost:3000/d/abc#${KEY}`);
    expect(consumeFragmentKey("transfer:abc", win)).toBe(KEY);

    forgetFragmentKey("transfer:abc");

    expect(hasCachedFragmentKey("transfer:abc")).toBe(false);
    expect(consumeFragmentKey("transfer:abc", win)).toBe("");
  });

  it("isolates keys by scope and prefers a fresh hash over the cache", () => {
    const transfer = createFakeWindow(`http://localhost:3000/d/abc#${KEY}`);
    expect(consumeFragmentKey("transfer:abc", transfer.win)).toBe(KEY);

    const room = createFakeWindow("http://localhost:3000/r/xyz");
    expect(consumeFragmentKey("room:xyz", room.win)).toBe("");
    expect(room.replaceState).not.toHaveBeenCalled();

    const fresh = createFakeWindow("http://localhost:3000/d/abc#newKey123");
    expect(consumeFragmentKey("transfer:abc", fresh.win)).toBe("newKey123");
  });

  it("does not call replaceState when there is no fragment", () => {
    const { win, replaceState } = createFakeWindow("http://localhost:3000/d/abc");
    expect(consumeFragmentKey("transfer:abc", win)).toBe("");
    expect(replaceState).not.toHaveBeenCalled();
  });

  it("recovers query tokens across Strict Mode double-mount on /reset-password", () => {
    vi.useFakeTimers();
    const { win, url, replaceState, historyState } = createFakeWindow(
      "http://localhost:3000/reset-password?token=rst_abc123",
    );

    // Mount #1: consumes ?token=, preserves in RAM, and scrubs URL to /reset-password.
    const first = consumeUrlToken(
      "auth:password-reset",
      { queryParam: "token", cleanPath: "/reset-password" },
      win,
    );
    expect(first).toBe("rst_abc123");
    expect(url.pathname).toBe("/reset-password");
    expect(url.search).toBe("");
    expect(url.hash).toBe("");
    expect(replaceState).toHaveBeenCalledWith(
      historyState,
      "",
      "/reset-password",
    );

    // Simulated Strict Mode unmount + immediate remount.
    scheduleFragmentKeyEviction("auth:password-reset");
    const second = consumeUrlToken(
      "auth:password-reset",
      { queryParam: "token", cleanPath: "/reset-password" },
      win,
    );
    expect(second).toBe("rst_abc123");
    expect(replaceState).toHaveBeenCalledTimes(1);

    vi.runAllTimers();
    expect(hasCachedFragmentKey("auth:password-reset")).toBe(true);
  });

  it("prefers #fragment over ?token= and scrubs both to cleanPath", () => {
    const { win, url } = createFakeWindow(
      "http://localhost:3000/verify-email?token=queryTok#hashTok",
    );
    const resolved = consumeUrlToken(
      "auth:verify-email",
      { queryParam: "token", cleanPath: "/verify-email" },
      win,
    );
    expect(resolved).toBe("hashTok");
    expect(url.search).toBe("");
    expect(url.hash).toBe("");
    expect(url.pathname).toBe("/verify-email");
  });

  it("evicts auth URL tokens on real unmount and pagehide", () => {
    vi.useFakeTimers();
    const { win } = createFakeWindow(
      "http://localhost:3000/reset-password?token=rst_evict",
    );

    expect(
      consumeUrlToken(
        "auth:password-reset",
        { queryParam: "token", cleanPath: "/reset-password" },
        win,
      ),
    ).toBe("rst_evict");

    scheduleFragmentKeyEviction("auth:password-reset");
    vi.runAllTimers();
    expect(hasCachedFragmentKey("auth:password-reset")).toBe(false);
    expect(
      consumeUrlToken(
        "auth:password-reset",
        { queryParam: "token", cleanPath: "/reset-password" },
        win,
      ),
    ).toBe("");

    const secondWin = createFakeWindow(
      "http://localhost:3000/verify-email#vfy_pagehide",
    );
    expect(
      consumeUrlToken(
        "auth:verify-email",
        { queryParam: "token", cleanPath: "/verify-email" },
        secondWin.win,
      ),
    ).toBe("vfy_pagehide");
    forgetFragmentKey("auth:verify-email");
    expect(hasCachedFragmentKey("auth:verify-email")).toBe(false);
  });
});
