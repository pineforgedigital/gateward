import type {
  ChecklistSlotDefinition,
  DropboxIntakeField,
} from "@/lib/dropboxes/validation";
import type {
  TemplateCategory,
  TemplateTargetKind,
} from "@/lib/templates/validation";

export interface StarterTemplatePreset {
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly category: TemplateCategory;
  readonly target_kind: TemplateTargetKind;
  readonly default_ttl_seconds: number;
  readonly require_pin: boolean;
  readonly burn_after_view: boolean;
  readonly require_attestation?: boolean;
  readonly required_attestation_count?: number;
  readonly watermark_preview?: boolean;
  readonly max_downloads: number | null;
  readonly max_submissions: number | null;
  readonly intake_schema: readonly DropboxIntakeField[];
  readonly checklist_slots: readonly ChecklistSlotDefinition[];
}

export const STARTER_TEMPLATE_PRESETS: readonly StarterTemplatePreset[] = [
  {
    slug: "tax-return-client-intake",
    name: "Tax Return Client Intake",
    description:
      "7-day encrypted tax prep File Request with guided upload slots, PDF/scan format hints, and browser-only auto-rename patterns.",
    category: "tax",
    target_kind: "dropbox",
    default_ttl_seconds: 604_800,
    require_pin: false,
    burn_after_view: false,
    max_downloads: null,
    max_submissions: 10,
    intake_schema: [
      { key: "client_name", label: "Taxpayer or Entity Name", kind: "text", required: true },
      { key: "tax_year", label: "Tax Year", kind: "text", required: true },
      { key: "notes", label: "Additional Preparer Notes", kind: "textarea", required: false },
    ],
    checklist_slots: [
      {
        slot_key: "w2_1099_statements",
        label: "W-2 / 1099 Income Statements",
        description: "Wage, dividend, and contractor tax statements.",
        instructions:
          "Upload PDFs or clear mobile scans of all wage and 1099 forms (front and back).",
        accepted_extensions: ["pdf", "jpg", "jpeg", "png"],
        strict_extensions: false,
        rename_pattern: "{date}_{slot}_{orig}",
        required: true,
      },
      {
        slot_key: "schedule_k1_packets",
        label: "Schedule K-1 Packets",
        description: "Partnership, S-Corp, or trust Schedule K-1 schedules if applicable.",
        instructions:
          "Include all pages and supplemental state K-1 worksheets as PDFs.",
        accepted_extensions: ["pdf"],
        strict_extensions: false,
        rename_pattern: "{date}_{slot}_{orig}",
        required: false,
      },
      {
        slot_key: "signed_engagement_letter",
        label: "Signed Engagement Letter",
        description: "Countersigned tax engagement agreement for the current filing year.",
        instructions: "Upload the countersigned engagement letter as a single PDF.",
        accepted_extensions: ["pdf"],
        strict_extensions: true,
        rename_pattern: "{date}_{slot}_{index}",
        required: true,
      },
    ],
  },
  {
    slug: "new-legal-matter-intake",
    name: "New Legal Matter Intake",
    description:
      "7-day client intake File Request for retainers, government ID verification, and case exhibits with structured slot naming.",
    category: "legal",
    target_kind: "dropbox",
    default_ttl_seconds: 604_800,
    require_pin: false,
    burn_after_view: false,
    max_downloads: null,
    max_submissions: 15,
    intake_schema: [
      { key: "client_full_name", label: "Client or Entity Name", kind: "text", required: true },
      { key: "matter_reference", label: "Matter Reference or Opposing Party", kind: "text", required: true },
      { key: "intake_summary", label: "Brief Matter Summary", kind: "textarea", required: false },
    ],
    checklist_slots: [
      {
        slot_key: "signed_retainer",
        label: "Signed Retainer / Engagement Agreement",
        description: "Executed legal engagement agreement.",
        instructions: "Upload the signed engagement agreement as a PDF.",
        accepted_extensions: ["pdf"],
        strict_extensions: true,
        rename_pattern: "{matter}_{slot}_{date}",
        required: true,
      },
      {
        slot_key: "government_photo_id",
        label: "Government Photo ID",
        description: "Driver's license, passport, or state identification.",
        instructions:
          "Upload a clear color scan or photo of a valid government-issued ID.",
        accepted_extensions: ["pdf", "jpg", "jpeg", "png"],
        strict_extensions: false,
        rename_pattern: "{matter}_{slot}_{index}",
        required: true,
      },
      {
        slot_key: "supporting_exhibits",
        label: "Supporting Case Exhibits",
        description: "Contracts, notices, or relevant correspondence.",
        instructions:
          "Bundle relevant contracts, notices, or correspondence (up to 50 files).",
        accepted_extensions: ["pdf", "docx", "png", "jpg"],
        strict_extensions: false,
        rename_pattern: "{matter}_{slot}_{index}_{orig}",
        required: false,
      },
    ],
  },
  {
    slug: "agency-credential-handoff",
    name: "Agency Credential Transfer",
    description:
      "Single-view Delete after viewing link for .env files, API keys, and hosting credentials with passcode lock and watermarked preview.",
    category: "general",
    target_kind: "transfer",
    default_ttl_seconds: 86_400,
    require_pin: true,
    burn_after_view: true,
    watermark_preview: true,
    max_downloads: 1,
    max_submissions: null,
    intake_schema: [],
    checklist_slots: [],
  },
  {
    slug: "vendor-onboarding",
    name: "Vendor Onboarding Intake",
    description:
      "7-day encrypted intake File Request collecting W-9, Certificate of Insurance, and SOC 2 compliance packets with strict PDF checks.",
    category: "vendor",
    target_kind: "dropbox",
    default_ttl_seconds: 604_800,
    require_pin: false,
    burn_after_view: false,
    max_downloads: null,
    max_submissions: 5,
    intake_schema: [
      { key: "company_name", label: "Vendor Legal Name", kind: "text", required: true },
      { key: "billing_contact", label: "Billing Contact Email", kind: "text", required: true },
      { key: "compliance_scope", label: "SOC 2 / Insurance Notes", kind: "textarea", required: false },
    ],
    checklist_slots: [
      {
        slot_key: "irs_form_w9",
        label: "Completed IRS Form W-9",
        description: "Signed and dated current-year Form W-9.",
        instructions: "Upload the signed Form W-9 as a single PDF.",
        accepted_extensions: ["pdf"],
        strict_extensions: true,
        rename_pattern: "{date}_{slot}_{orig}",
        required: true,
      },
      {
        slot_key: "certificate_of_insurance",
        label: "Certificate of Insurance (COI)",
        description: "Active general liability and cyber coverage certificate.",
        instructions: "Upload your current ACORD certificate in PDF format.",
        accepted_extensions: ["pdf"],
        strict_extensions: true,
        rename_pattern: "{date}_{slot}_{orig}",
        required: true,
      },
      {
        slot_key: "soc2_security_packet",
        label: "SOC 2 Report or Security Questionnaire",
        description: "Optional latest Type II report or vendor security attestation.",
        instructions: "Attach your latest audit report or completed SIG/CAIQ PDF.",
        accepted_extensions: ["pdf", "xlsx"],
        strict_extensions: false,
        rename_pattern: "{date}_{slot}_{orig}",
        required: false,
      },
    ],
  },
  {
    slug: "ma-due-diligence",
    name: "M&A Due Diligence Room",
    description:
      "Passcode-protected 7-day bi-directional Client Room for deal counsel and diligence reviewers.",
    category: "legal",
    target_kind: "room",
    default_ttl_seconds: 604_800,
    require_pin: true,
    burn_after_view: false,
    max_downloads: null,
    max_submissions: null,
    intake_schema: [],
    checklist_slots: [],
  },
];
