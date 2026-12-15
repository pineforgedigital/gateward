export type SentinelNavIconKey =
  | "dashboard"
  | "sliders"
  | "mail"
  | "inbox"
  | "eye"
  | "shield"
  | "users"
  | "key"
  | "building"
  | "folder-lock"
  | "code"
  | "file-check";

export interface SentinelNavItem {
  readonly href: string;
  readonly label: string;
  readonly exact: boolean;
  readonly icon: SentinelNavIconKey;
}

export interface SentinelNavGroup {
  readonly id: string;
  readonly heading: string;
  readonly items: readonly SentinelNavItem[];
}

export const SENTINEL_NAV_GROUPS: readonly SentinelNavGroup[] = [
  {
    id: "command-health",
    heading: "Command & Health",
    items: [
      {
        href: "/operator",
        label: "Overview",
        exact: true,
        icon: "dashboard",
      },
      {
        href: "/operator/controls",
        label: "Site Controls",
        exact: false,
        icon: "sliders",
      },
      {
        href: "/operator/email",
        label: "Email Broadcasts",
        exact: false,
        icon: "mail",
      },
      {
        href: "/operator/feedback",
        label: "Beta Feedback",
        exact: false,
        icon: "inbox",
      },
      {
        href: "/operator/sandbox",
        label: "Sandbox Preview",
        exact: false,
        icon: "eye",
      },
    ],
  },
  {
    id: "safety-threats",
    heading: "Safety & Threats",
    items: [
      {
        href: "/operator/safety",
        label: "Safety & Takedowns",
        exact: false,
        icon: "shield",
      },
    ],
  },
  {
    id: "tenants-resources",
    heading: "Tenants & Resources",
    items: [
      {
        href: "/operator/users",
        label: "Users & Billing",
        exact: false,
        icon: "users",
      },
      {
        href: "/operator/codes",
        label: "Access Codes",
        exact: false,
        icon: "key",
      },
      {
        href: "/operator/orgs",
        label: "Organizations",
        exact: false,
        icon: "building",
      },
      {
        href: "/operator/resources",
        label: "Resources",
        exact: false,
        icon: "folder-lock",
      },
    ],
  },
  {
    id: "operations-audit",
    heading: "Operations & Audit",
    items: [
      {
        href: "/operator/queues",
        label: "Worker & Queues",
        exact: false,
        icon: "code",
      },
      {
        href: "/operator/audit",
        label: "Audit Log",
        exact: false,
        icon: "file-check",
      },
    ],
  },
];

/**
 * Matches a Sentinel navigation or sub-navigation route cleanly using either exact
 * equality or segment-boundary prefix matching.
 */
export function isSentinelRouteActive(
  pathname: string,
  href: string,
  exact: boolean,
): boolean {
  if (exact) {
    return pathname === href;
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}
