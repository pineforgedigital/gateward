export const CLI_VERSION = "0.1.0";

export const PROTOCOL_COMPATIBILITY = {
  protocolSpec: "docs/PROTOCOL.md",
  supportedPayloadVersions: [1, 2] as const,
  defaultPayloadVersion: 2 as const,
  cipherSuite: "AES-256-GCM",
  kdf: "HKDF-SHA-256",
  pinKdf: "PBKDF2-SHA-256",
  receiptSignature: "Ed25519",
  webhookSignature: "HMAC-SHA-256",
} as const;

export interface ParsedVersionCommand {
  kind: "version";
  json: boolean;
}

export function getCliVersionInfo() {
  return {
    cli: "gateward",
    version: CLI_VERSION,
    node: process.version,
    ...PROTOCOL_COMPATIBILITY,
  };
}

export function executeVersionCommand(cmd: ParsedVersionCommand): void {
  const info = getCliVersionInfo();
  if (cmd.json) {
    process.stdout.write(`${JSON.stringify(info, null, 2)}\n`);
    return;
  }

  process.stdout.write(
    [
      `gateward v${info.version} (Node ${info.node})`,
      `Protocol spec: ${info.protocolSpec}`,
      `Payload versions: v${info.supportedPayloadVersions.join(", v")} (default v${info.defaultPayloadVersion})`,
      `Crypto primitives: ${info.cipherSuite}, ${info.kdf}, ${info.pinKdf}, ${info.receiptSignature}, ${info.webhookSignature}`,
      "",
    ].join("\n"),
  );
}
