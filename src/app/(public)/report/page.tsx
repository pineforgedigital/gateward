import type { Metadata } from "next";
import { buildPublicMetadata } from "@/lib/seo/metadata";
import { ReportAbuseHub } from "@/components/abuse/ReportAbuseHub";
import { abuseTargetKindSchema, abuseUuidSchema } from "@/lib/abuse/validation";
import { isRecipientLocale } from "@/lib/i18n/recipient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = buildPublicMetadata({
  path: "/report",
  title: "Report Abuse | Gateward",
  description:
    "Report a suspicious or abusive Gateward link without exposing decryption keys or revealing link existence.",
  ogDescription:
    "Submit a metadata-only trust and safety report for a Gateward transfer, File Request, or Client Room.",
});

export default async function ReportAbusePage(props: {
  searchParams: Promise<{
    lang?: string | string[];
    kind?: string | string[];
    id?: string | string[];
  }>;
}) {
  const sp = await props.searchParams;
  const rawLang = Array.isArray(sp.lang) ? sp.lang[0] : sp.lang;
  const rawKind = Array.isArray(sp.kind) ? sp.kind[0] : sp.kind;
  const rawId = Array.isArray(sp.id) ? sp.id[0] : sp.id;

  const initialLocale =
    rawLang && isRecipientLocale(rawLang.trim().toLowerCase())
      ? rawLang.trim().toLowerCase()
      : undefined;

  const parsedKind = rawKind
    ? abuseTargetKindSchema.safeParse(rawKind.trim().toLowerCase())
    : null;
  const initialTargetKind = parsedKind?.success ? parsedKind.data : undefined;

  const idWithoutFragment = rawId ? rawId.split("#")[0]?.trim() : undefined;
  const parsedId = idWithoutFragment
    ? abuseUuidSchema.safeParse(idWithoutFragment)
    : null;
  const initialTargetId = parsedId?.success ? parsedId.data : undefined;

  return (
    <ReportAbuseHub
      initialLocale={
        initialLocale && isRecipientLocale(initialLocale)
          ? initialLocale
          : undefined
      }
      initialTargetKind={initialTargetKind}
      initialTargetId={initialTargetId}
    />
  );
}
