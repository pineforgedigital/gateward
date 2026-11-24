"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { VaultUnlockModal } from "@/components/app/VaultUnlockModal";
import {
  decodeBase64Url,
  deriveSplitPasswordKeys,
  encodeBase64Url,
  unwrapPrivateKeyWithKek,
  unwrapVaultBundleWithPrf,
} from "@/lib/crypto";

export interface VaultAccountKeys {
  kdfSalt: string | null;
  encryptedPrivateKey: string;
}

export interface VaultPrfPasskey {
  id: string;
  label: string | null;
  transports: string[] | null;
  prfSalt: string;
  prfWrappedVaultKey: string;
}

export interface UnlockVaultParams {
  password: string;
  kdfSaltB64: string;
  encryptedPrivateKeyB64: string;
}

interface PrfExtensionResults {
  prf?: {
    enabled?: boolean;
    results?: {
      first?: ArrayBuffer;
      second?: ArrayBuffer;
    };
  };
}

export interface RotateVaultKeysParams {
  kek: CryptoKey;
  privateKeyPkcs8: Uint8Array<ArrayBuffer>;
  nextAccountKeys: VaultAccountKeys;
}

interface VaultKeyContextValue {
  userId: string | null;
  accountKeys: VaultAccountKeys | null;
  canUnlockWithPassword: boolean;
  canUnlockWithPasskeyPrf: boolean;
  isUnlocked: boolean;
  isUnlockModalOpen: boolean;
  openUnlockModal: () => void;
  closeUnlockModal: () => void;
  getPrivateKey: () => Uint8Array<ArrayBuffer> | null;
  getKek: () => CryptoKey | null;
  unlockWithPassword: (params: UnlockVaultParams) => Promise<void>;
  unlockWithAccountPassword: (password: string) => Promise<void>;
  unlockWithPasskeyPrf: () => Promise<void>;
  refreshPrfPasskeys: () => Promise<void>;
  rotateVaultKeys: (params: RotateVaultKeysParams) => void;
  lockKeys: () => void;
}

const VaultKeyContext = createContext<VaultKeyContextValue | null>(null);

interface VaultKeyProviderProps {
  children: ReactNode;
  userId?: string | null;
  accountKeys?: VaultAccountKeys | null;
  initialPrfPasskeys?: VaultPrfPasskey[];
}

