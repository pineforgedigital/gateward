import { describe, expect, it } from "vitest";
import {
  parseCliArgs,
  parseDropboxPublicUrl,
  parseTransferMagicUrl,
  parseTtlSeconds,
} from "@/cli/args";

describe("Gateward CLI argument & magic-link parsers", () => {
  it("parses TTL strings and enforces 1h..30d bounds", () => {
    expect(parseTtlSeconds("3600")).toBe(3600);
    expect(parseTtlSeconds("2h")).toBe(7200);
    expect(parseTtlSeconds("24h")).toBe(86_400);
    expect(parseTtlSeconds("7d")).toBe(604_800);
    expect(parseTtlSeconds("30d")).toBe(2_592_000);
    expect(() => parseTtlSeconds("300")).toThrow();
    expect(() => parseTtlSeconds("15m")).toThrow();
    expect(() => parseTtlSeconds("60s")).toThrow();
    expect(() => parseTtlSeconds("31d")).toThrow();
  });

  it("extracts transferUuid and #fragment key locally from magic URLs", () => {
    const parsed = parseTransferMagicUrl(
      "https://gateward.dev/d/11111111-2222-4333-8444-555555555555#AbC_123-xyz",
    );
    expect(parsed.origin).toBe("https://gateward.dev");
    expect(parsed.transferUuid).toBe("11111111-2222-4333-8444-555555555555");
    expect(parsed.fragmentKey).toBe("AbC_123-xyz");

    expect(() =>
      parseTransferMagicUrl(
        "https://gateward.dev/d/11111111-2222-4333-8444-555555555555",
      ),
    ).toThrow();
  });

  it("parses send, receive, and audit verify subcommands cleanly", () => {
    const sendCmd = parseCliArgs([
      "send",
      "secret.txt",
      "key.pem",
      "--burn",
      "--pin",
      "123456",
      "--ttl",
      "2h",
      "--api-key",
      "gw_live_test",
      "--server",
      "http://127.0.0.1:3001",
      "--json",
    ]);
    expect(sendCmd).toEqual({
      kind: "send",
      files: ["secret.txt", "key.pem"],
      burn: true,
      maxDownloads: 1,
      availableAt: null,
      pin: "123456",
      ttlSeconds: 7200,
      apiKey: "gw_live_test",
      serverUrl: "http://127.0.0.1:3001",
      json: true,
      stdin: false,
    });

    const multiBudget = parseCliArgs([
      "send",
      "--stdin",
      "--max-downloads",
      "5",
      "--available-at",
      "2026-12-01T12:00:00Z",
    ]);
    expect(multiBudget).toEqual({
      kind: "send",
      files: [],
      burn: false,
      maxDownloads: 5,
      availableAt: "2026-12-01T12:00:00.000Z",
      pin: null,
      ttlSeconds: 86_400,
      apiKey: null,
      serverUrl: null,
      json: false,
      stdin: true,
    });

    expect(() =>
      parseCliArgs(["send", "--burn", "--max-downloads", "2"]),
    ).toThrow();
    expect(() =>
      parseCliArgs(["send", "--max-downloads", "26"]),
    ).toThrow();

    const receiveCmd = parseCliArgs([
      "receive",
      "http://127.0.0.1:3001/d/11111111-2222-4333-8444-555555555555#Key",
      "--pin",
      "123456",
      "--out",
      "./out",
    ]);
    expect(receiveCmd.kind).toBe("receive");

    const auditCmd = parseCliArgs(["audit", "verify", "./audit.json", "--json"]);
    expect(auditCmd).toEqual({
      kind: "audit_verify",
      filePath: "./audit.json",
      json: true,
    });

    const receiptCmd = parseCliArgs([
      "receipt",
      "verify",
      "./receipt.json",
      "--pubkey",
      "AbCdEf",
      "--json",
    ]);
    expect(receiptCmd).toEqual({
      kind: "receipt_verify",
      filePath: "./receipt.json",
      publicKey: "AbCdEf",
      json: true,
    });
  });

  it("parses dropbox upload, transfers list, and burn subcommands cleanly", () => {
    const dropboxUrl =
      "https://vault.acmecpa.com/u/11111111-2222-4333-8444-555555555555";
    expect(parseDropboxPublicUrl(dropboxUrl)).toEqual({
      origin: "https://vault.acmecpa.com",
      dropboxId: "11111111-2222-4333-8444-555555555555",
    });
    expect(() =>
      parseDropboxPublicUrl("https://gateward.dev/d/11111111-2222-4333-8444-555555555555"),
    ).toThrow();

    const uploadCmd = parseCliArgs([
      "dropbox",
      "upload",
      dropboxUrl,
      "tax-return.pdf",
      "w2.pdf",
      "--intake",
      "client=Acme Corp",
      "--intake",
      "tax_year=2025=Q4",
      "--json",
    ]);
    expect(uploadCmd).toEqual({
      kind: "dropbox_upload",
      url: dropboxUrl,
      files: ["tax-return.pdf", "w2.pdf"],
      intake: { client: "Acme Corp", tax_year: "2025=Q4" },
      json: true,
    });

    expect(() => parseCliArgs(["dropbox", "upload", dropboxUrl])).toThrow();
    expect(() =>
      parseCliArgs(["dropbox", "upload", dropboxUrl, "doc.pdf", "--intake", "badpair"]),
    ).toThrow();

    const listCmd = parseCliArgs([
      "transfers",
      "list",
      "--status",
      "active",
      "--limit",
      "25",
      "--api-key",
      "gw_live_test",
      "--server",
      "http://127.0.0.1:3001",
      "--json",
    ]);
    expect(listCmd).toEqual({
      kind: "transfers_list",
      status: "active",
      limit: 25,
      apiKey: "gw_live_test",
      serverUrl: "http://127.0.0.1:3001",
      json: true,
    });
    expect(() =>
      parseCliArgs(["transfers", "list", "--status", "bogus"]),
    ).toThrow();
    expect(() =>
      parseCliArgs(["transfers", "list", "--limit", "101"]),
    ).toThrow();

    const burnCmd = parseCliArgs([
      "burn",
      "11111111-2222-4333-8444-555555555555",
      "--api-key",
      "gw_live_test",
      "--json",
    ]);
    expect(burnCmd).toEqual({
      kind: "burn",
      transferId: "11111111-2222-4333-8444-555555555555",
      apiKey: "gw_live_test",
      serverUrl: null,
      json: true,
    });
    expect(() => parseCliArgs(["burn", "not-a-uuid"])).toThrow();

    expect(parseCliArgs(["send", "./my-dir", "--burn-after-view"])).toMatchObject({
      kind: "send",
      files: ["./my-dir"],
      burn: true,
    });

    expect(parseCliArgs(["completion", "bash"])).toEqual({
      kind: "completion",
      shell: "bash",
    });
    expect(parseCliArgs(["completion", "powershell"])).toEqual({
      kind: "completion",
      shell: "powershell",
    });
    expect(() => parseCliArgs(["completion", "cmd"])).toThrow();
    expect(() => parseCliArgs(["completion"])).toThrow();

    expect(parseCliArgs(["version"])).toEqual({ kind: "version", json: false });
    expect(parseCliArgs(["--version", "--json"])).toEqual({ kind: "version", json: true });
    expect(parseCliArgs(["-v"])).toEqual({ kind: "version", json: false });
  });
});
