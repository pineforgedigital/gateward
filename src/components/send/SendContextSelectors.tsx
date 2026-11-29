"use client";

import { AlertBanner, Select } from "@/components/ui";
import type { RequestTemplateItem } from "@/lib/templates/validation";

interface SendContextSelectorsProps {
  initialTemplates: readonly RequestTemplateItem[];
  matterOptions: readonly { id: string; label: string }[];
  hasMatters: boolean;
  policyClampedNotice: string | null;
  selectedTemplateId: string;
  selectedMatterId: string;
  isSubmitting: boolean;
  onSelectTemplate: (templateId: string) => void;
  onSelectMatter: (matterId: string) => void;
}

export function SendContextSelectors({
  initialTemplates,
  matterOptions,
  hasMatters,
  policyClampedNotice,
  selectedTemplateId,
  selectedMatterId,
  isSubmitting,
  onSelectTemplate,
  onSelectMatter,
}: SendContextSelectorsProps) {
  if (initialTemplates.length === 0 && !hasMatters) {
    return null;
  }

  return (
    <div className="space-y-3 rounded-md border border-border bg-surface-subtle p-4">
      {policyClampedNotice && (
        <AlertBanner variant="info">{policyClampedNotice}</AlertBanner>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {initialTemplates.length > 0 && (
          <Select
            id="send-template-select"
            label="Apply request template (optional)"
            disabled={isSubmitting}
            value={selectedTemplateId}
            onChange={(e) => onSelectTemplate(e.target.value)}
          >
            <option value="">No template (custom settings)</option>
            {initialTemplates.map((tpl) => (
              <option key={tpl.id} value={tpl.id}>
                {tpl.name}
                {tpl.organization_name ? ` (${tpl.organization_name})` : ""}
              </option>
            ))}
          </Select>
        )}

        {hasMatters && (
          <Select
            id="send-matter-select"
            label="File under client matter (optional)"
            disabled={isSubmitting}
            value={selectedMatterId}
            onChange={(e) => onSelectMatter(e.target.value)}
          >
            <option value="">Standalone transfer (no matter)</option>
            {matterOptions.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </Select>
        )}
      </div>
    </div>
  );
}
