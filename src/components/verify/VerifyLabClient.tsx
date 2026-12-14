"use client";

import { Badge, Tabs, type TabItem } from "@/components/ui";
import { AuditChainVerifierTab } from "@/components/verify/AuditChainVerifierTab";
import { CipherInspectorTab } from "@/components/verify/CipherInspectorTab";
import { CompliancePackVerifierTab } from "@/components/verify/CompliancePackVerifierTab";
import { ReceiptVerifierTab } from "@/components/verify/ReceiptVerifierTab";
import { ShamirQuorumDemoTab } from "@/components/verify/ShamirQuorumDemoTab";

const LAB_TABS: readonly TabItem[] = [
  {
    id: "cipher",
    label: "AES-256-GCM Inspector",
    badge: (
      <Badge variant="neutral" size="sm">
        01
      </Badge>
    ),
    content: <CipherInspectorTab />,
  },
  {
    id: "audit",
    label: "Audit Hash-Chain Verifier",
    badge: (
      <Badge variant="neutral" size="sm">
        02
      </Badge>
    ),
    content: <AuditChainVerifierTab />,
  },
  {
    id: "receipt",
    label: "Ed25519 Receipt Verifier",
    badge: (
      <Badge variant="neutral" size="sm">
        03
      </Badge>
    ),
    content: <ReceiptVerifierTab />,
  },
  {
    id: "shamir",
    label: "GF(256) Shamir Quorum Demo",
    badge: (
      <Badge variant="neutral" size="sm">
        04
      </Badge>
    ),
    content: <ShamirQuorumDemoTab />,
  },
  {
    id: "compliance",
    label: "Compliance Pack Verifier",
    badge: (
      <Badge variant="neutral" size="sm">
        05
      </Badge>
    ),
    content: <CompliancePackVerifierTab />,
  },
];

export function VerifyLabClient() {
  return (
    <Tabs
      ariaLabel="Cryptographic verification tools"
      defaultValue="cipher"
      wrap
      items={LAB_TABS}
    />
  );
}
