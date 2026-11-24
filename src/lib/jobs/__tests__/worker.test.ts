import { describe, expect, it } from "vitest";
import {
  computeJobBackoffSeconds,
  sanitizeDeadLetterPayload,
} from "@/lib/jobs/worker";

describe("Postgres SKIP LOCKED background job worker helpers", () => {
  it("computes bounded exponential backoff delays capped at 3600 seconds", () => {
    expect(computeJobBackoffSeconds(1)).toBe(30);
    expect(computeJobBackoffSeconds(2)).toBe(120);
    expect(computeJobBackoffSeconds(3)).toBe(480);
    expect(computeJobBackoffSeconds(4)).toBe(1920);
    expect(computeJobBackoffSeconds(5)).toBe(3600);
    expect(computeJobBackoffSeconds(10)).toBe(3600);
    expect(computeJobBackoffSeconds(0)).toBe(30);
  });

  it("redacts recipient PII from dead-lettered email.send job payloads", () => {
    const redacted = sanitizeDeadLetterPayload("email.send", {
      to: "alice@example.com",
      subject: "Secret",
      text: "Body",
    });
    expect(redacted).toEqual({ redacted: true });

    const nonPii = sanitizeDeadLetterPayload("reaper.sweep", {
      scope: "full",
    });
    expect(nonPii).toEqual({ scope: "full" });
  });
});
