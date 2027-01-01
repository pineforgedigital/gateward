export const RECIPIENT_LOCALES = ["en", "es", "fr"] as const;
export type RecipientLocale = (typeof RECIPIENT_LOCALES)[number];

export const RECIPIENT_LOCALE_LABELS: Record<RecipientLocale, string> = {
  en: "English",
  es: "Español",
  fr: "Français",
};

export const RECIPIENT_LOCALE_STORAGE_KEY = "gw_recipient_locale";

export type PortalBadgeKey = "delivery" | "upload" | "room" | "portal";

export function isRecipientLocale(value: unknown): value is RecipientLocale {
  return (
    typeof value === "string" &&
    (RECIPIENT_LOCALES as readonly string[]).includes(value)
  );
}

/**
 * Resolves the initial UI locale for unauthenticated guest portals from a
 * stored preference or browser navigator language list, falling back to "en".
 */
export function resolveInitialRecipientLocale(
  storedValue?: string | null,
  navigatorLanguages?: readonly string[] | null,
): RecipientLocale {
  if (storedValue) {
    const normalizedStored = storedValue.trim().toLowerCase();
    if (isRecipientLocale(normalizedStored)) {
      return normalizedStored;
    }
  }

  if (navigatorLanguages) {
    for (const rawLang of navigatorLanguages) {
      if (!rawLang) continue;
      const primarySubtag = rawLang.trim().toLowerCase().split(/[-_]/)[0];
      if (isRecipientLocale(primarySubtag)) {
        return primarySubtag;
      }
    }
  }

  return "en";
}

/**
 * Replaces `{key}` placeholders in a localized template string safely.
 */
export function formatRecipientMessage(
  template: string,
  params?: Record<string, string | number>,
): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
    const val = params[key];
    return val === undefined ? match : String(val);
  });
}

export interface RecipientMessages {
  readonly shell: {
    readonly skipToMain: string;
    readonly trustBanner: string;
    readonly privatePortal: string;
    readonly securedBy: string;
    readonly verifiedDomain: string;
    readonly orgLogoAlt: string;
    readonly orgLogoAltFallback: string;
    readonly encryptedTransferFallback: string;
    readonly footerBrand: string;
    readonly footerRetention: string;
    readonly languageLabel: string;
    readonly reportAbuse: string;
    readonly legalTerms: string;
    readonly legalPrivacy: string;
    readonly legalAcceptableUse: string;
    readonly opensNewTab: string;
    readonly badges: Record<PortalBadgeKey, string>;
  };
  readonly common: {
    readonly openAndView: string;
    readonly show: string;
    readonly hide: string;
    readonly copy: string;
    readonly copied: string;
    readonly copyToClipboard: string;
    readonly cancel: string;
    readonly pause: string;
    readonly resume: string;
    readonly retryRemainingChunks: string;
    readonly download: string;
    readonly saveFile: string;
    readonly saveAllFiles: string;
    readonly safePreview: string;
    readonly scanWithPhone: string;
    readonly takePhotoScan: string;
    readonly takePhotoCamera: string;
    readonly choosePhotosOrFiles: string;
    readonly mobileQuickUploadHint: string;
    readonly howProtected: string;
    readonly technicalDetails: string;
    readonly verificationDetails: string;
    readonly transferId: string;
    readonly uploadPortalId: string;
    readonly roomId: string;
    readonly encryption: string;
  };
  readonly recovery: {
    readonly heading: string;
    readonly description: string;
    readonly copyButton: string;
    readonly copiedButton: string;
    readonly previewToggle: string;
    readonly messages: {
      readonly transferRef: string;
      readonly dropboxRef: string;
      readonly roomRef: string;
      readonly transferMissingKey: string;
      readonly transferUnavailable: string;
      readonly dropboxUnavailable: string;
      readonly roomMissingKey: string;
      readonly roomUnavailable: string;
    };
  };
  readonly progress: {
    readonly offlineBadge: string;
    readonly pausedBadge: string;
    readonly retryingBadge: string;
    readonly slowConnectionBadge: string;
    readonly offlineAlert: string;
    readonly pausedHint: string;
    readonly slowHint: string;
  };
  readonly reveal: {
    readonly gate: {
      readonly splitKeyBadge: string;
      readonly privateDeliveryBadge: string;
      readonly splitKeyHeading: string;
      readonly privateDeliveryHeading: string;
      readonly splitKeySubtitle: string;
      readonly privateDeliverySubtitle: string;
      readonly burnAfterViewTitle: string;
      readonly burnAfterViewBody: string;
      readonly remainingOpensTitle: string;
      readonly remainingOpensSingle: string;
      readonly remainingOpensPlural: string;
      readonly emailLabel: string;
      readonly emailPlaceholder: string;
      readonly sendCode: string;
      readonly resendCode: string;
      readonly sendingCodeLabel: string;
      readonly sendingCodeProgress: string;
      readonly otpCodeLabel: string;
      readonly otpCodePlaceholder: string;
      readonly otpRequiredError: string;
      readonly otpInvalidSingle: string;
      readonly otpInvalidPlural: string;
      readonly pinRequiredHeading: string;
      readonly pinLabel: string;
      readonly pinPlaceholder: string;
      readonly pinErrorSingle: string;
      readonly pinErrorPlural: string;
      readonly opensInBrowserNote: string;
      readonly encryptionSplitKey: string;
      readonly encryptionMagicLink: string;
    };
    readonly status: {
      readonly checkingKey: string;
      readonly incompleteLinkBadge: string;
      readonly missingKeyHeading: string;
      readonly missingKeyBody: string;
      readonly unavailableBadge: string;
      readonly unavailableHeading: string;
      readonly unavailableIntro: string;
      readonly unavailableBulletExpired: string;
      readonly unavailableBulletSingleView: string;
      readonly unavailableBulletClosed: string;
      readonly decryptingBadge: string;
      readonly decryptingHeading: string;
      readonly decryptingHint: string;
      readonly interruptedBadge: string;
      readonly interruptedHeading: string;
      readonly interruptedProgress: string;
      readonly interruptedKeyActive: string;
      readonly failedBadge: string;
      readonly failedHeading: string;
    };
    readonly embargo: {
      readonly badge: string;
      readonly heading: string;
      readonly bodyBeforeDate: string;
      readonly bodyAfterDate: string;
      readonly timeRemaining: string;
    };
    readonly payload: {
      readonly verifiedBadge: string;
      readonly deletedAfterViewing: string;
      readonly finalOpenDeleted: string;
      readonly opensLeft: string;
      readonly privateMessageTitle: string;
      readonly messageSize: string;
      readonly singleFileReady: string;
      readonly multiFilesReady: string;
      readonly opfsSubtitle: string;
      readonly ramSubtitle: string;
      readonly wipeTempStorage: string;
      readonly previewableSuffix: string;
      readonly protectionLabel: string;
      readonly protectionValue: string;
      readonly decryptionLabel: string;
      readonly decryptionValue: string;
      readonly deliveryIdLabel: string;
    };
    readonly ack: {
      readonly sentTitle: string;
      readonly sentBody: string;
      readonly badge: string;
      readonly label: string;
      readonly hint: string;
      readonly placeholder: string;
      readonly encryptingLabel: string;
      readonly submitButton: string;
    };
    readonly attestation: {
      readonly multiSignerBadge: string;
      readonly singleRecordedBadge: string;
      readonly singleRequestedBadge: string;
      readonly tamperProofNote: string;
      readonly digestLabel: string;
      readonly formatLabel: string;
      readonly stepLabel: string;
      readonly unnamedRecipient: string;
      readonly initialsStamp: string;
      readonly signatureStamp: string;
      readonly downloadPdf: string;
      readonly downloadJson: string;
      readonly multiCompleteTitle: string;
      readonly singleCompleteTitle: string;
      readonly recordedSubtitle: string;
      readonly signerNameLabel: string;
      readonly signerNamePlaceholder: string;
      readonly hidePad: string;
      readonly showPad: string;
      readonly submitMulti: string;
      readonly submitSingle: string;
    };
    readonly conversionHook: {
      readonly heading: string;
      readonly body: string;
      readonly cta: string;
    };
  };
  readonly dropbox: {
    readonly pausedBadge: string;
    readonly pausedHeading: string;
    readonly pausedBody: string;
    readonly unavailableBadge: string;
    readonly unavailableHeading: string;
    readonly unavailableIntro: string;
    readonly unavailableBulletExpired: string;
    readonly unavailableBulletLimit: string;
    readonly unavailableBulletClosed: string;
    readonly headerBadge: string;
    readonly quorumBadge: string;
    readonly teamSharedSingle: string;
    readonly teamSharedPlural: string;
    readonly introBeforeLimit: string;
    readonly introAfterLimit: string;
    readonly checklistHeading: string;
    readonly checklistCounts: string;
    readonly checklistSelected: string;
    readonly slotStatusNeeded: string;
    readonly slotStatusUploaded: string;
    readonly slotStatusApproved: string;
    readonly slotStatusReplacement: string;
    readonly slotRequired: string;
    readonly slotOptional: string;
    readonly slotAccepted: string;
    readonly slotAcceptedStrict: string;
    readonly staffNotePrefix: string;
    readonly selectSlot: string;
    readonly selectedForUpload: string;
    readonly uploadReplacement: string;
    readonly takePhoto: string;
    readonly phoneQr: string;
    readonly intakeHeading: string;
    readonly filesForSlot: string;
    readonly selectFilesToEncrypt: string;
    readonly dropzoneCaption: string;
    readonly strictMismatchError: string;
    readonly softMismatchWarning: string;
    readonly overrideFormatMismatch: string;
    readonly autoDeleteNotice: string;
    readonly submitForSlot: string;
    readonly submitGeneral: string;
    readonly encryptingUploading: string;
    readonly encryptionQuorum: string;
    readonly encryptionStandard: string;
    readonly captureForSlotTitle: string;
    readonly captureGeneralTitle: string;
    readonly qrDefaultTitle: string;
    readonly qrDefaultDescription: string;
    readonly deliveredQuorumBadge: string;
    readonly deliveredBadge: string;
    readonly deliveredHeading: string;
    readonly deliveredBodyStandard: string;
    readonly deliveredBodyQuorum: string;
    readonly deliveredRequestLabel: string;
    readonly deliveredRefLabel: string;
    readonly deliveredSlotLabel: string;
    readonly deliveredSlotUploaded: string;
    readonly returnToChecklist: string;
    readonly sendAnotherFile: string;
  };
  readonly room: {
    readonly unavailableBadge: string;
    readonly unavailableHeading: string;
    readonly unavailableBody: string;
    readonly incompleteBadge: string;
    readonly missingKeyHeading: string;
    readonly missingKeyBody: string;
    readonly headerBadge: string;
    readonly pinGateHeading: string;
    readonly openingHeading: string;
    readonly pinGateSubtitle: string;
    readonly openingSubtitle: string;
    readonly pinLabel: string;
    readonly pinPlaceholder: string;
    readonly openingButtonLabel: string;
    readonly enterRoomButton: string;
    readonly encryptionGateValue: string;
    readonly pinVerifiedBadge: string;
    readonly closesAutomatically: string;
    readonly sharedHeading: string;
    readonly emptyItems: string;
    readonly hostBadge: string;
    readonly guestBadge: string;
    readonly fileLabel: string;
    readonly noteLabel: string;
    readonly sendNoteLabel: string;
    readonly sendNotePlaceholder: string;
    readonly sendNoteButton: string;
    readonly shareFileLabel: string;
    readonly uploadFileButton: string;
    readonly encryptionActiveValue: string;
    readonly qrTitle: string;
    readonly qrDescription: string;
    readonly captureTitle: string;
    readonly uploadsPausedBadge: string;
    readonly uploadsPausedBannerTitle: string;
    readonly uploadsPausedBannerBody: string;
    readonly downloadAllAsZip: string;
    readonly zipBuildingLabel: string;
    readonly refreshButton: string;
    readonly refreshingLabel: string;
    readonly sessionExpiredNotice: string;
    readonly enterPinError: string;
    readonly checkingPinProgress: string;
    readonly openingRoomProgress: string;
    readonly decryptingRoomProgress: string;
    readonly initializingUploadProgress: string;
    readonly uploadingFileProgress: string;
    readonly dropzoneCaption: string;
    readonly uploadFilesButton: string;
  };
  readonly abuse: {
    readonly triggerLabel: string;
    readonly modalEyebrow: string;
    readonly modalTitle: string;
    readonly modalDescription: string;
    readonly privacyNotice: string;
    readonly categoryLabel: string;
    readonly categories: {
      readonly phishing: string;
      readonly malware: string;
      readonly harassment: string;
      readonly illegal_content: string;
      readonly spam: string;
      readonly other: string;
    };
    readonly reasonLabel: string;
    readonly reasonPlaceholder: string;
    readonly reasonHint: string;
    readonly submitButton: string;
    readonly submittingLabel: string;
    readonly successTitle: string;
    readonly successBody: string;
    readonly referenceLabel: string;
    readonly closeButton: string;
    readonly validationTooShort: string;
    readonly genericError: string;
    readonly hub: {
      readonly eyebrow: string;
      readonly title: string;
      readonly description: string;
      readonly targetInputLabel: string;
      readonly targetInputPlaceholder: string;
      readonly targetInputHint: string;
      readonly fragmentStrippedNotice: string;
      readonly detectedTypeLabel: string;
      readonly targetKindLabel: string;
      readonly targetKinds: {
        readonly transfer: string;
        readonly dropbox: string;
        readonly room: string;
      };
      readonly invalidTargetError: string;
      readonly submitAnotherButton: string;
      readonly zeroKnowledgeTitle: string;
      readonly zeroKnowledgeBody: string;
      readonly legalFallbackPrefix: string;
      readonly acceptableUseLinkLabel: string;
      readonly legalFallbackMiddle: string;
      readonly legalEmailLinkLabel: string;
      readonly charCount: string;
    };
  };
}

