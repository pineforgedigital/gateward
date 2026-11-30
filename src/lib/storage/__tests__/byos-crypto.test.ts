import { describe, expect, it } from "vitest";
import {
  decryptByosCredential,
  encryptByosCredential,
  maskAccessKeyId,
} from "@/lib/storage/byos-crypto";

const ORG_ID = "cccccccc-dddd-4eee-8fff-111111111111";
const OTHER_ORG_ID = "dddddddd-eeee-4fff-8aaa-222222222222";
const TEST_ENV = {
  NODE_ENV: "production",
  NEXT_PUBLIC_APP_URL: "https://gateward.dev",
  BYOS_CREDENTIAL_ENCRYPTION_KEY:
    "test-byos-master-key-material-000000000000000000000000",
};

describe("Envelope-encrypted BYOS S3/R2 credentials", () => {
  it("encrypts and decrypts access_key_id and secret_access_key bound to org + field AAD", async () => {
    const encKey = await encryptByosCredential(
      ORG_ID,
      "access_key_id",
      "AKIAEXAMPLE12345678",
      TEST_ENV,
    );
    const encSecret = await encryptByosCredential(
      ORG_ID,
      "secret_access_key",
      "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      TEST_ENV,
    );

    expect(
      await decryptByosCredential(ORG_ID, "access_key_id", encKey, TEST_ENV),
    ).toBe("AKIAEXAMPLE12345678");
    expect(
      await decryptByosCredential(
        ORG_ID,
        "secret_access_key",
        encSecret,
        TEST_ENV,
      ),
    ).toBe("wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY");

    // Cross-org and cross-field AAD mismatch fails AES-GCM authentication
    await expect(
      decryptByosCredential(OTHER_ORG_ID, "access_key_id", encKey, TEST_ENV),
    ).rejects.toThrow();
    await expect(
      decryptByosCredential(ORG_ID, "secret_access_key", encKey, TEST_ENV),
    ).rejects.toThrow();

    // Tampering ciphertext fails authentication
    const tampered = new Uint8Array(encSecret);
    const lastIdx = tampered.byteLength - 1;
    tampered[lastIdx] = (tampered[lastIdx] ?? 0) ^ 0xff;
    await expect(
      decryptByosCredential(ORG_ID, "secret_access_key", tampered, TEST_ENV),
    ).rejects.toThrow();
  });

  it("masks access key IDs and fails closed in production when BYOS key is unset", async () => {
    expect(maskAccessKeyId("AKIA12345678ABCD")).toBe("****ABCD");
    expect(maskAccessKeyId("tiny")).toBe("****");

    await expect(
      encryptByosCredential(ORG_ID, "access_key_id", "AKIAEXAMPLE12345678", {
        NODE_ENV: "production",
        NEXT_PUBLIC_APP_URL: "https://gateward.dev",
      }),
    ).rejects.toThrow(/BYOS_CREDENTIAL_ENCRYPTION_KEY/);
  });

  it("supports zero-downtime BYOS key rotation via BYOS_CREDENTIAL_ENCRYPTION_KEY_PREVIOUS decrypt fallback", async () => {
    const oldCiphertext = await encryptByosCredential(
      ORG_ID,
      "secret_access_key",
      "rotated-secret-value-123",
      TEST_ENV,
    );

    const rotatedEnv = {
      NODE_ENV: "production",
      NEXT_PUBLIC_APP_URL: "https://gateward.dev",
      BYOS_CREDENTIAL_ENCRYPTION_KEY:
        "new-byos-master-key-material-11111111111111111111111111",
      BYOS_CREDENTIAL_ENCRYPTION_KEY_PREVIOUS:
        TEST_ENV.BYOS_CREDENTIAL_ENCRYPTION_KEY,
    };

    expect(
      await decryptByosCredential(
        ORG_ID,
        "secret_access_key",
        oldCiphertext,
        rotatedEnv,
      ),
    ).toBe("rotated-secret-value-123");

    const newCiphertext = await encryptByosCredential(
      ORG_ID,
      "secret_access_key",
      "fresh-secret-value-456",
      rotatedEnv,
    );
    await expect(
      decryptByosCredential(ORG_ID, "secret_access_key", newCiphertext, TEST_ENV),
    ).rejects.toThrow();
  });
});
