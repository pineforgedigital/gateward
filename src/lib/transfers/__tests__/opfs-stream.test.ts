import { describe, expect, it } from "vitest";
import {
  OPFS_STREAMING_THRESHOLD_BYTES,
  RAM_FALLBACK_MAX_BYTES,
  resolveDownloadStrategy,
} from "@/lib/transfers/opfs-stream";

describe("Cross-Browser OPFS Streaming Strategy & Fallback Rules", () => {
  it("routes secrets and small transfers to RAM, large files to OPFS, and restricted large files to ram_with_warning", () => {
    expect(
      resolveDownloadStrategy({
        totalSizeBytes: 200 * 1024 * 1024,
        opfsAvailable: true,
        isSecret: true,
      }),
    ).toBe("ram");

    expect(
      resolveDownloadStrategy({
        totalSizeBytes: OPFS_STREAMING_THRESHOLD_BYTES - 1,
        opfsAvailable: true,
        isSecret: false,
      }),
    ).toBe("ram");

    expect(
      resolveDownloadStrategy({
        totalSizeBytes: OPFS_STREAMING_THRESHOLD_BYTES,
        opfsAvailable: true,
        isSecret: false,
      }),
    ).toBe("opfs");

    expect(
      resolveDownloadStrategy({
        totalSizeBytes: RAM_FALLBACK_MAX_BYTES,
        opfsAvailable: false,
        isSecret: false,
      }),
    ).toBe("ram");

    expect(
      resolveDownloadStrategy({
        totalSizeBytes: RAM_FALLBACK_MAX_BYTES + 1,
        opfsAvailable: false,
        isSecret: false,
      }),
    ).toBe("ram_with_warning");
  });
});
