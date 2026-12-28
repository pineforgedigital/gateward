import { describe, expect, it } from "vitest";
import {
  encodeBase64Url,
  WRAPPED_MTK_BYTES,
  X25519_PUBLIC_KEY_BYTES,
} from "@/lib/crypto";
import {
  checklistSlotsArraySchema,
  computeLiveDropboxStatus,
  createDropboxSchema,
  DEFAULT_DROPBOX_MAX_SIZE_BYTES,
  DEFAULT_DROPBOX_MAX_SUBMISSIONS,
  DEFAULT_DROPBOX_TTL_SECONDS,
  dropboxCompleteSchema,
  dropboxInitSchema,
  dropboxIntakeSchema,
  MAX_CHECKLIST_SLOTS,
  parseStoredChecklistSlots,
  parseStoredIntakeSchema,
  reviewChecklistSlotSchema,
  updateDropboxChaseSchema,
} from "@/lib/dropboxes/validation";
import {
  DEFAULT_TTL_SECONDS,
  MAX_TTL_SECONDS,
} from "@/lib/transfers/validation";

describe("Dropbox validation schemas & status", () => {
  it("applies 7-day default and 30-day TTL ceiling on dropbox creation", () => {
    const parsed = createDropboxSchema.parse({ title: "Q4 Tax Docs" });
    expect(parsed.title).toBe("Q4 Tax Docs");
    expect(parsed.max_size_bytes).toBe(DEFAULT_DROPBOX_MAX_SIZE_BYTES);
    expect(parsed.max_submissions).toBe(DEFAULT_DROPBOX_MAX_SUBMISSIONS);
    expect(parsed.ttl_seconds).toBe(DEFAULT_DROPBOX_TTL_SECONDS);
    expect(parsed.allow_partial_submission).toBe(true);
    expect(
      createDropboxSchema.parse({
        title: "Strict Package",
        allow_partial_submission: false,
      }).allow_partial_submission,
    ).toBe(false);

    expect(
      createDropboxSchema.safeParse({
        title: "Too long TTL",
        ttl_seconds: MAX_TTL_SECONDS + 1,
      }).success,
    ).toBe(false);

    expect(createDropboxSchema.safeParse({ title: "   " }).success).toBe(false);
  });

  it("enforces 24h default and 30d max TTL on inbound dropbox init", () => {
    const initParsed = dropboxInitSchema.parse({
      chunk_count: 1,
      total_size_bytes: 1024,
    });
    expect(initParsed.ttl_seconds).toBe(DEFAULT_TTL_SECONDS);

    expect(
      dropboxInitSchema.safeParse({
        chunk_count: 1,
        total_size_bytes: 1024,
        ttl_seconds: MAX_TTL_SECONDS + 1,
      }).success,
    ).toBe(false);

    expect(
      dropboxInitSchema.safeParse({
        chunk_count: 2,
        total_size_bytes: 1024,
      }).success,
    ).toBe(false);
  });

  it("validates dropbox complete payload sizes and live dropbox status", () => {
    const valid = {
      transfer_uuid: "550e8400-e29b-41d4-a716-446655440000",
      ephemeral_public_key: encodeBase64Url(
        new Uint8Array(X25519_PUBLIC_KEY_BYTES).fill(1),
      ),
      wrapped_mtk: encodeBase64Url(new Uint8Array(WRAPPED_MTK_BYTES).fill(2)),
      encrypted_metadata: encodeBase64Url(new Uint8Array(64).fill(3)),
    };
    expect(dropboxCompleteSchema.safeParse(valid).success).toBe(true);

    expect(
      dropboxCompleteSchema.safeParse({
        ...valid,
        wrapped_mtk: encodeBase64Url(new Uint8Array(WRAPPED_MTK_BYTES - 1)),
      }).success,
    ).toBe(false);

    const now = new Date("2026-11-23T18:00:00.000Z");
    expect(
      computeLiveDropboxStatus(
        { status: "active", expiresAt: new Date("2026-11-24T18:00:00.000Z") },
        now,
      ),
    ).toBe("active");
    expect(
      computeLiveDropboxStatus(
        { status: "closed", expiresAt: new Date("2026-11-24T18:00:00.000Z") },
        now,
      ),
    ).toBe("closed");
    expect(
      computeLiveDropboxStatus(
        { status: "active", expiresAt: new Date("2026-11-23T17:00:00.000Z") },
        now,
      ),
    ).toBe("expired");
  });

  it("validates structured intake_schema bounds, unique keys, and DB parsing", () => {
    const validSchema = [
      { key: "company_name", label: "Company Name", kind: "text", required: true },
      { key: "notes", label: "Additional Notes", kind: "textarea", required: false },
    ];
    expect(
      createDropboxSchema.safeParse({
        title: "Intake Dropbox",
        intake_schema: validSchema,
      }).success,
    ).toBe(true);
    expect(parseStoredIntakeSchema(validSchema)).toEqual(validSchema);
    expect(parseStoredIntakeSchema([])).toBeNull();

    // Duplicate key rejected
    expect(
      dropboxIntakeSchema.safeParse([
        { key: "dup_key", label: "One", kind: "text", required: true },
        { key: "dup_key", label: "Two", kind: "text", required: false },
      ]).success,
    ).toBe(false);

    // Over 10 prompts rejected
    const eleven = Array.from({ length: 11 }, (_, i) => ({
      key: `field_${i}`,
      label: `Field ${i}`,
      kind: "text" as const,
      required: false,
    }));
    expect(dropboxIntakeSchema.safeParse(eleven).success).toBe(false);

    // Invalid key rejected
    expect(
      dropboxIntakeSchema.safeParse([
        { key: "bad key!", label: "Label", kind: "text", required: false },
      ]).success,
    ).toBe(false);
  });

  it("validates checklist slots cap, unique keys, max_submissions enforcement, and review notes", () => {
    const validSlots = [
      {
        slot_key: "w2_form",
        label: "W-2 Income Statement",
        description: "Upload PDF or photo",
        required: true,
      },
      {
        slot_key: "signed_letter",
        label: "Signed Engagement Letter",
        required: false,
      },
    ];

    expect(
      createDropboxSchema.safeParse({
        title: "Tax Checklist",
        max_submissions: 2,
        checklist_slots: validSlots,
      }).success,
    ).toBe(true);

    // max_submissions smaller than checklist_slots length is rejected
    expect(
      createDropboxSchema.safeParse({
        title: "Tax Checklist Too Small",
        max_submissions: 1,
        checklist_slots: validSlots,
      }).success,
    ).toBe(false);

    // Duplicate slot_key rejected
    expect(
      checklistSlotsArraySchema.safeParse([
        { slot_key: "same_key", label: "First", required: true },
        { slot_key: "same_key", label: "Second", required: true },
      ]).success,
    ).toBe(false);

    // Over MAX_CHECKLIST_SLOTS (20) rejected
    const tooManySlots = Array.from(
      { length: MAX_CHECKLIST_SLOTS + 1 },
      (_, i) => ({
        slot_key: `slot_${i}`,
        label: `Slot ${i}`,
        required: true,
      }),
    );
    expect(checklistSlotsArraySchema.safeParse(tooManySlots).success).toBe(
      false,
    );

    expect(parseStoredChecklistSlots(validSlots)).toEqual([
      {
        slot_key: "w2_form",
        label: "W-2 Income Statement",
        description: "Upload PDF or photo",
        required: true,
      },
      {
        slot_key: "signed_letter",
        label: "Signed Engagement Letter",
        required: false,
      },
    ]);
    expect(parseStoredChecklistSlots([])).toBeNull();

    expect(
      reviewChecklistSlotSchema.safeParse({
        decision: "replacement_requested",
        review_note: "Page 2 corner was blurry.",
      }).success,
    ).toBe(true);

    // Control characters rejected in review_note
    expect(
      reviewChecklistSlotSchema.safeParse({
        decision: "replacement_requested",
        review_note: "Bad\u0007Note",
      }).success,
    ).toBe(false);
  });

  it("validates smart-intake slot hints, rename patterns, and chase actions", () => {
    const smartSlots = [
      {
        slot_key: "signed_w2",
        label: "Signed W-2",
        instructions: "Upload front and back as a clear PDF.",
        accepted_extensions: [".PDF", "jpg", "pdf"],
        strict_extensions: true,
        rename_pattern: "{matter}_{slot}_{date}_{index}",
        required: true,
      },
    ];

    const created = createDropboxSchema.parse({
      title: "Smart Tax Dropbox",
      ttl_seconds: MAX_TTL_SECONDS,
      rename_pattern: "{dropbox}_{date}_{orig}",
      reminder_email: "client@example.com",
      reminder_offsets_hours: [48, 24, 4],
      checklist_slots: smartSlots,
    });
    expect(created.rename_pattern).toBe("{dropbox}_{date}_{orig}");
    expect(created.reminder_offsets_hours).toEqual([48, 24, 4]);
    expect(created.checklist_slots?.[0]).toEqual({
      slot_key: "signed_w2",
      label: "Signed W-2",
      instructions: "Upload front and back as a clear PDF.",
      accepted_extensions: [".PDF", "jpg", "pdf"],
      strict_extensions: true,
      rename_pattern: "{matter}_{slot}_{date}_{index}",
      required: true,
    });

    expect(parseStoredChecklistSlots(created.checklist_slots)).toEqual([
      {
        slot_key: "signed_w2",
        label: "Signed W-2",
        required: true,
        instructions: "Upload front and back as a clear PDF.",
        accepted_extensions: ["pdf", "jpg"],
        strict_extensions: true,
        rename_pattern: "{matter}_{slot}_{date}_{index}",
      },
    ]);

    // Rejects unsafe rename pattern on slot or dropbox
    expect(
      createDropboxSchema.safeParse({
        title: "Bad Rename Dropbox",
        rename_pattern: "../{unknown}",
      }).success,
    ).toBe(false);

    // Rejects more than 3 reminder checkpoints
    expect(
      createDropboxSchema.safeParse({
        title: "Too Many Checkpoints",
        reminder_offsets_hours: [48, 24, 6, 4],
      }).success,
    ).toBe(false);

    expect(updateDropboxChaseSchema.safeParse({ action: "pause" }).success).toBe(
      true,
    );
    expect(
      updateDropboxChaseSchema.safeParse({ action: "resume" }).success,
    ).toBe(true);
    expect(
      updateDropboxChaseSchema.safeParse({ action: "cancel" }).success,
    ).toBe(true);
    expect(updateDropboxChaseSchema.safeParse({ action: "reset" }).success).toBe(
      false,
    );
  });
});
