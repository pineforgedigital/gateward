import { z } from "zod";

export const upsertOrgStorageSchema = z.object({
  endpoint: z
    .string()
    .trim()
    .min(1, "Storage endpoint URL is required.")
    .max(512, "Endpoint URL must be 512 characters or fewer."),
  region: z
    .string()
    .trim()
    .min(1, "Region is required.")
    .max(64, "Region must be 64 characters or fewer.")
    .regex(/^[a-z0-9-]+$/i, "Region contains invalid characters."),
  bucket: z
    .string()
    .trim()
    .min(3, "Bucket name must be at least 3 characters.")
    .max(63, "Bucket name must be 63 characters or fewer.")
    .regex(
      /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/,
      "Bucket name must be a valid DNS-compatible S3/R2 bucket name.",
    ),
  force_path_style: z.boolean().default(true),
  access_key_id: z
    .string()
    .trim()
    .min(1, "Access Key ID is required.")
    .max(256, "Access Key ID is too long."),
  secret_access_key: z
    .string()
    .trim()
    .min(1, "Secret Access Key is required.")
    .max(512, "Secret Access Key is too long."),
  enabled: z.boolean().default(true),
});

export interface MaskedOrgStorageConfig {
  readonly organizationId: string;
  readonly endpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly forcePathStyle: boolean;
  readonly enabled: boolean;
  readonly accessKeyIdPreview: string;
  readonly verifiedAt: string | null;
  readonly updatedAt: string;
}
