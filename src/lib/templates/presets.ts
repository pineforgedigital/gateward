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
  readonly max_downloads: number | null;
  readonly max_submissions: number | null;
  readonly intake_schema: readonly DropboxIntakeField[];
  readonly checklist_slots: readonly ChecklistSlotDefinition[];
}

export const STARTER_TEMPLATE_PRESETS: readonly StarterTemplatePreset[] = [
  {
    slug: "q4-tax-package",
    name: "Q4 Tax Package",
    description:
      "7-day encrypted client dropbox requesting structured taxpayer entity details and W-2/K-1 document slots.",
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
        description: "Upload PDFs or clear mobile scans of all wage and 1099 forms.",
        required: true,
      },
      {
        slot_key: "schedule_k1_packets",
        label: "Schedule K-1 Packets",
        description: "Partnership, S-Corp, or trust Schedule K-1 schedules if applicable.",
        required: true,
      },
      {
        slot_key: "signed_engagement_letter",
        label: "Signed Engagement Letter",
        description: "Countersigned tax engagement agreement for the current filing year.",
        required: true,
      },
    ],
  },
  {
    slug: "ma-due-diligence",
    name: "M&A Due Diligence Room",
    description:
      "PIN-protected 7-day bi-directional Exchange Room for deal counsel and diligence reviewers.",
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
  {
    slug: "vendor-onboarding",
    name: "Vendor Onboarding Intake",
    description:
      "7-day encrypted intake dropbox collecting W-9, Certificate of Insurance, and security compliance packets.",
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
        required: true,
      },
      {
        slot_key: "certificate_of_insurance",
        label: "Certificate of Insurance (COI)",
        description: "Active general liability and cyber coverage certificate.",
        required: true,
      },
      {
        slot_key: "soc2_security_packet",
        label: "SOC 2 Report or Security Questionnaire",
        description: "Optional latest Type II report or vendor security attestation.",
        required: false,
      },
    ],
  },
  {
    slug: "credential-handoff",
    name: "Sensitive Credential Handoff",
    description:
      "Single-view Burn After Viewing transfer protected by a 2FA PIN with 24-hour expiration.",
    category: "general",
    target_kind: "transfer",
    default_ttl_seconds: 86_400,
    require_pin: true,
    burn_after_view: true,
    max_downloads: 1,
    max_submissions: null,
    intake_schema: [],
    checklist_slots: [],
  },
];
