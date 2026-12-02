import type { AnnouncementLevel } from "@/lib/operator/settings";

interface AnnouncementBannerProps {
  message: string | null;
  level: AnnouncementLevel;
}

const LEVEL_STYLES: Record<AnnouncementLevel, string> = {
  info: "border-b border-accent/25 bg-accent-soft text-accent",
  warning: "border-b border-warning/30 bg-warning-soft text-warning-fg",
  critical: "border-b border-danger/30 bg-danger-soft text-danger-fg",
};

export function AnnouncementBanner({
  message,
  level,
}: AnnouncementBannerProps) {
  const text = message?.trim();
  if (!text) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={`w-full px-4 py-2 text-center text-xs font-medium ${LEVEL_STYLES[level]}`}
    >
      <div className="mx-auto max-w-6xl">{text}</div>
    </div>
  );
}
