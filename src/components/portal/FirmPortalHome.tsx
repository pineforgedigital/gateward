"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useOptionalRecipientLocale } from "@/components/i18n/RecipientLocaleProvider";
import { SecurityDetailsDisclosure } from "@/components/shared/SecurityDetailsDisclosure";
import {
  AlertBanner,
  Badge,
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  InboxIcon,
  Input,
  Select,
  ShieldIcon,
} from "@/components/ui";
import {
  formatRecipientMessage,
  type RecipientLocale,
} from "@/lib/i18n/recipient";
import {
  parsePortalLaunchTarget,
  type PublicFirmPortalData,
} from "@/lib/orgs/portal-shared";
import { formatBytes } from "@/lib/transfers/format";

interface FirmPortalHomeProps {
  readonly portal: PublicFirmPortalData;
  readonly holdingMode?: boolean;
}

const PORTAL_COPY: Record<
  RecipientLocale,
  {
    holdingBody: string;
    privatePortalBadge: string;
    defaultHeadlinePrefix: string;
    defaultDescription: string;
    sendFilesHeading: string;
    sendFilesDescription: string;
    noDropboxesTitle: string;
    noDropboxesDescription: string;
    upToLimit: string;
    questionSingular: string;
    questionPlural: string;
    sendFilesCta: string;
    openLinkHeading: string;
    openLinkDescription: string;
    invalidTargetError: string;
    typeLabel: string;
    typeTransfer: string;
    typeRoom: string;
    targetLabel: string;
    targetPlaceholder: string;
    openLinkCta: string;
    verifyKeysTitle: string;
    verifyKeysSummary: string;
    verifyKeysBody: string;
  }
> = {
  en: {
    holdingBody:
      "This private portal uses direct encrypted invitations. Open the exact link provided by your contact to view files or a note, upload documents, or enter a Client Room.",
    privatePortalBadge: "Private client portal",
    defaultHeadlinePrefix: "Welcome to {orgName}",
    defaultDescription:
      "Share confidential documents with {orgName} or open an invitation link. Everything stays private inside your browser before leaving your device.",
    sendFilesHeading: "Send files securely",
    sendFilesDescription:
      "Choose an intake option below to send files directly to {orgName} without creating an account.",
    noDropboxesTitle: "No public upload links listed",
    noDropboxesDescription:
      "Use a direct invitation link from your contact or open a delivery link below.",
    upToLimit: "Up to {size}",
    questionSingular: "question",
    questionPlural: "questions",
    sendFilesCta: "Send files",
    openLinkHeading: "Open a shared link",
    openLinkDescription:
      "Paste the invitation link or ID sent by your contact to open files or join a Client Room.",
    invalidTargetError:
      "Enter a valid transfer or room ID, /d/<id> or /r/<id> path, or Gateward invitation link.",
    typeLabel: "Type",
    typeTransfer: "Delivery link",
    typeRoom: "Client Room",
    targetLabel: "Invitation link or ID",
    targetPlaceholder: "Paste your invitation link or ID",
    openLinkCta: "Open link",
    verifyKeysTitle: "Verify firm encryption keys (technical)",
    verifyKeysSummary: "X25519 key fingerprints",
    verifyKeysBody:
      "Public key fingerprints protecting inbound uploads to {orgName}. No personal email addresses are exposed.",
  },
  es: {
    holdingBody:
      "Este portal privado utiliza invitaciones cifradas directas. Abre el enlace exacto enviado por tu contacto para ver archivos, subir documentos o entrar en una Sala de Cliente.",
    privatePortalBadge: "Portal privado de clientes",
    defaultHeadlinePrefix: "Bienvenido a {orgName}",
    defaultDescription:
      "Comparte documentos confidenciales con {orgName} o abre un enlace de invitación. Todo se cifra en tu navegador antes de salir de tu dispositivo.",
    sendFilesHeading: "Enviar archivos de forma segura",
    sendFilesDescription:
      "Elige una opción abajo para enviar documentos directamente a {orgName} sin crear una cuenta.",
    noDropboxesTitle: "No hay enlaces públicos de carga listados",
    noDropboxesDescription:
      "Usa un enlace de invitación directo de tu contacto o abre un enlace abajo.",
    upToLimit: "Hasta {size}",
    questionSingular: "pregunta",
    questionPlural: "preguntas",
    sendFilesCta: "Enviar archivos",
    openLinkHeading: "Abrir un enlace compartido",
    openLinkDescription:
      "Pega el enlace o ID de invitación enviado por tu contacto para abrir archivos o entrar en una Sala de Cliente.",
    invalidTargetError:
      "Introduce un ID válido, una ruta /d/<id> o /r/<id>, o un enlace completo de Gateward.",
    typeLabel: "Tipo",
    typeTransfer: "Enlace de entrega",
    typeRoom: "Sala de Cliente",
    targetLabel: "Enlace o ID de invitación",
    targetPlaceholder: "Pega tu enlace o ID de invitación",
    openLinkCta: "Abrir enlace",
    verifyKeysTitle: "Verificar claves de cifrado de la firma (técnico)",
    verifyKeysSummary: "Huellas de clave X25519",
    verifyKeysBody:
      "Huellas de clave pública que protegen las cargas hacia {orgName}. No se exponen correos personales.",
  },
  fr: {
    holdingBody:
      "Ce portail privé utilise des invitations chiffrées directes. Ouvrez le lien exact fourni par votre contact pour consulter des fichiers, déposer des documents ou rejoindre une Salle Client.",
    privatePortalBadge: "Portail client privé",
    defaultHeadlinePrefix: "Bienvenue chez {orgName}",
    defaultDescription:
      "Partagez des documents confidentiels avec {orgName} ou ouvrez un lien d'invitation. Tout reste chiffré dans votre navigateur avant de quitter votre appareil.",
    sendFilesHeading: "Envoyer des fichiers en sécurité",
    sendFilesDescription:
      "Choisissez une option ci-dessous pour envoyer vos documents directement à {orgName} sans créer de compte.",
    noDropboxesTitle: "Aucun lien de dépôt public listé",
    noDropboxesDescription:
      "Utilisez le lien direct de votre contact ou ouvrez un lien de transfert ci-dessous.",
    upToLimit: "Jusqu'à {size}",
    questionSingular: "question",
    questionPlural: "questions",
    sendFilesCta: "Envoyer des fichiers",
    openLinkHeading: "Ouvrir un lien partagé",
    openLinkDescription:
      "Collez le lien ou l'identifiant d'invitation envoyé par votre contact pour ouvrir des fichiers ou rejoindre une Salle Client.",
    invalidTargetError:
      "Saisissez un identifiant valide, un chemin /d/<id> ou /r/<id>, ou un lien d'invitation Gateward.",
    typeLabel: "Type",
    typeTransfer: "Lien de transfert",
    typeRoom: "Salle Client",
    targetLabel: "Lien ou identifiant d'invitation",
    targetPlaceholder: "Collez votre lien ou identifiant",
    openLinkCta: "Ouvrir le lien",
    verifyKeysTitle: "Vérifier les clés de chiffrement (technique)",
    verifyKeysSummary: "Empreintes X25519",
    verifyKeysBody:
      "Empreintes de clés publiques protégeant les envois vers {orgName}. Aucune adresse e-mail personnelle n'est exposée.",
  },
};