export function VaultKeyProvider({
  children,
  userId = null,
  accountKeys = null,
  initialPrfPasskeys = [],
}: VaultKeyProviderProps) {
  const privateKeyRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const kekRef = useRef<CryptoKey | null>(null);
  const [rotatedAccountKeys, setRotatedAccountKeys] =
    useState<VaultAccountKeys | null>(null);
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [isUnlockModalOpen, setIsUnlockModalOpen] = useState(false);
  const [prfPasskeys, setPrfPasskeys] =
    useState<VaultPrfPasskey[]>(initialPrfPasskeys);

  const effectiveAccountKeys = rotatedAccountKeys ?? accountKeys;

  const lockKeys = useCallback(() => {
    if (privateKeyRef.current) {
      privateKeyRef.current.fill(0);
      privateKeyRef.current = null;
    }
    kekRef.current = null;
    setIsUnlocked(false);
  }, []);

  const rotateVaultKeys = useCallback(
    ({ kek, privateKeyPkcs8, nextAccountKeys }: RotateVaultKeysParams) => {
      if (privateKeyRef.current) {
        privateKeyRef.current.fill(0);
      }
      privateKeyRef.current = privateKeyPkcs8;
      kekRef.current = kek;
      setRotatedAccountKeys(nextAccountKeys);
      setPrfPasskeys([]);
      setIsUnlocked(true);
    },
    [],
  );

  useEffect(() => {
    // Clear key material strictly on page unload/navigation away rather than
    // React empty-deps unmount cleanup so React 19 StrictMode does not false-wipe.
    function handlePageHide() {
      if (privateKeyRef.current) {
        privateKeyRef.current.fill(0);
        privateKeyRef.current = null;
      }
      kekRef.current = null;
      setIsUnlocked(false);
    }

    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, []);

  const refreshPrfPasskeys = useCallback(async () => {
    const res = await fetch("/api/auth/passkeys/prf/credentials", {
      cache: "no-store",
    });
    if (!res.ok) return;
    const data = (await res.json()) as {
      credentials: {
        id: string;
        label: string | null;
        transports: string[] | null;
        prf_salt: string;
        prf_wrapped_vault_key: string;
      }[];
    };
    setPrfPasskeys(
      data.credentials.map((c) => ({
        id: c.id,
        label: c.label,
        transports: c.transports,
        prfSalt: c.prf_salt,
        prfWrappedVaultKey: c.prf_wrapped_vault_key,
      })),
    );
  }, []);

  const unlockWithPassword = useCallback(
    async ({ password, kdfSaltB64, encryptedPrivateKeyB64 }: UnlockVaultParams) => {
      const kdfSalt = decodeBase64Url(kdfSaltB64);
      const wrappedPrivateKey = decodeBase64Url(encryptedPrivateKeyB64);
      const { kek } = await deriveSplitPasswordKeys(password, kdfSalt);
      const unwrappedPrivateKey = await unwrapPrivateKeyWithKek(
        wrappedPrivateKey,
        kek,
      );

      if (privateKeyRef.current) {
        privateKeyRef.current.fill(0);
      }
      privateKeyRef.current = unwrappedPrivateKey;
      kekRef.current = kek;
      setIsUnlocked(true);
    },
    [],
  );

  const canUnlockWithPassword = Boolean(effectiveAccountKeys?.kdfSalt);
  const canUnlockWithPasskeyPrf = prfPasskeys.length > 0;

  const unlockWithAccountPassword = useCallback(
    async (password: string) => {
      if (!effectiveAccountKeys?.kdfSalt) {
        throw new Error(
          "Account password key slot is unavailable for local unlock.",
        );
      }
      try {
        await unlockWithPassword({
          password,
          kdfSaltB64: effectiveAccountKeys.kdfSalt,
          encryptedPrivateKeyB64: effectiveAccountKeys.encryptedPrivateKey,
        });
      } catch {
        throw new Error(
          "Could not unlock your vault keys. Check your account password.",
        );
      }
    },
    [effectiveAccountKeys, unlockWithPassword],
  );

  const unlockWithPasskeyPrf = useCallback(async () => {
    if (!userId) {
      throw new Error("Authenticated user context is missing.");
    }
    if (
      typeof window === "undefined" ||
      !window.PublicKeyCredential ||
      !navigator.credentials
    ) {
      throw new Error(
        "WebAuthn passkeys are unavailable in this browser. Unlock with your account password below.",
      );
    }

    const credsRes = await fetch("/api/auth/passkeys/prf/credentials", {
      cache: "no-store",
    });
    if (!credsRes.ok) {
      throw new Error("Unable to load Passkey PRF credentials.");
    }

    const credsData = (await credsRes.json()) as {
      challenge: string;
      rp_id: string;
      credentials: {
        id: string;
        label: string | null;
        transports: string[] | null;
        prf_salt: string;
        prf_wrapped_vault_key: string;
      }[];
    };

    if (credsData.credentials.length === 0) {
      setPrfPasskeys([]);
      throw new Error(
        "No PRF-enrolled passkeys are configured. Unlock with your account password below.",
      );
    }

    setPrfPasskeys(
      credsData.credentials.map((c) => ({
        id: c.id,
        label: c.label,
        transports: c.transports,
        prfSalt: c.prf_salt,
        prfWrappedVaultKey: c.prf_wrapped_vault_key,
      })),
    );

    const evalByCredential: Record<string, { first: Uint8Array<ArrayBuffer> }> =
      {};
    const allowCredentials: PublicKeyCredentialDescriptor[] =
      credsData.credentials.map((cred) => {
        evalByCredential[cred.id] = { first: decodeBase64Url(cred.prf_salt) };
        return {
          id: decodeBase64Url(cred.id),
          type: "public-key",
          ...(cred.transports
            ? { transports: cred.transports as AuthenticatorTransport[] }
            : {}),
        };
      });

    const credential = (await navigator.credentials.get({
      publicKey: {
        challenge: decodeBase64Url(credsData.challenge),
        rpId: credsData.rp_id,
        allowCredentials,
        userVerification: "required",
        extensions: {
          prf: {
            evalByCredential,
          },
        } as unknown as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null;

    if (!credential) {
      throw new Error("Passkey verification was cancelled.");
    }

    const extResults =
      credential.getClientExtensionResults() as PrfExtensionResults;
    const prfFirst = extResults?.prf?.results?.first;
    if (!prfFirst) {
      throw new Error(
        "This browser or authenticator did not return a WebAuthn PRF secret. Unlock with your account password below.",
      );
    }

    const rawIdB64 = encodeBase64Url(new Uint8Array(credential.rawId));
    const matched =
      credsData.credentials.find(
        (c) => c.id === credential.id || c.id === rawIdB64,
      ) ?? null;

    if (!matched) {
      throw new Error(
        "Selected passkey does not match an enrolled PRF key slot.",
      );
    }

    const prfOutput = new Uint8Array(prfFirst);
    try {
      const recovered = await unwrapVaultBundleWithPrf({
        wrappedVaultKey: decodeBase64Url(matched.prf_wrapped_vault_key),
        prfOutput,
        prfSalt: decodeBase64Url(matched.prf_salt),
        userId,
        credentialId: matched.id,
      });

      if (privateKeyRef.current) {
        privateKeyRef.current.fill(0);
      }
      privateKeyRef.current = recovered.privateKeyPkcs8;
      kekRef.current = recovered.kek;
      setIsUnlocked(true);
    } finally {
      prfOutput.fill(0);
    }
  }, [userId]);

  const openUnlockModal = useCallback(() => {
    setIsUnlockModalOpen(true);
  }, []);

  const closeUnlockModal = useCallback(() => {
    setIsUnlockModalOpen(false);
  }, []);

  const getPrivateKey = useCallback(() => privateKeyRef.current, []);
  const getKek = useCallback(() => kekRef.current, []);

  const value = useMemo<VaultKeyContextValue>(
    () => ({
      userId,
      accountKeys: effectiveAccountKeys,
      canUnlockWithPassword,
      canUnlockWithPasskeyPrf,
      isUnlocked,
      isUnlockModalOpen,
      openUnlockModal,
      closeUnlockModal,
      getPrivateKey,
      getKek,
      unlockWithPassword,
      unlockWithAccountPassword,
      unlockWithPasskeyPrf,
      refreshPrfPasskeys,
      rotateVaultKeys,
      lockKeys,
    }),
    [
      userId,
      effectiveAccountKeys,
      canUnlockWithPassword,
      canUnlockWithPasskeyPrf,
      isUnlocked,
      isUnlockModalOpen,
      openUnlockModal,
      closeUnlockModal,
      getPrivateKey,
      getKek,
      unlockWithPassword,
      unlockWithAccountPassword,
      unlockWithPasskeyPrf,
      refreshPrfPasskeys,
      rotateVaultKeys,
      lockKeys,
    ],
  );

  return (
    <VaultKeyContext.Provider value={value}>
      {children}
      <VaultUnlockModal
        isOpen={isUnlockModalOpen}
        canUnlock={canUnlockWithPassword}
        canUnlockWithPasskeyPrf={canUnlockWithPasskeyPrf}
        onUnlock={unlockWithAccountPassword}
        onUnlockWithPasskeyPrf={unlockWithPasskeyPrf}
        onClose={closeUnlockModal}
      />
    </VaultKeyContext.Provider>
  );
}

export function useVaultKey(): VaultKeyContextValue {
  const ctx = useContext(VaultKeyContext);
  if (!ctx) {
    throw new Error("useVaultKey must be used within a VaultKeyProvider");
  }
  return ctx;
}
