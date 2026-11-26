import type { DropboxIntakeField } from "@/lib/dropboxes/validation";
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
}

export const STARTER_TEMPLATE_PRESETS: readonly StarterTemplatePreset[] = [
  {
    slug: "q4-tax-package",
    name: "Q4 Tax Package",
    description:
      "7-day encrypted client dropbox requesting structured taxpayer entity details and W-2/K-1 uploads.",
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
  },
  {
    slug: "vendor-onboarding",
    name: "Vendor Onboarding Intake",
    description:
      "7-day encrypted intake dropbox collecting W-9, banking, and security compliance packets.",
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
  },
];