export function FirmPortalHome({
  portal,
  holdingMode = false,
}: FirmPortalHomeProps) {
  const localeCtx = useOptionalRecipientLocale();
  const locale = localeCtx?.locale ?? "en";
  const copy = PORTAL_COPY[locale];

  const [launchKind, setLaunchKind] = useState<"transfer" | "room">("transfer");
  const [launchInput, setLaunchInput] = useState("");
  const [launchError, setLaunchError] = useState<string | null>(null);

  if (holdingMode || !portal.portalEnabled) {
    return (
      <Card padding="lg" className="gw-animate-in border-t-2 border-t-accent gw-shadow-hero text-center">
        <CardContent className="space-y-4 py-6">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-accent/20 bg-accent-soft text-accent">
            <ShieldIcon className="h-6 w-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-xl font-semibold tracking-[-0.025em] text-fg">
              {portal.orgName}
            </h1>
            <p className="mx-auto max-w-md text-sm text-fg-secondary">
              {copy.holdingBody}
            </p>
          </div>
          {portal.verifiedHostname && (
            <Badge variant="accent" size="sm">
              {localeCtx
                ? formatRecipientMessage(localeCtx.t.shell.verifiedDomain, {
                    hostname: portal.verifiedHostname,
                  })
                : `Verified domain · ${portal.verifiedHostname}`}
            </Badge>
          )}
        </CardContent>
      </Card>
    );
  }

  function handleLaunchSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLaunchError(null);
    const safeRelativePath = parsePortalLaunchTarget(launchInput, launchKind);
    if (!safeRelativePath) {
      setLaunchError(copy.invalidTargetError);
      return;
    }
    window.location.assign(safeRelativePath);
  }

  return (
    <div className="gw-animate-in space-y-6">
      <Card padding="lg" className="border-t-2 border-t-accent gw-shadow-hero">
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="accent" size="sm" dot>
              {copy.privatePortalBadge}
            </Badge>
            {portal.verifiedHostname && (
              <Badge variant="neutral" size="sm">
                {localeCtx
                  ? formatRecipientMessage(localeCtx.t.shell.verifiedDomain, {
                      hostname: portal.verifiedHostname,
                    })
                  : `Verified domain · ${portal.verifiedHostname}`}
              </Badge>
            )}
          </div>
          <h1 className="font-display text-2xl font-semibold tracking-[-0.025em] text-fg">
            {portal.headline ||
              formatRecipientMessage(copy.defaultHeadlinePrefix, {
                orgName: portal.orgName,
              })}
          </h1>
          <p className="text-sm leading-relaxed text-fg-secondary">
            {portal.description ||
              formatRecipientMessage(copy.defaultDescription, {
                orgName: portal.orgName,
              })}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{copy.sendFilesHeading}</CardTitle>
          <CardDescription>
            {formatRecipientMessage(copy.sendFilesDescription, {
              orgName: portal.orgName,
            })}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {portal.listedDropboxes.length === 0 ? (
            <EmptyState
              icon={<InboxIcon className="h-5 w-5" />}
              title={copy.noDropboxesTitle}
              description={copy.noDropboxesDescription}
            />
          ) : (
            <div className="grid divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface sm:grid-cols-2 sm:divide-y-0">
              {portal.listedDropboxes.map((box, idx) => (
                <div
                  key={box.id}
                  className={`flex flex-col justify-between gap-4 p-4 transition-colors hover:bg-canvas/70 sm:p-5 ${
                    idx < portal.listedDropboxes.length - (portal.listedDropboxes.length % 2 === 0 ? 2 : 1)
                      ? "sm:border-b sm:border-border"
                      : ""
                  } ${idx % 2 === 0 ? "sm:border-r sm:border-border" : ""}`}
                >
                  <div className="space-y-1.5">
                    <h2 className="font-display text-sm font-semibold text-fg">
                      {box.title}
                    </h2>
                    <p className="text-xs tabular-nums text-muted">
                      {formatRecipientMessage(copy.upToLimit, {
                        size: formatBytes(box.maxSizeBytes),
                      })}
                      {box.intakeCount > 0
                        ? ` · ${box.intakeCount} ${
                            box.intakeCount === 1
                              ? copy.questionSingular
                              : copy.questionPlural
                          }`
                        : ""}
                    </p>
                  </div>
                  <div>
                    <Link
                      href={`/u/${box.id}`}
                      className={buttonStyles({
                        variant: "primary",
                        size: "sm",
                        fullWidth: true,
                      })}
                    >
                      {copy.sendFilesCta}
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{copy.openLinkHeading}</CardTitle>
          <CardDescription>{copy.openLinkDescription}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {launchError && (
            <AlertBanner
              variant="danger"
              onDismiss={() => setLaunchError(null)}
            >
              {launchError}
            </AlertBanner>
          )}
          <form
            onSubmit={handleLaunchSubmit}
            className="grid gap-3 sm:grid-cols-4"
          >
            <Select
              id="portal-launch-kind"
              label={copy.typeLabel}
              value={launchKind}
              onChange={(e) =>
                setLaunchKind(e.target.value as "transfer" | "room")
              }
            >
              <option value="transfer">{copy.typeTransfer}</option>
              <option value="room">{copy.typeRoom}</option>
            </Select>

            <Input
              id="portal-launch-target"
              label={copy.targetLabel}
              value={launchInput}
              onChange={(e) => setLaunchInput(e.target.value)}
              placeholder={copy.targetPlaceholder}
              wrapperClassName="sm:col-span-2"
            />

            <div className="flex items-end">
              <Button
                type="submit"
                variant="secondary"
                fullWidth
                disabled={!launchInput.trim()}
              >
                {copy.openLinkCta}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {portal.memberFingerprints.length > 0 && (
        <SecurityDetailsDisclosure
          title={copy.verifyKeysTitle}
          summaryHint={copy.verifyKeysSummary}
        >
          <p className="text-xs text-muted">
            {formatRecipientMessage(copy.verifyKeysBody, {
              orgName: portal.orgName,
            })}
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {portal.memberFingerprints.map((fp, idx) => (
              <div
                key={`${fp.role}-${fp.keyVersion}-${idx}`}
                className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-canvas px-3 py-2 text-xs"
              >
                <Badge variant="neutral" size="sm">
                  {fp.role} · v{fp.keyVersion}
                </Badge>
                <span className="font-mono text-fg">
                  {fp.fingerprintShort}
                </span>
              </div>
            ))}
          </div>
        </SecurityDetailsDisclosure>
      )}
    </div>
  );
}