export const RECIPIENT_MESSAGES: Record<RecipientLocale, RecipientMessages> = {
  en: {
    shell: {
      skipToMain: "Skip to main content",
      trustBanner: "Protected end-to-end in your browser · No account needed",
      privatePortal: "Private portal",
      securedBy: "Secured by",
      verifiedDomain: "Verified domain · {hostname}",
      orgLogoAlt: "{orgName} logo",
      orgLogoAltFallback: "Organization logo",
      encryptedTransferFallback: "Encrypted Transfer",
      footerBrand: "Gateward by Pineforge Digital LLC",
      footerRetention: "Protected end-to-end · Automatically deletes on schedule",
      languageLabel: "Portal language",
      reportAbuse: "Report abuse",
      legalTerms: "Terms of Service",
      legalPrivacy: "Privacy Policy",
      legalAcceptableUse: "Acceptable Use Policy",
      opensNewTab: "(opens in a new tab)",
      badges: {
        delivery: "Private delivery",
        upload: "Private file upload",
        room: "Private client room",
        portal: "Firm Portal",
      },
    },
    common: {
      openAndView: "Open & view",
      show: "Show",
      hide: "Hide",
      copy: "Copy",
      copied: "Copied",
      copyToClipboard: "Copy to Clipboard",
      cancel: "Cancel",
      pause: "Pause",
      resume: "Resume",
      retryRemainingChunks: "Retry remaining chunks",
      download: "Download",
      saveFile: "Save file",
      saveAllFiles: "Save all files ({count})",
      safePreview: "Safe preview (nothing saved)",
      scanWithPhone: "Scan with phone",
      takePhotoScan: "Take photo / scan pages",
      takePhotoCamera: "Take photo",
      choosePhotosOrFiles: "Photos or files",
      mobileQuickUploadHint:
        "Attach directly from your phone camera or photo library:",
      howProtected: "How this is protected",
      technicalDetails: "Technical details",
      verificationDetails: "Verification details",
      transferId: "Transfer ID",
      uploadPortalId: "Upload portal ID",
      roomId: "Room ID",
      encryption: "Encryption",
    },
    recovery: {
      heading: "Need a new link from the sender?",
      description:
        "For your privacy, Gateward does not store who sent this link. Copy this ready-to-send note and paste it into your email or chat.",
      copyButton: "Copy request message",
      copiedButton: "Copied message",
      previewToggle: "Preview message text",
      messages: {
        transferRef: " (Transfer ID: {id})",
        dropboxRef: " (Upload request ID: {id})",
        roomRef: " (Room ID: {id})",
        transferMissingKey:
          'Hi, the Gateward link you shared{ref} looks incomplete because the secret key at the end of the URL (after "#") was cut off. Could you please resend the full link (including everything after "#")?',
        transferUnavailable:
          "Hi, this Gateward delivery link{ref} is no longer available (it may have expired or already been opened). Could you please send a fresh link when you have a moment?",
        dropboxUnavailable:
          "Hi, the Gateward upload portal{ref} is no longer accepting files (it may have expired, reached its limit, or been closed). Could you please send a fresh upload link?",
        roomMissingKey:
          'Hi, the Gateward client room link{ref} appears incomplete because the secret key after "#" was cut off. Could you please resend the full room link?',
        roomUnavailable:
          "Hi, this Gateward client room{ref} is no longer available (it may have expired or been closed). Could you please share a new room link?",
      },
    },
    progress: {
      offlineBadge: "Offline: waiting to reconnect",
      pausedBadge: "Paused",
      retryingBadge: "Retrying part {part} ({attempt}/{max})",
      slowConnectionBadge: "Slow connection",
      offlineAlert:
        "Connection lost. Your progress is safely paused in memory and will resume automatically as soon as your network reconnects.",
      pausedHint:
        "Transfer paused. Keep this tab open and click Resume whenever you're ready to finish remaining parts.",
      slowHint:
        "Slow network detected. Large files stay encrypted in your browser while parts finish. Keep this tab open until complete.",
    },
    reveal: {
      gate: {
        splitKeyBadge: "Email delivery with a 6-digit code",
        privateDeliveryBadge: "Private end-to-end delivery",
        splitKeyHeading: "Confirm your email to open.",
        privateDeliveryHeading: "Someone sent you a private message or files.",
        splitKeySubtitle:
          "Confirm your email address below to get a 6-digit code and unlock your delivery right in your browser.",
        privateDeliverySubtitle:
          "Everything opens directly inside your browser. Nothing is downloaded or marked viewed until you click below.",
        burnAfterViewTitle: "Deletes automatically after viewing",
        burnAfterViewBody:
          "This delivery will permanently delete right after you open it.",
        remainingOpensTitle: "Remaining opens",
        remainingOpensSingle:
          "open left before this delivery deletes automatically.",
        remainingOpensPlural: "opens left.",
        emailLabel: "Step 1 · Your email address",
        emailPlaceholder: "Enter your email address",
        sendCode: "Send 6-digit code",
        resendCode: "Resend 6-digit code",
        sendingCodeLabel: "Sending code...",
        sendingCodeProgress: "Sending your verification code...",
        otpCodeLabel: "Step 2 · Enter 6-digit code",
        otpCodePlaceholder: "123456",
        otpRequiredError:
          "Request a 6-digit verification code above before opening.",
        otpInvalidSingle: "Incorrect code. {count} attempt remaining.",
        otpInvalidPlural: "Incorrect code. {count} attempts remaining.",
        pinRequiredHeading: "Access PIN required",
        pinLabel: "Enter access PIN",
        pinPlaceholder: "Enter PIN shared by the sender",
        pinErrorSingle:
          "Incorrect PIN. {count} attempt left before this delivery deletes automatically.",
        pinErrorPlural:
          "Incorrect PIN. {count} attempts left before this delivery deletes automatically.",
        opensInBrowserNote: "Opens strictly inside your browser",
        encryptionSplitKey:
          "End-to-end AES-256-GCM split-key (URL fragment + email code)",
        encryptionMagicLink:
          "End-to-end AES-256-GCM via private URL #fragment key",
      },
      status: {
        checkingKey: "Checking local decryption key...",
        incompleteLinkBadge: "Full link needed",
        missingKeyHeading: "This information can't be opened from this page",
        missingKeyBody:
          "Either this tab was refreshed after the unlock key was cleared from the address bar for your privacy, or your email or messaging app cut off part of the link. Try opening the original link again, or contact the sender for a new link below.",
        unavailableBadge: "Unavailable",
        unavailableHeading: "This information is no longer available",
        unavailableIntro:
          "This delivery can no longer be opened. For your privacy, Gateward permanently removes expired or viewed deliveries and does not reveal why a link closed:",
        unavailableBulletExpired: "Its scheduled expiration time may have passed",
        unavailableBulletSingleView:
          "It may have been a single-view delivery that was already opened",
        unavailableBulletClosed:
          "The sender may have closed or replaced the link",
        decryptingBadge: "Browser-only decryption",
        decryptingHeading: "Opening your files...",
        decryptingHint:
          "Everything is decrypted locally on your device. If your network briefly drops, interrupted parts retry automatically.",
        interruptedBadge: "Connection interrupted",
        interruptedHeading: "Your download paused before finishing",
        interruptedProgress:
          "{completed} of {total} verified parts are already decrypted in memory.",
        interruptedKeyActive: "Your decryption key is still active in this tab.",
        failedBadge: "Decryption failed",
        failedHeading: "Unable to verify or decrypt transfer",
      },
      embargo: {
        badge: "Scheduled delivery · Opens soon",
        heading: "This delivery opens at its scheduled time",
        bodyBeforeDate: "The sender scheduled this delivery to unlock at",
        bodyAfterDate: ". It will open automatically once that time arrives.",
        timeRemaining: "Time remaining until unlock:",
      },
      payload: {
        verifiedBadge: "Verified end-to-end",
        deletedAfterViewing: "Deleted after viewing",
        finalOpenDeleted: "Final open (now deleted)",
        opensLeft: "{remaining} of {max} opens left",
        privateMessageTitle: "Private message",
        messageSize: "Message ({size})",
        singleFileReady: "Your file is ready",
        multiFilesReady: "Your files are ready ({count} files)",
        opfsSubtitle:
          "Total size: {size} · Streamed safely to your browser without holding everything in memory",
        ramSubtitle: "Total size: {size} · Decrypted safely inside your browser",
        wipeTempStorage: "Remove temporary file",
        previewableSuffix: " · {label} previewable",
        protectionLabel: "Protection",
        protectionValue: "AES-256-GCM end-to-end encryption",
        decryptionLabel: "Decryption",
        decryptionValue: "Inside your browser only",
        deliveryIdLabel: "Delivery ID",
      },
      ack: {
        sentTitle: "Private confirmation note sent",
        sentBody:
          "Your reply note was encrypted in your browser and delivered privately to the sender.",
        badge: "Optional private reply",
        label: "Send a private confirmation note",
        hint: "Encrypted in your browser so only the sender can read it.",
        placeholder: "Received cleanly, thank you.",
        encryptingLabel: "Encrypting...",
        submitButton: "Send private note",
      },
      attestation: {
        multiSignerBadge:
          "Signed delivery confirmation ({completed} of {required} signed)",
        singleRecordedBadge: "Signed delivery confirmation recorded",
        singleRequestedBadge: "Signed delivery confirmation requested",
        tamperProofNote: "Tamper-proof confirmation",
        digestLabel: "File digest (SHA-256)",
        formatLabel: "Certificate format",
        stepLabel: "Step {step} of {total}",
        unnamedRecipient: "Unnamed recipient",
        initialsStamp: "Initials stamp",
        signatureStamp: "Signature stamp",
        downloadPdf: "Download PDF receipt",
        downloadJson: "Download JSON",
        multiCompleteTitle: "All {required} delivery confirmations recorded",
        singleCompleteTitle: "Signed delivery confirmation recorded",
        recordedSubtitle:
          "Timestamped confirmation recorded against the unlocked files.",
        signerNameLabel:
          "Signer {next} of {total} name or role (optional)",
        signerNamePlaceholder: "e.g., Jane Doe, Managing Partner",
        hidePad: "Hide visual signature pad",
        showPad: "+ Add visual signature or initials (optional)",
        submitMulti: "Sign confirmation {next} of {total}",
        submitSingle: "Sign & Record Receipt",
      },
      conversionHook: {
        heading: "Need to send something back privately?",
        body: "Create a free Gateward account to send files or passwords encrypted right in your browser. They expire automatically.",
        cta: "Create free link",
      },
    },
    dropbox: {
      pausedBadge: "Temporarily paused",
      pausedHeading: "File request temporarily paused",
      pausedBody:
        "The sender has temporarily paused new uploads to this link. Please check back later or contact the sender.",
      unavailableBadge: "Upload portal unavailable",
      unavailableHeading: "No longer accepting files",
      unavailableIntro:
        "This upload link is no longer active. That usually happens for one of these reasons:",
      unavailableBulletExpired:
        "The request reached its scheduled expiration time.",
      unavailableBulletLimit:
        "The maximum number of submissions was received.",
      unavailableBulletClosed:
        "The sender closed this upload portal manually.",
      headerBadge: "Private upload request",
      quorumBadge:
        "{threshold} of {count} team members must approve before opening",
      teamSharedSingle: "Shared with {count} team member",
      teamSharedPlural: "Shared with {count} team members",
      introBeforeLimit:
        "No account needed. Select files or scan pages below. Everything is protected directly inside your browser before it uploads. Up to",
      introAfterLimit: ".",
      checklistHeading: "Requested documents checklist",
      checklistCounts: "{uploaded} of {total} uploaded · {approved} of {total} approved",
      checklistSelected: "Selected: {label}",
      slotStatusNeeded: "Needed",
      slotStatusUploaded: "Uploaded",
      slotStatusApproved: "Approved",
      slotStatusReplacement: "Replacement requested",
      slotRequired: "Required",
      slotOptional: "Optional",
      slotAccepted: "Accepted: {extensions}",
      slotAcceptedStrict: " (required)",
      staffNotePrefix: "Staff note: {note}",
      selectSlot: "Select slot",
      selectedForUpload: "Selected for upload",
      uploadReplacement: "Upload replacement",
      takePhoto: "Take photo",
      phoneQr: "Phone QR",
      intakeHeading: "Questions from the sender (protected end-to-end)",
      filesForSlot: 'Files for "{label}"',
      selectFilesToEncrypt: "Select or scan files to encrypt",
      dropzoneCaption:
        "Encrypted directly inside your browser before uploading (single file or up to 50 bundled files)",
      strictMismatchError:
        "This document slot requires {extensions} files. Please replace: {files}.",
      softMismatchWarning:
        'Expected {extensions} for "{label}". Selected file(s) may not match: {files}.',
      overrideFormatMismatch: "Upload anyway despite format mismatch",
      autoDeleteNotice: "Files auto-delete 24h after receipt",
      submitForSlot: 'Send files for "{label}"',
      submitGeneral: "Send files securely",
      encryptingUploading: "Encrypting & uploading...",
      encryptionQuorum:
        "X25519 + {threshold}-of-{count} team approval threshold",
      encryptionStandard: "End-to-end X25519 + AES-256-GCM (5 MiB chunks)",
      captureForSlotTitle: 'Capture pages for "{label}"',
      captureGeneralTitle: "Scan or photograph document pages",
      qrDefaultTitle: "Scan with phone",
      qrDefaultDescription: "Scan this QR code with your phone camera.",
      deliveredQuorumBadge:
        "Team approval required ({threshold} of {count})",
      deliveredBadge: "Uploaded privately",
      deliveredHeading: "Files encrypted & delivered",
      deliveredBodyStandard:
        "Your files were protected directly in your browser before upload. Only the authorized recipient can open them.",
      deliveredBodyQuorum:
        "Your files were protected directly in your browser before upload. Only the authorized recipients (once approved) can open them.",
      deliveredRequestLabel: "Upload request",
      deliveredRefLabel: "Delivery reference",
      deliveredSlotLabel: "Checklist item",
      deliveredSlotUploaded: "{label} (Uploaded)",
      returnToChecklist: "Return to document checklist",
      sendAnotherFile: "Send Another File",
    },
    room: {
      unavailableBadge: "Room unavailable",
      unavailableHeading: "This client room is no longer available",
      unavailableBody:
        "This private room has closed. It may have reached its scheduled expiration time or been permanently deleted by the host.",
      incompleteBadge: "Full link needed",
      missingKeyHeading: "This room can't be opened from this page",
      missingKeyBody:
        "Either this tab was refreshed after the unlock key was cleared from the address bar for your privacy, or your email or messaging app cut off part of the link. Try opening the original room link again, or contact the sender for a new link below.",
      headerBadge: "Private client room",
      pinGateHeading: "Enter access PIN to open room",
      openingHeading: "Opening private client room...",
      pinGateSubtitle:
        "Enter the PIN shared by the host to unlock messages and files (5 incorrect attempts close this room).",
      openingSubtitle: "Everything unlocks right inside your browser.",
      pinLabel: "Access PIN",
      pinPlaceholder: "Enter room PIN",
      openingButtonLabel: "Opening room...",
      enterRoomButton: "Enter client room",
      encryptionGateValue:
        "End-to-end AES-256-GCM with browser URL #fragment key",
      pinVerifiedBadge: "PIN verified",
      closesAutomatically: "Closes automatically",
      sharedHeading: "Shared notes & files ({count})",
      emptyItems:
        "No messages or files yet. Send a private note or upload a file below.",
      hostBadge: "Host",
      guestBadge: "Guest",
      fileLabel: "File",
      noteLabel: "Note",
      sendNoteLabel: "Send a private note",
      sendNotePlaceholder: "Write a note...",
      sendNoteButton: "Send note",
      shareFileLabel: "Share a file privately",
      uploadFileButton: "Upload file",
      encryptionActiveValue:
        "End-to-end AES-256-GCM (5 MiB chunks, #fragment key)",
      qrTitle: "Open this Client Room on your phone",
      qrDescription:
        "Scan to jump straight into this encrypted room on your phone camera and scan pages directly.",
      captureTitle: "Scan pages directly into Client Room",
      uploadsPausedBadge: "Read-only",
      uploadsPausedBannerTitle: "New guest uploads are temporarily paused",
      uploadsPausedBannerBody:
        "You can still read existing notes and download shared files, while new uploads and messages are paused by the host.",
      downloadAllAsZip: "Download all files as ZIP",
      zipBuildingLabel: "Building encrypted archive locally...",
      refreshButton: "Refresh",
      refreshingLabel: "Checking...",
      sessionExpiredNotice:
        "Your room session expired or the access PIN changed. Enter the current PIN to reconnect.",
      enterPinError: "Enter the access PIN shared by the room host.",
      checkingPinProgress: "Checking access PIN and opening private room...",
      openingRoomProgress: "Opening private Client Room...",
      decryptingRoomProgress: "Decrypting messages in your browser...",
      initializingUploadProgress: "Preparing encrypted upload ({parts} parts)...",
      uploadingFileProgress:
        "Encrypting & uploading {filename} (part {completed} of {total})...",
      dropzoneCaption:
        "Drop files here or click to attach. Encrypted inside your browser before upload.",
      uploadFilesButton: "Upload {count} files",
    },
    abuse: {
      triggerLabel: "Report abuse",
      modalEyebrow: "Safety report",
      modalTitle: "Report an abusive or malicious link",
      modalDescription:
        "Flag this link for our safety team. Gateward never sees encrypted files or your decryption key, so reports record only the link ID and what you write below.",
      privacyNotice:
        "Do not paste any secret key after \"#\". Any \"#fragment\" key included in a URL is automatically stripped before sending.",
      categoryLabel: "Concern category",
      categories: {
        phishing: "Phishing or impersonation",
        malware: "Malware or harmful files",
        harassment: "Harassment or threats",
        illegal_content: "Illegal or prohibited content",
        spam: "Unsolicited spam",
        other: "Other safety concern",
      },
      reasonLabel: "What happened? (plain text, 10–500 characters)",
      reasonPlaceholder:
        "Briefly explain why this link is abusive or unsafe...",
      reasonHint:
        "Please do not include passwords, personal data, or any decryption key after \"#\".",
      submitButton: "Submit safety report",
      submittingLabel: "Verifying & sending...",
      successTitle: "Safety report received",
      successBody:
        "Thank you. Our safety operators review metadata-only reports promptly and cannot inspect encrypted contents.",
      referenceLabel: "Report reference ID",
      closeButton: "Done",
      validationTooShort:
        "Please enter at least 10 characters explaining the safety concern.",
      genericError: "Unable to submit safety report right now.",
      hub: {
        eyebrow: "Trust & Safety",
        title: "Report an abusive Gateward link",
        description:
          "Submit a safety concern about a transfer, File Request, or Client Room. Reports are processed without inspecting encrypted payloads or revealing whether a link exists.",
        targetInputLabel: "Gateward link or resource ID",
        targetInputPlaceholder:
          "https://gateward.dev/d/550e8400-e29b-41d4-a716-446655440000 or UUID",
        targetInputHint:
          "Paste the full link or UUID. Any secret key after \"#\" is stripped locally in your browser before it is stored in the form.",
        fragmentStrippedNotice:
          "The \"#fragment\" decryption key was removed locally in your browser and will never be transmitted.",
        detectedTypeLabel: "Detected link type: {type}",
        targetKindLabel: "Link type",
        targetKinds: {
          transfer: "Encrypted transfer (/d/)",
          dropbox: "File Request (/u/)",
          room: "Client Room (/r/)",
        },
        invalidTargetError:
          "Please paste a valid Gateward link (/d/, /u/, or /r/) or resource UUID.",
        submitAnotherButton: "Submit another report",
        zeroKnowledgeTitle: "Zero-knowledge reporting boundary",
        zeroKnowledgeBody:
          "Gateward cannot open encrypted files, filenames, or secret messages. Our safety operators review only the resource ID, link type, your category, and the plain-text summary you provide, and take action without confirming link status.",
        legalFallbackPrefix: "Review our ",
        acceptableUseLinkLabel: "Acceptable Use Policy",
        legalFallbackMiddle: " or contact ",
        legalEmailLinkLabel: "our trust & safety team",
        charCount: "{count} / {max}",
      },
    },
  },
  es: {
    shell: {
      skipToMain: "Saltar al contenido principal",
      trustBanner: "Protegido de extremo a extremo en tu navegador · Sin cuenta",
      privatePortal: "Portal privado",
      securedBy: "Protegido por",
      verifiedDomain: "Dominio verificado · {hostname}",
      orgLogoAlt: "Logotipo de {orgName}",
      orgLogoAltFallback: "Logotipo de la organización",
      encryptedTransferFallback: "Entrega cifrada",
      footerBrand: "Gateward de Pineforge Digital LLC",
      footerRetention:
        "Protegido de extremo a extremo · Se elimina automáticamente según lo programado",
      languageLabel: "Idioma del portal",
      reportAbuse: "Reportar abuso",
      legalTerms: "Términos de servicio",
      legalPrivacy: "Política de privacidad",
      legalAcceptableUse: "Uso aceptable",
      opensNewTab: "(se abre en una pestaña nueva)",
      badges: {
        delivery: "Entrega privada",
        upload: "Carga privada de archivos",
        room: "Sala privada de cliente",
        portal: "Portal del despacho",
      },
    },
    common: {
      openAndView: "Abrir y ver",
      show: "Mostrar",
      hide: "Ocultar",
      copy: "Copiar",
      copied: "Copiado",
      copyToClipboard: "Copiar al portapapeles",
      cancel: "Cancelar",
      pause: "Pausar",
      resume: "Reanudar",
      retryRemainingChunks: "Reintentar partes restantes",
      download: "Descargar",
      saveFile: "Guardar archivo",
      saveAllFiles: "Guardar todos ({count})",
      safePreview: "Vista previa segura (sin guardar)",
      scanWithPhone: "Escanear con el teléfono",
      takePhotoScan: "Tomar foto / escanear páginas",
      takePhotoCamera: "Tomar foto",
      choosePhotosOrFiles: "Fotos o archivos",
      mobileQuickUploadHint:
        "Adjunta directamente desde la cámara o fototeca de tu teléfono:",
      howProtected: "Cómo está protegido",
      technicalDetails: "Detalles técnicos",
      verificationDetails: "Detalles de verificación",
      transferId: "ID de entrega",
      uploadPortalId: "ID del portal de carga",
      roomId: "ID de la sala",
      encryption: "Cifrado",
    },
    recovery: {
      heading: "¿Necesitas un enlace nuevo del remitente?",
      description:
        "Por tu privacidad, Gateward no guarda quién envió este enlace. Copia esta nota lista para enviar y pégala en tu correo o chat.",
      copyButton: "Copiar mensaje de solicitud",
      copiedButton: "Mensaje copiado",
      previewToggle: "Vista previa del texto del mensaje",
      messages: {
        transferRef: " (ID de entrega: {id})",
        dropboxRef: " (ID de solicitud de carga: {id})",
        roomRef: " (ID de la sala: {id})",
        transferMissingKey:
          'Hola, el enlace de Gateward que compartiste{ref} parece estar incompleto porque se recortó la clave secreta al final de la URL (después de "#"). ¿Podrías reenviar el enlace completo (incluyendo todo después de "#")?',
        transferUnavailable:
          "Hola, este enlace de entrega de Gateward{ref} ya no está disponible (puede haber caducado o ya haberse abierto). ¿Podrías enviarme un enlace nuevo cuando tengas un momento?",
        dropboxUnavailable:
          "Hola, el portal de carga de Gateward{ref} ya no acepta archivos (puede haber caducado, alcanzado su límite o haberse cerrado). ¿Podrías enviarme un nuevo enlace de carga?",
        roomMissingKey:
          'Hola, el enlace a la sala de cliente de Gateward{ref} parece incompleto porque se recortó la clave secreta después de "#". ¿Podrías reenviar el enlace completo de la sala?',
        roomUnavailable:
          "Hola, esta sala de cliente de Gateward{ref} ya no está disponible (puede haber caducado o haberse cerrado). ¿Podrías compartir un nuevo enlace de sala?",
      },
    },
    progress: {
      offlineBadge: "Sin conexión: esperando reconexión",
      pausedBadge: "En pausa",
      retryingBadge: "Reintentando parte {part} ({attempt}/{max})",
      slowConnectionBadge: "Conexión lenta",
      offlineAlert:
        "Se perdió la conexión. Tu progreso está guardado en memoria y se reanudará automáticamente en cuanto vuelva la red.",
      pausedHint:
        "Transferencia en pausa. Mantén esta pestaña abierta y pulsa Reanudar cuando quieras completar las partes restantes.",
      slowHint:
        "Red lenta detectada. Los archivos grandes permanecen cifrados en tu navegador mientras terminan las partes. Mantén esta pestaña abierta.",
    },
    reveal: {
      gate: {
        splitKeyBadge: "Entrega por correo con código de 6 dígitos",
        privateDeliveryBadge: "Entrega privada de extremo a extremo",
        splitKeyHeading: "Confirma tu correo para abrir.",
        privateDeliveryHeading:
          "Alguien te envió un mensaje o archivos privados.",
        splitKeySubtitle:
          "Confirma tu dirección de correo abajo para recibir un código de 6 dígitos y abrir tu entrega directamente en tu navegador.",
        privateDeliverySubtitle:
          "Todo se abre directamente en tu navegador. No se descarga ni se marca como visto hasta que hagas clic abajo.",
        burnAfterViewTitle: "Se elimina automáticamente tras verlo",
        burnAfterViewBody:
          "Esta entrega se eliminará de forma permanente justo después de abrirla.",
        remainingOpensTitle: "Aperturas restantes",
        remainingOpensSingle:
          "apertura restante antes de que esta entrega se elimine automáticamente.",
        remainingOpensPlural: "aperturas restantes.",
        emailLabel: "Paso 1 · Tu correo electrónico",
        emailPlaceholder: "Ingresa tu correo electrónico",
        sendCode: "Enviar código de 6 dígitos",
        resendCode: "Reenviar código de 6 dígitos",
        sendingCodeLabel: "Enviando código...",
        sendingCodeProgress: "Enviando tu código de verificación...",
        otpCodeLabel: "Paso 2 · Ingresa el código de 6 dígitos",
        otpCodePlaceholder: "123456",
        otpRequiredError:
          "Solicita primero un código de verificación de 6 dígitos arriba.",
        otpInvalidSingle: "Código incorrecto. Queda {count} intento.",
        otpInvalidPlural: "Código incorrecto. Quedan {count} intentos.",
        pinRequiredHeading: "Se requiere PIN de acceso",
        pinLabel: "Ingresa el PIN de acceso",
        pinPlaceholder: "Ingresa el PIN compartido por el remitente",
        pinErrorSingle:
          "PIN incorrecto. Queda {count} intento antes de que esta entrega se elimine automáticamente.",
        pinErrorPlural:
          "PIN incorrecto. Quedan {count} intentos antes de que esta entrega se elimine automáticamente.",
        opensInBrowserNote: "Se abre estrictamente dentro de tu navegador",
        encryptionSplitKey:
          "AES-256-GCM de extremo a extremo con clave dividida (fragmento URL + código por correo)",
        encryptionMagicLink:
          "AES-256-GCM de extremo a extremo mediante clave privada en #fragmento",
      },
      status: {
        checkingKey: "Verificando clave de descifrado local...",
        incompleteLinkBadge: "Se necesita el enlace completo",
        missingKeyHeading:
          "Esta información no se puede abrir desde esta página",
        missingKeyBody:
          "Es posible que hayas recargado esta pestaña después de que la clave se borrara de la barra de direcciones por tu privacidad, o que tu correo o app de mensajería recortara parte del enlace. Intenta abrir el enlace original de nuevo o pídele uno nuevo al remitente abajo.",
        unavailableBadge: "No disponible",
        unavailableHeading: "Esta información ya no está disponible",
        unavailableIntro:
          "Esta entrega ya no se puede abrir. Por tu privacidad, Gateward elimina permanentemente las entregas vencidas o abiertas y no revela qué regla cerró el enlace:",
        unavailableBulletExpired:
          "Es posible que haya pasado su fecha programada de vencimiento",
        unavailableBulletSingleView:
          "Pudo haber sido una entrega de un solo uso que ya fue abierta",
        unavailableBulletClosed:
          "El remitente pudo haber cerrado o reemplazado el enlace",
        decryptingBadge: "Descifrado solo en tu navegador",
        decryptingHeading: "Abriendo tus archivos...",
        decryptingHint:
          "Todo se descifra localmente en tu dispositivo. Si la red se interrumpe brevemente, las partes se reintentan automáticamente.",
        interruptedBadge: "Conexión interrumpida",
        interruptedHeading: "Tu descarga se pausó antes de terminar",
        interruptedProgress:
          "{completed} de {total} partes verificadas ya están descifradas en memoria.",
        interruptedKeyActive:
          "Tu clave de descifrado sigue activa en esta pestaña.",
        failedBadge: "Error al descifrar",
        failedHeading: "No se pudo verificar o descifrar la entrega",
      },
      embargo: {
        badge: "Entrega programada · Se abrirá pronto",
        heading: "Esta entrega se abre en su horario programado",
        bodyBeforeDate: "El remitente programó esta entrega para abrirse el",
        bodyAfterDate: ". Se abrirá automáticamente cuando llegue ese momento.",
        timeRemaining: "Tiempo restante para abrir:",
      },
      payload: {
        verifiedBadge: "Verificado de extremo a extremo",
        deletedAfterViewing: "Eliminado tras verlo",
        finalOpenDeleted: "Última apertura (ya eliminada)",
        opensLeft: "Quedan {remaining} de {max} aperturas",
        privateMessageTitle: "Mensaje privado",
        messageSize: "Mensaje ({size})",
        singleFileReady: "Tu archivo está listo",
        multiFilesReady: "Tus archivos están listos ({count} archivos)",
        opfsSubtitle:
          "Tamaño total: {size} · Transmitido de forma segura al navegador sin ocupar toda la memoria",
        ramSubtitle:
          "Tamaño total: {size} · Descifrado de forma segura dentro de tu navegador",
        wipeTempStorage: "Eliminar archivo temporal",
        previewableSuffix: " · Vista previa {label} disponible",
        protectionLabel: "Protección",
        protectionValue: "Cifrado de extremo a extremo AES-256-GCM",
        decryptionLabel: "Descifrado",
        decryptionValue: "Solo dentro de tu navegador",
        deliveryIdLabel: "ID de entrega",
      },
      ack: {
        sentTitle: "Nota privada de confirmación enviada",
        sentBody:
          "Tu respuesta se cifró en el navegador y se entregó en privado al remitente.",
        badge: "Respuesta privada opcional",
        label: "Enviar una nota privada de confirmación",
        hint: "Se cifra en tu navegador para que solo el remitente pueda leerla.",
        placeholder: "Recibido correctamente, gracias.",
        encryptingLabel: "Cifrando...",
        submitButton: "Enviar nota privada",
      },
      attestation: {
        multiSignerBadge:
          "Confirmación de entrega firmada ({completed} de {required} firmadas)",
        singleRecordedBadge: "Confirmación de entrega firmada registrada",
        singleRequestedBadge: "Se solicita confirmación de entrega firmada",
        tamperProofNote: "Confirmación a prueba de alteraciones",
        digestLabel: "Resumen del archivo (SHA-256)",
        formatLabel: "Formato del certificado",
        stepLabel: "Paso {step} de {total}",
        unnamedRecipient: "Destinatario sin nombre",
        initialsStamp: "Sello de iniciales",
        signatureStamp: "Sello de firma",
        downloadPdf: "Descargar recibo PDF",
        downloadJson: "Descargar JSON",
        multiCompleteTitle:
          "Las {required} confirmaciones de entrega fueron registradas",
        singleCompleteTitle: "Confirmación de entrega firmada registrada",
        recordedSubtitle:
          "Confirmación con marca de tiempo registrada sobre los archivos desbloqueados.",
        signerNameLabel:
          "Nombre o cargo del firmante {next} de {total} (opcional)",
        signerNamePlaceholder: "p. ej., María López, Socia Directora",
        hidePad: "Ocultar panel de firma visual",
        showPad: "+ Agregar firma o iniciales visuales (opcional)",
        submitMulti: "Firmar confirmación {next} de {total}",
        submitSingle: "Firmar y registrar recibo",
      },
      conversionHook: {
        heading: "¿Necesitas enviar algo de vuelta en privado?",
        body: "Crea una cuenta gratuita de Gateward para enviar archivos o contraseñas cifrados en tu navegador; caducan automáticamente.",
        cta: "Crear enlace gratuito",
      },
    },
    dropbox: {
      pausedBadge: "En pausa temporal",
      pausedHeading: "Solicitud de archivos en pausa",
      pausedBody:
        "El remitente ha pausado temporalmente nuevas cargas en este enlace. Vuelve a intentarlo más tarde o contáctalo.",
      unavailableBadge: "Portal de carga no disponible",
      unavailableHeading: "Ya no acepta archivos",
      unavailableIntro:
        "Este enlace de carga ya no está activo. Suele ocurrir por una de estas razones:",
      unavailableBulletExpired:
        "La solicitud alcanzó su fecha programada de vencimiento.",
      unavailableBulletLimit: "Se recibió el número máximo de envíos.",
      unavailableBulletClosed:
        "El remitente cerró manualmente este portal de carga.",
      headerBadge: "Solicitud privada de archivos",
      quorumBadge:
        "{threshold} de {count} miembros del equipo deben aprobar antes de abrir",
      teamSharedSingle: "Compartido con {count} miembro del equipo",
      teamSharedPlural: "Compartido con {count} miembros del equipo",
      introBeforeLimit:
        "No necesitas cuenta. Selecciona archivos o escanea páginas abajo. Todo se cifra directamente en tu navegador antes de subirse. Hasta",
      introAfterLimit: ".",
      checklistHeading: "Lista de documentos solicitados",
      checklistCounts:
        "{uploaded} de {total} subidos · {approved} de {total} aprobados",
      checklistSelected: "Seleccionado: {label}",
      slotStatusNeeded: "Pendiente",
      slotStatusUploaded: "Subido",
      slotStatusApproved: "Aprobado",
      slotStatusReplacement: "Reemplazo solicitado",
      slotRequired: "Obligatorio",
      slotOptional: "Opcional",
      slotAccepted: "Aceptado: {extensions}",
      slotAcceptedStrict: " (obligatorio)",
      staffNotePrefix: "Nota del equipo: {note}",
      selectSlot: "Seleccionar elemento",
      selectedForUpload: "Seleccionado para subir",
      uploadReplacement: "Subir reemplazo",
      takePhoto: "Tomar foto",
      phoneQr: "QR del teléfono",
      intakeHeading: "Preguntas del remitente (protegidas de extremo a extremo)",
      filesForSlot: 'Archivos para "{label}"',
      selectFilesToEncrypt: "Selecciona o escanea archivos para cifrar",
      dropzoneCaption:
        "Cifrado en bloques de 5 MiB directamente en la RAM del navegador (1 archivo o hasta 50 en lote)",
      strictMismatchError:
        "Este documento requiere archivos {extensions}. Por favor reemplaza: {files}.",
      softMismatchWarning:
        'Se esperaba {extensions} para "{label}". Los archivos seleccionados podrían no coincidir: {files}.',
      overrideFormatMismatch:
        "Subir de todos modos a pesar de la diferencia de formato",
      autoDeleteNotice:
        "Los archivos se eliminan automáticamente 24 h después de recibirse",
      submitForSlot: 'Enviar archivos para "{label}"',
      submitGeneral: "Enviar archivos de forma segura",
      encryptingUploading: "Cifrando y subiendo...",
      encryptionQuorum:
        "X25519 + umbral de aprobación de {threshold} de {count} miembros",
      encryptionStandard:
        "X25519 + AES-256-GCM de extremo a extremo (bloques de 5 MiB)",
      captureForSlotTitle: 'Capturar páginas para "{label}"',
      captureGeneralTitle: "Escanear o fotografiar páginas del documento",
      qrDefaultTitle: "Escanear con el teléfono",
      qrDefaultDescription:
        "Escanea este código QR con la cámara de tu teléfono.",
      deliveredQuorumBadge:
        "Requiere aprobación del equipo ({threshold} de {count})",
      deliveredBadge: "Subido en privado",
      deliveredHeading: "Archivos cifrados y entregados",
      deliveredBodyStandard:
        "Tus archivos se protegieron directamente en tu navegador antes de subirse. Solo el destinatario autorizado puede abrirlos.",
      deliveredBodyQuorum:
        "Tus archivos se protegieron directamente en tu navegador antes de subirse. Solo los destinatarios autorizados (una vez aprobado) pueden abrirlos.",
      deliveredRequestLabel: "Solicitud de carga",
      deliveredRefLabel: "Referencia de entrega",
      deliveredSlotLabel: "Elemento de la lista",
      deliveredSlotUploaded: "{label} (Subido)",
      returnToChecklist: "Volver a la lista de documentos",
      sendAnotherFile: "Enviar otro archivo",
    },
    room: {
      unavailableBadge: "Sala no disponible",
      unavailableHeading: "Esta sala de cliente ya no está disponible",
      unavailableBody:
        "Esta sala privada se cerró. Puede haber alcanzado su vencimiento programado o haber sido eliminada por el anfitrión.",
      incompleteBadge: "Se necesita el enlace completo",
      missingKeyHeading: "Esta sala no se puede abrir desde esta página",
      missingKeyBody:
        "Es posible que hayas recargado esta pestaña después de que la clave se borrara de la barra de direcciones por tu privacidad, o que tu correo o app de mensajería recortara parte del enlace. Intenta abrir el enlace original de nuevo o pídele uno nuevo al remitente abajo.",
      headerBadge: "Sala privada de cliente",
      pinGateHeading: "Ingresa el PIN de acceso para abrir la sala",
      openingHeading: "Abriendo sala privada de cliente...",
      pinGateSubtitle:
        "Ingresa el PIN compartido por el anfitrión para ver mensajes y archivos (5 intentos fallidos cierran esta sala).",
      openingSubtitle: "Todo se desbloquea directamente en tu navegador.",
      pinLabel: "PIN de acceso",
      pinPlaceholder: "Ingresa el PIN de la sala",
      openingButtonLabel: "Abriendo sala...",
      enterRoomButton: "Entrar a la sala",
      encryptionGateValue:
        "AES-256-GCM de extremo a extremo con clave en #fragmento URL",
      pinVerifiedBadge: "PIN verificado",
      closesAutomatically: "Se cierra automáticamente",
      sharedHeading: "Notas y archivos compartidos ({count})",
      emptyItems:
        "Aún no hay mensajes ni archivos. Envía una nota privada o sube un archivo abajo.",
      hostBadge: "Anfitrión",
      guestBadge: "Invitado",
      fileLabel: "Archivo",
      noteLabel: "Nota",
      sendNoteLabel: "Enviar una nota privada",
      sendNotePlaceholder: "Escribe una nota...",
      sendNoteButton: "Enviar nota",
      shareFileLabel: "Compartir un archivo en privado",
      uploadFileButton: "Subir archivo",
      encryptionActiveValue:
        "AES-256-GCM de extremo a extremo (bloques de 5 MiB, clave #fragmento)",
      qrTitle: "Abre esta sala en tu teléfono",
      qrDescription:
        "Escanea para abrir esta sala cifrada en tu teléfono y escanear páginas directamente.",
      captureTitle: "Escanear páginas directamente a la sala",
      uploadsPausedBadge: "Solo lectura",
      uploadsPausedBannerTitle: "Las cargas de invitados están en pausa",
      uploadsPausedBannerBody:
        "Aún puedes leer las notas existentes y descargar archivos compartidos, pero el anfitrión pausó los nuevos envíos.",
      downloadAllAsZip: "Descargar todos los archivos (.zip)",
      zipBuildingLabel: "Preparando archivo ZIP en tu navegador...",
      refreshButton: "Actualizar",
      refreshingLabel: "Comprobando...",
      sessionExpiredNotice:
        "Tu sesión de sala expiró o cambió el PIN de acceso. Ingresa el PIN actual para reconectar.",
      enterPinError: "Ingresa el PIN de acceso compartido por el anfitrión.",
      checkingPinProgress: "Verificando el PIN y abriendo la sala privada...",
      openingRoomProgress: "Abriendo la sala privada...",
      decryptingRoomProgress: "Descifrando mensajes en tu navegador...",
      initializingUploadProgress:
        "Preparando envío cifrado ({parts} partes)...",
      uploadingFileProgress:
        "Cifrando y subiendo {filename} (parte {completed} de {total})...",
      dropzoneCaption:
        "Arrastra archivos aquí o haz clic para adjuntar. Cifrados en tu navegador antes de subir.",
      uploadFilesButton: "Subir {count} archivos",
    },
    abuse: {
      triggerLabel: "Reportar abuso",
      modalEyebrow: "Reporte de seguridad",
      modalTitle: "Reportar un enlace abusivo o malicioso",
      modalDescription:
        "Informa este enlace a nuestro equipo de seguridad. Gateward nunca ve los archivos cifrados ni tu clave de descifrado; solo se registra el ID del enlace y tu mensaje.",
      privacyNotice:
        "No pegues ninguna clave secreta después de \"#\". Cualquier clave \"#fragment\" en una URL se elimina automáticamente antes de enviarse.",
      categoryLabel: "Categoría del problema",
      categories: {
        phishing: "Suplantación o phishing",
        malware: "Malware o archivos dañinos",
        harassment: "Acoso o amenazas",
        illegal_content: "Contenido ilegal o prohibido",
        spam: "Spam no solicitado",
        other: "Otro problema de seguridad",
      },
      reasonLabel: "¿Qué ocurrió? (texto plano, 10–500 caracteres)",
      reasonPlaceholder:
        "Describe brevemente por qué este enlace es abusivo o inseguro...",
      reasonHint:
        "No incluyas contraseñas, datos personales ni claves de descifrado después de \"#\".",
      submitButton: "Enviar reporte",
      submittingLabel: "Verificando y enviando...",
      successTitle: "Reporte recibido",
      successBody:
        "Gracias. Nuestros operadores revisan los reportes de metadatos con prontitud y no pueden acceder al contenido cifrado.",
      referenceLabel: "ID de referencia",
      closeButton: "Listo",
      validationTooShort:
        "Escribe al menos 10 caracteres para explicar el problema.",
      genericError: "No se pudo enviar el reporte en este momento.",
      hub: {
        eyebrow: "Confianza y seguridad",
        title: "Reportar un enlace abusivo de Gateward",
        description:
          "Envía un reporte de seguridad sobre una transferencia, Solicitud de Archivos o Sala de Cliente. Los reportes se procesan sin inspeccionar contenido cifrado ni revelar si un enlace existe.",
        targetInputLabel: "Enlace de Gateward o ID de recurso",
        targetInputPlaceholder:
          "https://gateward.dev/d/550e8400-e29b-41d4-a716-446655440000 o UUID",
        targetInputHint:
          "Pega el enlace completo o el UUID. Cualquier clave secreta después de \"#\" se elimina localmente en tu navegador antes de guardarse en el formulario.",
        fragmentStrippedNotice:
          "La clave de descifrado \"#fragment\" se eliminó localmente en tu navegador y nunca se transmitirá.",
        detectedTypeLabel: "Tipo de enlace detectado: {type}",
        targetKindLabel: "Tipo de enlace",
        targetKinds: {
          transfer: "Transferencia cifrada (/d/)",
          dropbox: "Solicitud de Archivos (/u/)",
          room: "Sala de Cliente (/r/)",
        },
        invalidTargetError:
          "Pega un enlace válido de Gateward (/d/, /u/ o /r/) o un UUID de recurso válido.",
        submitAnotherButton: "Enviar otro reporte",
        zeroKnowledgeTitle: "Límite de reporte de conocimiento cero",
        zeroKnowledgeBody:
          "Gateward no puede abrir archivos cifrados, nombres de archivo ni mensajes secretos. Nuestros operadores revisan únicamente el ID del recurso, el tipo de enlace, la categoría y el resumen en texto plano que escribas, sin confirmar el estado del enlace.",
        legalFallbackPrefix: "Consulta nuestra ",
        acceptableUseLinkLabel: "Política de Uso Aceptable",
        legalFallbackMiddle: " o escribe a ",
        legalEmailLinkLabel: "nuestro equipo de seguridad",
        charCount: "{count} / {max}",
      },
    },
  },
  fr: {
    shell: {
      skipToMain: "Aller au contenu principal",
      trustBanner: "Protégé de bout en bout dans votre navigateur · Sans compte",
      privatePortal: "Portail privé",
      securedBy: "Sécurisé par",
      verifiedDomain: "Domaine vérifié · {hostname}",
      orgLogoAlt: "Logo de {orgName}",
      orgLogoAltFallback: "Logo de l'organisation",
      encryptedTransferFallback: "Transfert chiffré",
      footerBrand: "Gateward par Pineforge Digital LLC",
      footerRetention:
        "Protégé de bout en bout · Suppression automatique programmée",
      languageLabel: "Langue du portail",
      reportAbuse: "Signaler un abus",
      legalTerms: "Conditions d'utilisation",
      legalPrivacy: "Politique de confidentialité",
      legalAcceptableUse: "Utilisation acceptable",
      opensNewTab: "(s'ouvre dans un nouvel onglet)",
      badges: {
        delivery: "Envoi privé",
        upload: "Dépôt de fichiers privé",
        room: "Espace client privé",
        portal: "Portail client",
      },
    },
    common: {
      openAndView: "Ouvrir et afficher",
      show: "Afficher",
      hide: "Masquer",
      copy: "Copier",
      copied: "Copié",
      copyToClipboard: "Copier dans le presse-papiers",
      cancel: "Annuler",
      pause: "Mettre en pause",
      resume: "Reprendre",
      retryRemainingChunks: "Réessayer les parties restantes",
      download: "Télécharger",
      saveFile: "Enregistrer le fichier",
      saveAllFiles: "Tout enregistrer ({count})",
      safePreview: "Aperçu sécurisé (rien d'enregistré)",
      scanWithPhone: "Scanner avec le téléphone",
      takePhotoScan: "Prendre une photo / numériser",
      takePhotoCamera: "Prendre une photo",
      choosePhotosOrFiles: "Photos ou fichiers",
      mobileQuickUploadHint:
        "Ajoutez directement depuis l'appareil photo ou la photothèque :",
      howProtected: "Comment c'est protégé",
      technicalDetails: "Détails techniques",
      verificationDetails: "Détails de vérification",
      transferId: "ID de transfert",
      uploadPortalId: "ID du portail de dépôt",
      roomId: "ID de l'espace",
      encryption: "Chiffrement",
    },
    recovery: {
      heading: "Besoin d'un nouveau lien de l'expéditeur ?",
      description:
        "Pour votre confidentialité, Gateward ne conserve pas l'identité de l'expéditeur. Copiez ce message prêt à l'emploi et collez-le dans votre e-mail ou messagerie.",
      copyButton: "Copier le message de demande",
      copiedButton: "Message copié",
      previewToggle: "Aperçu du texte du message",
      messages: {
        transferRef: " (ID de transfert : {id})",
        dropboxRef: " (ID de demande de dépôt : {id})",
        roomRef: " (ID de l'espace : {id})",
        transferMissingKey:
          'Bonjour, le lien Gateward que vous avez partagé{ref} semble incomplet car la clé secrète à la fin de l\'URL (après « # ») a été coupée. Pourriez-vous renvoyer le lien complet (avec tout ce qui suit « # ») ?',
        transferUnavailable:
          "Bonjour, ce lien de livraison Gateward{ref} n'est plus disponible (il a peut-être expiré ou déjà été ouvert). Pourriez-vous m'envoyer un nouveau lien dès que possible ?",
        dropboxUnavailable:
          "Bonjour, le portail de dépôt Gateward{ref} n'accepte plus de fichiers (il a peut-être expiré, atteint sa limite ou été fermé). Pourriez-vous m'envoyer un nouveau lien de dépôt ?",
        roomMissingKey:
          'Bonjour, le lien vers l\'espace client Gateward{ref} semble incomplet car la clé secrète après « # » a été coupée. Pourriez-vous renvoyer le lien complet de l\'espace ?',
        roomUnavailable:
          "Bonjour, cet espace client Gateward{ref} n'est plus disponible (il a peut-être expiré ou été fermé). Pourriez-vous partager un nouveau lien ?",
      },
    },
    progress: {
      offlineBadge: "Hors ligne : en attente de reconnexion",
      pausedBadge: "En pause",
      retryingBadge: "Nouvelle tentative partie {part} ({attempt}/{max})",
      slowConnectionBadge: "Connexion lente",
      offlineAlert:
        "Connexion perdue. Votre progression reste en sécurité en mémoire et reprendra automatiquement dès le retour du réseau.",
      pausedHint:
        "Transfert en pause. Gardez cet onglet ouvert et cliquez sur Reprendre lorsque vous êtes prêt.",
      slowHint:
        "Réseau lent détecté. Les fichiers volumineux restent chiffrés dans votre navigateur pendant l'envoi. Gardez cet onglet ouvert.",
    },
    reveal: {
      gate: {
        splitKeyBadge: "Livraison par e-mail avec code à 6 chiffres",
        privateDeliveryBadge: "Livraison privée de bout en bout",
        splitKeyHeading: "Confirmez votre e-mail pour ouvrir.",
        privateDeliveryHeading:
          "Quelqu'un vous a envoyé un message ou des fichiers privés.",
        splitKeySubtitle:
          "Confirmez votre adresse e-mail ci-dessous pour recevoir un code à 6 chiffres et déverrouiller votre livraison dans votre navigateur.",
        privateDeliverySubtitle:
          "Tout s'ouvre directement dans votre navigateur. Rien n'est téléchargé ni marqué comme lu avant votre clic.",
        burnAfterViewTitle: "Supprimé automatiquement après lecture",
        burnAfterViewBody:
          "Cette livraison sera définitivement supprimée juste après son ouverture.",
        remainingOpensTitle: "Ouvertures restantes",
        remainingOpensSingle:
          "ouverture restante avant la suppression automatique.",
        remainingOpensPlural: "ouvertures restantes.",
        emailLabel: "Étape 1 · Votre adresse e-mail",
        emailPlaceholder: "Saisissez votre adresse e-mail",
        sendCode: "Envoyer le code à 6 chiffres",
        resendCode: "Renvoyer le code à 6 chiffres",
        sendingCodeLabel: "Envoi du code...",
        sendingCodeProgress: "Envoi de votre code de vérification...",
        otpCodeLabel: "Étape 2 · Saisir le code à 6 chiffres",
        otpCodePlaceholder: "123456",
        otpRequiredError:
          "Demandez d'abord un code de vérification à 6 chiffres ci-dessus.",
        otpInvalidSingle: "Code incorrect. {count} tentative restante.",
        otpInvalidPlural: "Code incorrect. {count} tentatives restantes.",
        pinRequiredHeading: "Code PIN d'accès requis",
        pinLabel: "Saisir le code PIN",
        pinPlaceholder: "Code PIN partagé par l'expéditeur",
        pinErrorSingle:
          "PIN incorrect. {count} tentative restante avant la suppression automatique.",
        pinErrorPlural:
          "PIN incorrect. {count} tentatives restantes avant la suppression automatique.",
        opensInBrowserNote: "S'ouvre strictement dans votre navigateur",
        encryptionSplitKey:
          "AES-256-GCM de bout en bout à clé scindée (fragment URL + code e-mail)",
        encryptionMagicLink:
          "AES-256-GCM de bout en bout via clé privée dans le #fragment URL",
      },
      status: {
        checkingKey: "Vérification de la clé de déchiffrement locale...",
        incompleteLinkBadge: "Lien complet requis",
        missingKeyHeading:
          "Ces informations ne peuvent pas être ouvertes depuis cette page",
        missingKeyBody:
          "Vous avez peut-être actualisé cet onglet après l'effacement de la clé de la barre d'adresse pour votre confidentialité, ou votre messagerie a tronqué la fin du lien. Essayez de rouvrir le lien d'origine ou demandez-en un nouveau à l'expéditeur ci-dessous.",
        unavailableBadge: "Indisponible",
        unavailableHeading: "Ces informations ne sont plus disponibles",
        unavailableIntro:
          "Cette livraison ne peut plus être ouverte. Pour votre confidentialité, Gateward supprime définitivement les livraisons expirées ou ouvertes et ne révèle pas quelle règle a fermé le lien :",
        unavailableBulletExpired:
          "Sa date d'expiration programmée est peut-être dépassée",
        unavailableBulletSingleView:
          "Il s'agissait peut-être d'un envoi à vue unique déjà ouvert",
        unavailableBulletClosed:
          "L'expéditeur a peut-être fermé ou remplacé le lien",
        decryptingBadge: "Déchiffrement local uniquement",
        decryptingHeading: "Ouverture de vos fichiers...",
        decryptingHint:
          "Tout est déchiffré localement sur votre appareil. En cas de brève coupure réseau, les parties interrompues reprennent automatiquement.",
        interruptedBadge: "Connexion interrompue",
        interruptedHeading: "Votre téléchargement s'est mis en pause",
        interruptedProgress:
          "{completed} sur {total} parties vérifiées sont déjà déchiffrées en mémoire.",
        interruptedKeyActive:
          "Votre clé de déchiffrement est toujours active dans cet onglet.",
        failedBadge: "Échec du déchiffrement",
        failedHeading: "Impossible de vérifier ou déchiffrer la livraison",
      },
      embargo: {
        badge: "Livraison programmée · Ouverture prochaine",
        heading: "Cette livraison s'ouvrira à l'heure prévue",
        bodyBeforeDate: "L'expéditeur a programmé l'ouverture pour le",
        bodyAfterDate: ". Elle s'ouvrira automatiquement à ce moment-là.",
        timeRemaining: "Temps restant avant ouverture :",
      },
      payload: {
        verifiedBadge: "Vérifié de bout en bout",
        deletedAfterViewing: "Supprimé après lecture",
        finalOpenDeleted: "Dernière ouverture (maintenant supprimé)",
        opensLeft: "{remaining} sur {max} ouvertures restantes",
        privateMessageTitle: "Message privé",
        messageSize: "Message ({size})",
        singleFileReady: "Votre fichier est prêt",
        multiFilesReady: "Vos fichiers sont prêts ({count} fichiers)",
        opfsSubtitle:
          "Taille totale : {size} · Diffusé en toute sécurité dans votre navigateur sans saturer la mémoire",
        ramSubtitle:
          "Taille totale : {size} · Déchiffré en toute sécurité dans votre navigateur",
        wipeTempStorage: "Supprimer le fichier temporaire",
        previewableSuffix: " · Aperçu {label} disponible",
        protectionLabel: "Protection",
        protectionValue: "Chiffrement de bout en bout AES-256-GCM",
        decryptionLabel: "Déchiffrement",
        decryptionValue: "Uniquement dans votre navigateur",
        deliveryIdLabel: "ID de livraison",
      },
      ack: {
        sentTitle: "Note de confirmation privée envoyée",
        sentBody:
          "Votre réponse a été chiffrée dans votre navigateur et remise en privé à l'expéditeur.",
        badge: "Réponse privée facultative",
        label: "Envoyer une note de confirmation privée",
        hint: "Chiffrée dans votre navigateur afin que seul l'expéditeur puisse la lire.",
        placeholder: "Bien reçu, merci.",
        encryptingLabel: "Chiffrement...",
        submitButton: "Envoyer la note privée",
      },
      attestation: {
        multiSignerBadge:
          "Confirmation de livraison signée ({completed} sur {required} signées)",
        singleRecordedBadge: "Confirmation de livraison signée enregistrée",
        singleRequestedBadge: "Confirmation de livraison signée demandée",
        tamperProofNote: "Confirmation infalsifiable",
        digestLabel: "Empreinte du fichier (SHA-256)",
        formatLabel: "Format du certificat",
        stepLabel: "Étape {step} sur {total}",
        unnamedRecipient: "Destinataire anonyme",
        initialsStamp: "Cachet d'initiales",
        signatureStamp: "Cachet de signature",
        downloadPdf: "Télécharger le reçu PDF",
        downloadJson: "Télécharger le JSON",
        multiCompleteTitle:
          "Les {required} confirmations de livraison ont été enregistrées",
        singleCompleteTitle: "Confirmation de livraison signée enregistrée",
        recordedSubtitle:
          "Confirmation horodatée enregistrée pour les fichiers déverrouillés.",
        signerNameLabel:
          "Nom ou rôle du signataire {next} sur {total} (facultatif)",
        signerNamePlaceholder: "ex. : Jeanne Dupont, Associée gérante",
        hidePad: "Masquer le pavé de signature",
        showPad: "+ Ajouter une signature ou des initiales (facultatif)",
        submitMulti: "Signer la confirmation {next} sur {total}",
        submitSingle: "Signer et enregistrer le reçu",
      },
      conversionHook: {
        heading: "Besoin de renvoyer quelque chose en privé ?",
        body: "Créez un compte Gateward gratuit pour envoyer des fichiers ou mots de passe chiffrés dans votre navigateur. Ils expirent automatiquement.",
        cta: "Créer un lien gratuit",
      },
    },
    dropbox: {
      pausedBadge: "En pause temporaire",
      pausedHeading: "Demande de fichiers en pause",
      pausedBody:
        "L'expéditeur a temporairement mis en pause les nouveaux dépôts sur ce lien. Veuillez réessayer plus tard ou le contacter.",
      unavailableBadge: "Portail de dépôt indisponible",
      unavailableHeading: "N'accepte plus de fichiers",
      unavailableIntro:
        "Ce lien de dépôt n'est plus actif. Cela se produit généralement pour l'une de ces raisons :",
      unavailableBulletExpired:
        "La demande a atteint sa date d'expiration prévue.",
      unavailableBulletLimit: "Le nombre maximal de dépôts a été atteint.",
      unavailableBulletClosed:
        "L'expéditeur a fermé manuellement ce portail de dépôt.",
      headerBadge: "Demande de fichiers privée",
      quorumBadge:
        "{threshold} membres sur {count} doivent approuver avant l'ouverture",
      teamSharedSingle: "Partagé avec {count} membre de l'équipe",
      teamSharedPlural: "Partagé avec {count} membres de l'équipe",
      introBeforeLimit:
        "Aucun compte requis. Sélectionnez des fichiers ou numérisez des pages ci-dessous. Tout est chiffré dans votre navigateur avant l'envoi. Jusqu'à",
      introAfterLimit: ".",
      checklistHeading: "Liste des documents demandés",
      checklistCounts:
        "{uploaded} sur {total} déposés · {approved} sur {total} approuvés",
      checklistSelected: "Sélectionné : {label}",
      slotStatusNeeded: "Requis",
      slotStatusUploaded: "Déposé",
      slotStatusApproved: "Approuvé",
      slotStatusReplacement: "Remplacement demandé",
      slotRequired: "Obligatoire",
      slotOptional: "Facultatif",
      slotAccepted: "Acceptés : {extensions}",
      slotAcceptedStrict: " (obligatoire)",
      staffNotePrefix: "Note de l'équipe : {note}",
      selectSlot: "Choisir cet élément",
      selectedForUpload: "Sélectionné pour l'envoi",
      uploadReplacement: "Déposer un remplacement",
      takePhoto: "Prendre une photo",
      phoneQr: "QR téléphone",
      intakeHeading:
        "Questions de l'expéditeur (protégées de bout en bout)",
      filesForSlot: 'Fichiers pour « {label} »',
      selectFilesToEncrypt: "Sélectionner ou numériser des fichiers à chiffrer",
      dropzoneCaption:
        "Chiffré par blocs de 5 Mio directement en RAM (1 fichier ou jusqu'à 50 fichiers groupés)",
      strictMismatchError:
        "Ce document exige des fichiers {extensions}. Veuillez remplacer : {files}.",
      softMismatchWarning:
        'Format {extensions} attendu pour « {label} ». Les fichiers sélectionnés ne correspondent peut-être pas : {files}.',
      overrideFormatMismatch:
        "Envoyer quand même malgré la différence de format",
      autoDeleteNotice:
        "Les fichiers sont supprimés automatiquement 24 h après réception",
      submitForSlot: 'Envoyer les fichiers pour « {label} »',
      submitGeneral: "Envoyer les fichiers en toute sécurité",
      encryptingUploading: "Chiffrement et envoi...",
      encryptionQuorum:
        "X25519 + seuil d'approbation de {threshold} sur {count} membres",
      encryptionStandard:
        "X25519 + AES-256-GCM de bout en bout (blocs de 5 Mio)",
      captureForSlotTitle: 'Numériser des pages pour « {label} »',
      captureGeneralTitle: "Numériser ou photographier des pages",
      qrDefaultTitle: "Scanner avec le téléphone",
      qrDefaultDescription:
        "Scannez ce code QR avec l'appareil photo de votre téléphone.",
      deliveredQuorumBadge:
        "Approbation d'équipe requise ({threshold} sur {count})",
      deliveredBadge: "Déposé en privé",
      deliveredHeading: "Fichiers chiffrés et livrés",
      deliveredBodyStandard:
        "Vos fichiers ont été protégés directement dans votre navigateur avant l'envoi. Seul le destinataire autorisé peut les ouvrir.",
      deliveredBodyQuorum:
        "Vos fichiers ont été protégés directement dans votre navigateur avant l'envoi. Seuls les destinataires autorisés (après approbation) peuvent les ouvrir.",
      deliveredRequestLabel: "Demande de dépôt",
      deliveredRefLabel: "Référence de livraison",
      deliveredSlotLabel: "Élément de la liste",
      deliveredSlotUploaded: "{label} (Déposé)",
      returnToChecklist: "Revenir à la liste des documents",
      sendAnotherFile: "Envoyer un autre fichier",
    },
    room: {
      unavailableBadge: "Espace indisponible",
      unavailableHeading: "Cet espace client n'est plus disponible",
      unavailableBody:
        "Cet espace privé est fermé. Il a peut-être atteint son expiration prévue ou été supprimé par l'hôte.",
      incompleteBadge: "Lien complet requis",
      missingKeyHeading: "Cet espace ne peut pas être ouvert depuis cette page",
      missingKeyBody:
        "Vous avez peut-être actualisé cet onglet après l'effacement de la clé de la barre d'adresse pour votre confidentialité, ou votre messagerie a tronqué la fin du lien. Essayez de rouvrir le lien d'origine ou demandez-en un nouveau à l'expéditeur ci-dessous.",
      headerBadge: "Espace client privé",
      pinGateHeading: "Saisissez le code PIN pour ouvrir l'espace",
      openingHeading: "Ouverture de l'espace client privé...",
      pinGateSubtitle:
        "Saisissez le code PIN partagé par l'hôte pour afficher les messages et fichiers (5 tentatives incorrectes ferment cet espace).",
      openingSubtitle: "Tout se déverrouille directement dans votre navigateur.",
      pinLabel: "Code PIN d'accès",
      pinPlaceholder: "Saisir le code PIN",
      openingButtonLabel: "Ouverture...",
      enterRoomButton: "Entrer dans l'espace",
      encryptionGateValue:
        "AES-256-GCM de bout en bout avec clé dans le #fragment URL",
      pinVerifiedBadge: "PIN vérifié",
      closesAutomatically: "Fermeture automatique",
      sharedHeading: "Notes et fichiers partagés ({count})",
      emptyItems:
        "Aucun message ni fichier pour le moment. Envoyez une note privée ou déposez un fichier ci-dessous.",
      hostBadge: "Hôte",
      guestBadge: "Invité",
      fileLabel: "Fichier",
      noteLabel: "Note",
      sendNoteLabel: "Envoyer une note privée",
      sendNotePlaceholder: "Écrire une note...",
      sendNoteButton: "Envoyer la note",
      shareFileLabel: "Partager un fichier en privé",
      uploadFileButton: "Envoyer le fichier",
      encryptionActiveValue:
        "AES-256-GCM de bout en bout (blocs de 5 Mio, clé #fragment)",
      qrTitle: "Ouvrir cet espace sur votre téléphone",
      qrDescription:
        "Scannez pour accéder directement à cet espace chiffré sur votre téléphone et numériser des pages.",
      captureTitle: "Numériser des pages directement dans l'espace",
      uploadsPausedBadge: "Lecture seule",
      uploadsPausedBannerTitle: "Les nouveaux dépôts invités sont en pause",
      uploadsPausedBannerBody:
        "Vous pouvez toujours consulter les notes et télécharger les fichiers existants, mais l'hôte a mis les nouveaux envois en pause.",
      downloadAllAsZip: "Tout télécharger en ZIP",
      zipBuildingLabel: "Création de l'archive locale...",
      refreshButton: "Actualiser",
      refreshingLabel: "Vérification...",
      sessionExpiredNotice:
        "Votre session a expiré ou le code PIN a changé. Saisissez le code PIN actuel pour vous reconnecter.",
      enterPinError: "Saisissez le code PIN partagé par l'hôte.",
      checkingPinProgress: "Vérification du code PIN et ouverture...",
      openingRoomProgress: "Ouverture de l'espace client privé...",
      decryptingRoomProgress: "Déchiffrement des messages dans votre navigateur...",
      initializingUploadProgress:
        "Préparation de l'envoi chiffré ({parts} parties)...",
      uploadingFileProgress:
        "Chiffrement et envoi de {filename} (partie {completed} sur {total})...",
      dropzoneCaption:
        "Déposez des fichiers ici ou cliquez pour joindre. Chiffrés dans votre navigateur avant l'envoi.",
      uploadFilesButton: "Envoyer {count} fichiers",
    },
    abuse: {
      triggerLabel: "Signaler un abus",
      modalEyebrow: "Signalement de sécurité",
      modalTitle: "Signaler un lien abusif ou malveillant",
      modalDescription:
        "Signalez ce lien à notre équipe de sécurité. Gateward ne voit jamais les fichiers chiffrés ni votre clé de déchiffrement ; seuls l'ID du lien et votre message sont enregistrés.",
      privacyNotice:
        "Ne collez aucune clé secrète après \"#\". Tout fragment \"#\" présent dans une URL est automatiquement supprimé avant l'envoi.",
      categoryLabel: "Catégorie du problème",
      categories: {
        phishing: "Hameçonnage ou usurpation",
        malware: "Logiciel malveillant ou fichier dangereux",
        harassment: "Harcèlement ou menaces",
        illegal_content: "Contenu illégal ou interdit",
        spam: "Spam non sollicité",
        other: "Autre problème de sécurité",
      },
      reasonLabel: "Que s'est-il passé ? (texte brut, 10–500 caractères)",
      reasonPlaceholder:
        "Expliquez brièvement pourquoi ce lien est abusif ou dangereux...",
      reasonHint:
        "N'incluez ni mots de passe, ni données personnelles, ni clé de déchiffrement après \"#\".",
      submitButton: "Envoyer le signalement",
      submittingLabel: "Vérification et envoi...",
      successTitle: "Signalement reçu",
      successBody:
        "Merci. Nos opérateurs examinent rapidement les signalements sans métadonnées sensibles et ne peuvent jamais lire le contenu chiffré.",
      referenceLabel: "Référence du signalement",
      closeButton: "Terminer",
      validationTooShort:
        "Veuillez saisir au moins 10 caractères expliquant le problème.",
      genericError: "Impossible d'envoyer le signalement pour le moment.",
      hub: {
        eyebrow: "Confiance et sécurité",
        title: "Signaler un lien Gateward abusif",
        description:
          "Signalez un problème de sécurité concernant un transfert, une Demande de Fichiers ou un Espace Client. Les signalements sont traités sans inspecter le contenu chiffré ni révéler l'existence d'un lien.",
        targetInputLabel: "Lien Gateward ou identifiant de ressource",
        targetInputPlaceholder:
          "https://gateward.dev/d/550e8400-e29b-41d4-a716-446655440000 ou UUID",
        targetInputHint:
          "Collez le lien complet ou l'UUID. Toute clé secrète après \"#\" est supprimée localement dans votre navigateur avant d'être enregistrée dans le formulaire.",
        fragmentStrippedNotice:
          "La clé de déchiffrement \"#fragment\" a été supprimée localement dans votre navigateur et ne sera jamais transmise.",
        detectedTypeLabel: "Type de lien détecté : {type}",
        targetKindLabel: "Type de lien",
        targetKinds: {
          transfer: "Transfert chiffré (/d/)",
          dropbox: "Demande de Fichiers (/u/)",
          room: "Espace Client (/r/)",
        },
        invalidTargetError:
          "Veuillez coller un lien Gateward valide (/d/, /u/ ou /r/) ou un UUID de ressource valide.",
        submitAnotherButton: "Envoyer un autre signalement",
        zeroKnowledgeTitle: "Limite de signalement à divulgation nulle",
        zeroKnowledgeBody:
          "Gateward ne peut ouvrir ni les fichiers chiffrés, ni les noms de fichiers, ni les messages secrets. Nos opérateurs examinent uniquement l'identifiant de la ressource, le type de lien, la catégorie et le résumé en texte brut fourni, sans confirmer l'état du lien.",
        legalFallbackPrefix: "Consultez notre ",
        acceptableUseLinkLabel: "Politique d'utilisation acceptable",
        legalFallbackMiddle: " ou contactez ",
        legalEmailLinkLabel: "notre équipe sécurité",
        charCount: "{count} / {max}",
      },
    },
  },
};
