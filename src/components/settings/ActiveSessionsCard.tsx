"use client";

import type { ActiveSessionItem } from "@/components/settings/useActiveSessions";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui";
import {
  formatRelativeLastActive,
  formatSessionDeviceLabel,
} from "@/lib/auth/session-display";

interface ActiveSessionsCardProps {
  sessions: readonly ActiveSessionItem[];
  sessionsFetchedAtMs: number;
  loadingSessions: boolean;
  sessionError: string | null;
  onDismissError: () => void;
  sessionStatus: string | null;
  onDismissStatus: () => void;
  busySessionAction: string | null;
  onRevokeSession: (sessionId: string) => void;
  onRevokeOtherSessions: () => void;
}

export function ActiveSessionsCard({
  sessions,
  sessionsFetchedAtMs,
  loadingSessions,
  sessionError,
  onDismissError,
  sessionStatus,
  onDismissStatus,
  busySessionAction,
  onRevokeSession,
  onRevokeOtherSessions,
}: ActiveSessionsCardProps) {
  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-accent">Devices</p>
          <CardTitle>Active sessions</CardTitle>
          <CardDescription>
            Signed-in browsers and CLI clients currently holding an active
            session cookie.
          </CardDescription>
        </div>
        {sessions.length > 1 && (
          <Button
            type="button"
            variant="danger"
            size="sm"
            disabled={busySessionAction !== null}
            onClick={onRevokeOtherSessions}
          >
            {busySessionAction === "revoke-others"
              ? "Signing out..."
              : "Sign out all other devices"}
          </Button>
        )}
      </CardHeader>

      <CardContent className="space-y-4">
        {sessionError && (
          <AlertBanner variant="danger" onDismiss={onDismissError}>
            {sessionError}
          </AlertBanner>
        )}
        {sessionStatus && (
          <AlertBanner variant="success" onDismiss={onDismissStatus}>
            {sessionStatus}
          </AlertBanner>
        )}

        {loadingSessions ? (
          <p className="text-xs text-muted">Loading active sessions...</p>
        ) : (
          <ul className="space-y-2">
            {sessions.map((item) => {
              const device = formatSessionDeviceLabel(item.userAgentFamily);
              const relativeSeen = formatRelativeLastActive(
                item.lastSeenAt,
                sessionsFetchedAtMs,
              );
              return (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-canvas px-4 py-3"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-fg">
                        {device.label}
                      </span>
                      {item.isCurrent && (
                        <Badge variant="accent" size="sm">
                          This device
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted">
                      {relativeSeen}
                      {item.ipHashPrefix ? (
                        <span className="font-mono">
                          {" "}
                          · IP {item.ipHashPrefix}
                        </span>
                      ) : null}
                    </p>
                  </div>
                  {!item.isCurrent && (
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      disabled={busySessionAction !== null}
                      onClick={() => onRevokeSession(item.id)}
                    >
                      Sign out
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
