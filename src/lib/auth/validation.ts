import { z } from "zod";
import {
  ACCOUNT_KDF_SALT_BYTES,
  AUTH_VERIFIER_BYTES,
  decodeBase64Url,
  X25519_PUBLIC_KEY_BYTES,
} from "@/lib/crypto";

const MIN_WRAPPED_PRIVATE_KEY_BYTES = 40; // 12B IV + encrypted PKCS#8 + 16B tag
const MAX_WRAPPED_PRIVATE_KEY_BYTES = 256;

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email("Enter a valid email address.")
  .max(254);

function personNameSchema(label: string) {
  return z
    .string()
    .trim()
    .min(1, `${label} is required.`)
    .max(80, `${label} must be 80 characters or fewer.`)
    .refine(
      (value) => !/[\u0000-\u001F\u007F]/.test(value),
      `${label} contains invalid characters.`,
    );
}

export const firstNameSchema = personNameSchema("First name");
export const lastNameSchema = personNameSchema("Last name");

export const updateProfileSchema = z.object({
  first_name: firstNameSchema,
  last_name: lastNameSchema,
});

export const signupOtpCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "Enter the 6-digit verification code.");

export const signupVerificationTokenSchema = z
  .string()
  .trim()
  .min(20, "Invalid email verification token.")
  .max(256, "Invalid email verification token.")
  .regex(/^[A-Za-z0-9_-]+$/, "Invalid email verification token.");

function base64UrlByteLengthSchema(
  minBytes: number,
  maxBytes: number,
  label: string,
) {
  return z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/, `${label} must be unpadded Base64URL.`)
    .refine((value) => {
      try {
        const bytes = decodeBase64Url(value);
        return bytes.byteLength >= minBytes && bytes.byteLength <= maxBytes;
      } catch {
        return false;
      }
    }, `${label} decoded length must be ${minBytes}..${maxBytes} bytes.`);
}

export const authVerifierSchema = base64UrlByteLengthSchema(
  AUTH_VERIFIER_BYTES,
  AUTH_VERIFIER_BYTES,
  "auth_verifier",
);

export const kdfSaltSchema = base64UrlByteLengthSchema(
  ACCOUNT_KDF_SALT_BYTES,
  ACCOUNT_KDF_SALT_BYTES,
  "kdf_salt",
);

export const x25519PublicKeySchema = base64UrlByteLengthSchema(
  X25519_PUBLIC_KEY_BYTES,
  X25519_PUBLIC_KEY_BYTES,
  "public_key",
);

export const wrappedPrivateKeySchema = base64UrlByteLengthSchema(
  MIN_WRAPPED_PRIVATE_KEY_BYTES,
  MAX_WRAPPED_PRIVATE_KEY_BYTES,
  "wrapped_private_key",
);

export const recoveryProofSchema = base64UrlByteLengthSchema(
  32,
  32,
  "recovery_proof",
);

export const signupOtpRequestSchema = z.object({
  first_name: firstNameSchema,
  last_name: lastNameSchema,
  email: emailSchema,
});

export const signupOtpVerifySchema = z.object({
  email: emailSchema,
  otp_code: signupOtpCodeSchema,
});

export const signupSchema = z.object({
  email: emailSchema,
  signup_verification_token: signupVerificationTokenSchema,
  org_invite_token: signupVerificationTokenSchema.optional(),
  auth_verifier: authVerifierSchema,
  kdf_salt: kdfSaltSchema,
  public_key: x25519PublicKeySchema,
  encrypted_private_key: wrappedPrivateKeySchema,
  recovery_encrypted_private_key: wrappedPrivateKeySchema,
  tos_accepted: z.literal(true, {
    error:
      "You must accept the Terms of Service, Acceptable Use Policy, and Privacy Policy.",
  }),
});

export const loginSaltSchema = z.object({
  email: emailSchema,
});

export const loginSchema = z.object({
  email: emailSchema,
  auth_verifier: authVerifierSchema,
});

export const recoveryInitSchema = z.object({
  email: emailSchema,
});

export const recoveryCompleteSchema = z.object({
  challenge_id: z.string().uuid(),
  recovery_proof: recoveryProofSchema,
  kdf_salt: kdfSaltSchema,
  auth_verifier: authVerifierSchema,
  encrypted_private_key: wrappedPrivateKeySchema,
});

export const passkeyRegisterVerifySchema = z.object({
  challenge_id: z.string().uuid(),
  label: z.string().trim().max(80).optional(),
  response: z.unknown(),
});

export const passkeyLoginOptionsSchema = z
  .object({
    email: emailSchema.optional(),
  })
  .default({});

export const passkeyLoginVerifySchema = z.object({
  challenge_id: z.string().uuid(),
  response: z.unknown(),
});
