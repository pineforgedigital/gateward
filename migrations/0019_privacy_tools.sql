-- M18: In-Browser Privacy Tools (Watermarked RAM Previews & Org Enforcement)

ALTER TABLE transfers
  ADD COLUMN IF NOT EXISTS watermark_preview BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE request_templates
  ADD COLUMN IF NOT EXISTS watermark_preview BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE org_policies
  ADD COLUMN IF NOT EXISTS enforce_watermark_preview BOOLEAN NOT NULL DEFAULT FALSE;
