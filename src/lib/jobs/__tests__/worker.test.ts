import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryMock: vi.fn(),
  withTransactionMock: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  query: mocks.queryMock,
  withTransaction: mocks.withTransactionMock,
}));

import { runWithConcurrency } from "@/lib/jobs/handlers";
import {
  completeClaimedJob,
  computeJobBackoffSeconds,
  failClaimedJob,
  heartbeatJobLease,
  sanitizeDeadLetterPayload,
} from "@/lib/jobs/worker";

describe("Postgres SKIP LOCKED background job worker helpers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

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

  it("fences heartbeat, completion, and retry/dead-letter transitions with locked_by", async () => {
    mocks.queryMock.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: "job-1" }] });
    expect(await heartbeatJobLease("job-1", "worker-a")).toBe(true);
    expect(String(mocks.queryMock.mock.calls[0]?.[0])).toContain("AND locked_by = $2");

    // Stale worker whose lease was reclaimed gets rowCount=0 and does not clobber the active job
    mocks.queryMock.mockResolvedValueOnce({ rowCount: 0, rows: [] });
    expect(await completeClaimedJob("job-1", "stale-worker")).toBe(false);
    expect(String(mocks.queryMock.mock.calls[1]?.[0])).toContain(
      "AND status = 'running'",
    );
    expect(String(mocks.queryMock.mock.calls[1]?.[0])).toContain("AND locked_by = $2");

    mocks.queryMock.mockResolvedValueOnce({ rowCount: 0, rows: [] });
    const staleFail = await failClaimedJob({
      job: {
        id: "job-1",
        job_type: "reaper.sweep",
        payload_json: {},
        attempts: 1,
        max_attempts: 5,
      },
      workerId: "stale-worker",
      errorMessage: "boom",
    });
    expect(staleFail.transition).toBe("lease_lost");

    mocks.queryMock.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: "job-1" }] });
    const deadLetterOutcome = await failClaimedJob({
      job: {
        id: "job-1",
        job_type: "reaper.sweep",
        payload_json: {},
        attempts: 5,
        max_attempts: 5,
      },
      workerId: "worker-b",
      errorMessage: "permanent failure",
    });
    expect(deadLetterOutcome.transition).toBe("dead_letter");
  });

  it("runs webhook dispatch items with bounded concurrency without blocking slow peers", async () => {
    let active = 0;
    let maxObserved = 0;

    const results = await runWithConcurrency(
      [1, 2, 3, 4, 5, 6, 7],
      3,
      async (item) => {
        active += 1;
        maxObserved = Math.max(maxObserved, active);
        await new Promise((resolve) => setTimeout(resolve, item === 1 ? 30 : 5));
        active -= 1;
        return item * 2;
      },
    );

    expect(maxObserved).toBeLessThanOrEqual(3);
    expect(results).toEqual([2, 4, 6, 8, 10, 12, 14]);
  });
});
