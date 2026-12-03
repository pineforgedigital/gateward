import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RecipientLocaleProvider } from "@/components/i18n/RecipientLocaleProvider";
import {
  RevealFilesView,
  RevealSecretView,
} from "@/components/reveal/RevealPayloadView";
import { RevealStatusCard } from "@/components/reveal/RevealStatusCard";
import { SendSomethingBackCallout } from "@/components/reveal/SendSomethingBackCallout";
import type {
  TransferBundleMetadata,
  TransferMetadataV1,
} from "@/lib/crypto";
import { RECIPIENT_MESSAGES } from "@/lib/i18n/recipient";
import {
  CONVERSION_SIGNUP_HREF,
  shouldShowPostDownloadConversionHook,
} from "@/lib/transfers/conversion-hook";

const SAMPLE_METADATA: TransferMetadataV1 = {
  version: 1,
  kind: "secret",
  mimeType: "text/plain",
  originalSizeBytes: 24,
  chunkCount: 1,
  chunkSizeBytes: 5 * 1024 * 1024,
};

const SAMPLE_FILES_METADATA: TransferBundleMetadata = {
  version: 2,
  kind: "bundle",
  originalSizeBytes: 128,
  chunkCount: 1,
  chunkSizeBytes: 5 * 1024 * 1024,
  files: [
    {
      name: "quarterly-report.pdf",
      size: 128,
      mimeType: "application/pdf",
      byteOffset: 0,
      byteLength: 128,
    },
  ],
};

describe("Post-Download Send Something Back Conversion Hook", () => {
  it("shows only to unauthenticated recipients on post-reveal or unavailable states", () => {
    expect(
      shouldShowPostDownloadConversionHook({
        isAuthenticated: false,
        stateKind: "revealed_secret",
      }),
    ).toBe(true);
    expect(
      shouldShowPostDownloadConversionHook({
        isAuthenticated: false,
        stateKind: "revealed_files",
      }),
    ).toBe(true);
    expect(
      shouldShowPostDownloadConversionHook({
        isAuthenticated: false,
        stateKind: "unavailable",
      }),
    ).toBe(true);

    for (const stateKind of [
      "initializing",
      "ready",
      "embargoed",
      "missing_key",
      "decrypting",
      "download_interrupted",
      "error",
    ]) {
      expect(
        shouldShowPostDownloadConversionHook({
          isAuthenticated: false,
          stateKind,
        }),
      ).toBe(false);
    }

    for (const stateKind of [
      "revealed_secret",
      "revealed_files",
      "unavailable",
      "ready",
    ]) {
      expect(
        shouldShowPostDownloadConversionHook({
          isAuthenticated: true,
          stateKind,
        }),
      ).toBe(false);
    }
  });

  it("renders a clean /signup link with Crisp Light styling and zero secret/fragment leakage", () => {
    const html = renderToStaticMarkup(createElement(SendSomethingBackCallout));
    const copy = RECIPIENT_MESSAGES.en.reveal.conversionHook;

    expect(html).toContain(copy.heading);
    expect(html).toContain(copy.body);
    expect(html).toContain(copy.cta);
    expect(html).toContain(`href="${CONVERSION_SIGNUP_HREF}"`);
    expect(CONVERSION_SIGNUP_HREF).toBe("/signup");
    expect(CONVERSION_SIGNUP_HREF).not.toContain("#");
    expect(CONVERSION_SIGNUP_HREF).not.toContain("?");
    expect(html).not.toContain("style=");
    expect(html).not.toContain("uppercase");
  });

  it("renders inside RevealStatusCard only for unavailable when showConversionHook is true", () => {
    const copy = RECIPIENT_MESSAGES.en.reveal.conversionHook;

    const shownHtml = renderToStaticMarkup(
      createElement(
        RecipientLocaleProvider,
        null,
        createElement(RevealStatusCard, {
          state: { kind: "unavailable" },
          transferId: "550e8400-e29b-41d4-a716-446655440000",
          showConversionHook: true,
        }),
      ),
    );
    expect(shownHtml).toContain(copy.heading);
    expect(shownHtml).toContain(`href="${CONVERSION_SIGNUP_HREF}"`);

    const hiddenAuthHtml = renderToStaticMarkup(
      createElement(
        RecipientLocaleProvider,
        null,
        createElement(RevealStatusCard, {
          state: { kind: "unavailable" },
          transferId: "550e8400-e29b-41d4-a716-446655440000",
          showConversionHook: false,
        }),
      ),
    );
    expect(hiddenAuthHtml).not.toContain(copy.heading);

    const missingKeyHtml = renderToStaticMarkup(
      createElement(
        RecipientLocaleProvider,
        null,
        createElement(RevealStatusCard, {
          state: { kind: "missing_key" },
          transferId: "550e8400-e29b-41d4-a716-446655440000",
          showConversionHook: false,
        }),
      ),
    );
    expect(missingKeyHtml).not.toContain(copy.heading);
  });

  it("renders inside RevealSecretView and RevealFilesView when showConversionHook is true", () => {
    const copy = RECIPIENT_MESSAGES.en.reveal.conversionHook;

    const secretShownHtml = renderToStaticMarkup(
      createElement(
        RecipientLocaleProvider,
        null,
        createElement(RevealSecretView, {
          transferId: "550e8400-e29b-41d4-a716-446655440000",
          secretText: "super-secret-value",
          metadata: SAMPLE_METADATA,
          burnAfterView: false,
          maxDownloads: 1,
          downloadsRemaining: 0,
          ackConfig: null,
          showConversionHook: true,
        }),
      ),
    );
    expect(secretShownHtml).toContain(copy.heading);
    expect(secretShownHtml).toContain(`href="${CONVERSION_SIGNUP_HREF}"`);

    const secretHiddenHtml = renderToStaticMarkup(
      createElement(
        RecipientLocaleProvider,
        null,
        createElement(RevealSecretView, {
          transferId: "550e8400-e29b-41d4-a716-446655440000",
          secretText: "super-secret-value",
          metadata: SAMPLE_METADATA,
          burnAfterView: false,
          maxDownloads: 1,
          downloadsRemaining: 0,
          ackConfig: null,
          showConversionHook: false,
        }),
      ),
    );
    expect(secretHiddenHtml).not.toContain(copy.heading);

    const filesShownHtml = renderToStaticMarkup(
      createElement(
        RecipientLocaleProvider,
        null,
        createElement(RevealFilesView, {
          transferId: "550e8400-e29b-41d4-a716-446655440000",
          storage: "ram",
          files: SAMPLE_FILES_METADATA.files,
          chunks: null,
          opfsWarning: null,
          metadata: SAMPLE_FILES_METADATA,
          burnAfterView: false,
          maxDownloads: null,
          downloadsRemaining: null,
          ackConfig: null,
          showConversionHook: true,
          onDownloadEntry: () => undefined,
          onDownloadAll: () => undefined,
          onWipeTempStorage: () => undefined,
        }),
      ),
    );
    expect(filesShownHtml).toContain(copy.heading);
    expect(filesShownHtml).toContain(`href="${CONVERSION_SIGNUP_HREF}"`);
  });
});
