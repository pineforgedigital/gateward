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

export interface UserVaultKeyVersion {
  version: number;
  status: "active" | "decrypt_only";
  publicKey: string;
  encryptedPrivateKey: string;
  createdAt: string;
  rotatedAt: string | null;
}

export interface RotateVaultKeysParams {
  kek: CryptoKey;
  privateKeyPkcs8: Uint8Array<ArrayBuffer>;
  nextAccountKeys: VaultAccountKeys;
  privateKeysByVersion?: ReadonlyMap<number, Uint8Array<ArrayBuffer>>;
  nextKeyVersions?: UserVaultKeyVersion[];
}

export interface AddRotatedIdentityKeyParams {
  version: number;
  publicKey: string;
  encryptedPrivateKey: string;
  privateKeyPkcs8: Uint8Array<ArrayBuffer>;
  createdAt?: string;
}

export type VaultAutoLockMinutes = 0 | 15 | 60;

interface VaultKeyContextValue {
  userId: string | null;
  accountKeys: VaultAccountKeys | null;
  keyVersions: UserVaultKeyVersion[];
  activeKeyVersion: number;
  canUnlockWithPassword: boolean;
  canUnlockWithPasskeyPrf: boolean;
  isUnlocked: boolean;
  autoLockMinutes: VaultAutoLockMinutes;
  setAutoLockMinutes: (minutes: VaultAutoLockMinutes) => void;
  isUnlockModalOpen: boolean;
  openUnlockModal: () => void;
  closeUnlockModal: () => void;
  getPrivateKey: (version?: number) => Uint8Array<ArrayBuffer> | null;
  getKek: () => CryptoKey | null;
  unlockWithPassword: (params: UnlockVaultParams) => Promise<void>;
  unlockWithAccountPassword: (password: string) => Promise<void>;
  unlockWithPasskeyPrf: () => Promise<void>;
  refreshPrfPasskeys: () => Promise<void>;
  rotateVaultKeys: (params: RotateVaultKeysParams) => void;
  addRotatedIdentityKey: (params: AddRotatedIdentityKeyParams) => void;
  lockKeys: () => void;
}

const VaultKeyContext = createContext<VaultKeyContextValue | null>(null);

interface VaultKeyProviderProps {
  children: ReactNode;
  userId?: string | null;
  accountKeys?: VaultAccountKeys | null;
  initialPrfPasskeys?: VaultPrfPasskey[];
  initialKeyVersions?: UserVaultKeyVersion[];
  initialAutoLockMinutes?: VaultAutoLockMinutes;
}

export function VaultKeyProvider({
  children,
  userId = null,
  accountKeys = null,
  initialPrfPasskeys = [],
  initialKeyVersions = [],
  initialAutoLockMinutes = 60,
}: VaultKeyProviderProps) {
  const privateKeyRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const privateKeysByVersionRef = useRef<Map<number, Uint8Array<ArrayBuffer>>>(
    new Map(),
  );
  const kekRef = useRef<CryptoKey | null>(null);
  const [rotatedAccountKeys, setRotatedAccountKeys] =
    useState<VaultAccountKeys | null>(null);
  const [rotatedKeyVersions, setRotatedKeyVersions] = useState<
    UserVaultKeyVersion[] | null
  >(null);
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [autoLockMinutes, setAutoLockMinutes] =
    useState<VaultAutoLockMinutes>(initialAutoLockMinutes);
  const [isUnlockModalOpen, setIsUnlockModalOpen] = useState(false);
  const [prfPasskeys, setPrfPasskeys] =
    useState<VaultPrfPasskey[]>(initialPrfPasskeys);
  const lastActivityRef = useRef<number>(0);

  const effectiveAccountKeys = rotatedAccountKeys ?? accountKeys;
  const effectiveKeyVersions = rotatedKeyVersions ?? initialKeyVersions;
  const activeKeyVersion =
    effectiveKeyVersions.find((k) => k.status === "active")?.version ?? 1;

  const wipeAllRamKeys = useCallback(() => {
    for (const buf of privateKeysByVersionRef.current.values()) {
      buf.fill(0);
    }
    privateKeysByVersionRef.current.clear();
    if (privateKeyRef.current) {
      privateKeyRef.current.fill(0);
      privateKeyRef.current = null;
    }
    kekRef.current = null;
    setIsUnlocked(false);
  }, []);

  const lockKeys = useCallback(() => {
    wipeAllRamKeys();
  }, [wipeAllRamKeys]);

  const rotateVaultKeys = useCallback(
    ({
      kek,
      privateKeyPkcs8,
      nextAccountKeys,
      privateKeysByVersion,
      nextKeyVersions,
    }: RotateVaultKeysParams) => {
      for (const buf of privateKeysByVersionRef.current.values()) {
        if (buf !== privateKeyPkcs8) {
          buf.fill(0);
        }
      }
      privateKeysByVersionRef.current.clear();
      if (privateKeyRef.current && privateKeyRef.current !== privateKeyPkcs8) {
        privateKeyRef.current.fill(0);
      }
      privateKeyRef.current = privateKeyPkcs8;
      if (privateKeysByVersion) {
        for (const [ver, buf] of privateKeysByVersion.entries()) {
          privateKeysByVersionRef.current.set(ver, buf);
        }
      }
      if (nextKeyVersions) {
        setRotatedKeyVersions(nextKeyVersions);
      }
      kekRef.current = kek;
      setRotatedAccountKeys(nextAccountKeys);
      setPrfPasskeys([]);
      setIsUnlocked(true);
    },
    [],
  );

  const addRotatedIdentityKey = useCallback(
    ({
      version,
      publicKey,
      encryptedPrivateKey,
      privateKeyPkcs8,
      createdAt,
    }: AddRotatedIdentityKeyParams) => {
      const nowIso = createdAt ?? new Date().toISOString();
      const baseList = effectiveKeyVersions.map((item) =>
        item.status === "active"
          ? { ...item, status: "decrypt_only" as const, rotatedAt: nowIso }
          : item,
      );
      setRotatedKeyVersions([
        {
          version,
          status: "active",
          publicKey,
          encryptedPrivateKey,
          createdAt: nowIso,
          rotatedAt: null,
        },
        ...baseList,
      ]);
      if (effectiveAccountKeys) {
        setRotatedAccountKeys({
          kdfSalt: effectiveAccountKeys.kdfSalt,
          encryptedPrivateKey,
        });
      }
      privateKeysByVersionRef.current.set(version, privateKeyPkcs8);
      privateKeyRef.current = privateKeyPkcs8;
    },
    [effectiveAccountKeys, effectiveKeyVersions],
  );

  useEffect(() => {
    // Clear key material strictly on page unload/navigation away rather than
    // React empty-deps unmount cleanup so React 19 StrictMode does not false-wipe.
    function handlePageHide() {
      wipeAllRamKeys();
    }

    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, [wipeAllRamKeys]);

  useEffect(() => {
    if (!isUnlocked || autoLockMinutes === 0) {
      return;
    }

    lastActivityRef.current = Date.now();
    const timeoutMs = autoLockMinutes * 60_000;
    let lastTouchWriteMs = lastActivityRef.current;

    function recordActivity() {
      const now = Date.now();
      if (now - lastTouchWriteMs >= 5_000) {
        lastActivityRef.current = now;
        lastTouchWriteMs = now;
      }
    }

    function checkIdleTimeout() {
      if (Date.now() - lastActivityRef.current >= timeoutMs) {
        wipeAllRamKeys();
      }
    }

    window.addEventListener("pointerdown", recordActivity, { passive: true });
    window.addEventListener("keydown", recordActivity);
    window.addEventListener("touchstart", recordActivity, { passive: true });
    window.addEventListener("mousemove", recordActivity, { passive: true });
    document.addEventListener("visibilitychange", checkIdleTimeout);

    const intervalId = window.setInterval(checkIdleTimeout, 15_000);
    return () => {
      window.removeEventListener("pointerdown", recordActivity);
      window.removeEventListener("keydown", recordActivity);
      window.removeEventListener("touchstart", recordActivity);
      window.removeEventListener("mousemove", recordActivity);
      document.removeEventListener("visibilitychange", checkIdleTimeout);
      window.clearInterval(intervalId);
    };
  }, [autoLockMinutes, isUnlocked, wipeAllRamKeys]);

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

  const populateVersionedKeysWithKek = useCallback(
    async (
      kek: CryptoKey,
      fallbackActivePrivateKey: Uint8Array<ArrayBuffer>,
    ) => {
      for (const buf of privateKeysByVersionRef.current.values()) {
        if (buf !== fallbackActivePrivateKey) {
          buf.fill(0);
        }
      }
      privateKeysByVersionRef.current.clear();

      let activeUnwrapped: Uint8Array<ArrayBuffer> | null = null;
      for (const entry of effectiveKeyVersions) {
        try {
          const pk = await unwrapPrivateKeyWithKek(
            decodeBase64Url(entry.encryptedPrivateKey),
            kek,
          );
          privateKeysByVersionRef.current.set(entry.version, pk);
          if (entry.status === "active") {
            activeUnwrapped = pk;
          }
        } catch {
          // Historical key wrapped under an older password before recovery remains skipped.
        }
      }

      if (activeUnwrapped) {
        if (fallbackActivePrivateKey !== activeUnwrapped) {
          fallbackActivePrivateKey.fill(0);
        }
        privateKeyRef.current = activeUnwrapped;
      } else {
        privateKeysByVersionRef.current.set(
          activeKeyVersion,
          fallbackActivePrivateKey,
        );
        privateKeyRef.current = fallbackActivePrivateKey;
      }
    },
    [activeKeyVersion, effectiveKeyVersions],
  );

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
        privateKeyRef.current = null;
      }
      await populateVersionedKeysWithKek(kek, unwrappedPrivateKey);
      kekRef.current = kek;
      setIsUnlocked(true);
    },
    [populateVersionedKeysWithKek],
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
        privateKeyRef.current = null;
      }
      await populateVersionedKeysWithKek(
        recovered.kek,
        recovered.privateKeyPkcs8,
      );
      kekRef.current = recovered.kek;
      setIsUnlocked(true);
    } finally {
      prfOutput.fill(0);
    }
  }, [populateVersionedKeysWithKek, userId]);

  const openUnlockModal = useCallback(() => {
    setIsUnlockModalOpen(true);
  }, []);

  const closeUnlockModal = useCallback(() => {
    setIsUnlockModalOpen(false);
  }, []);

  const getPrivateKey = useCallback(
    (version?: number) => {
      if (version !== undefined) {
        return (
          privateKeysByVersionRef.current.get(version) ??
          (version === activeKeyVersion ? privateKeyRef.current : null)
        );
      }
      return privateKeyRef.current;
    },
    [activeKeyVersion],
  );
  const getKek = useCallback(() => kekRef.current, []);

  const value = useMemo<VaultKeyContextValue>(
    () => ({
      userId,
      accountKeys: effectiveAccountKeys,
      keyVersions: effectiveKeyVersions,
      activeKeyVersion,
      canUnlockWithPassword,
      canUnlockWithPasskeyPrf,
      isUnlocked,
      autoLockMinutes,
      setAutoLockMinutes,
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
      addRotatedIdentityKey,
      lockKeys,
    }),
    [
      userId,
      effectiveAccountKeys,
      effectiveKeyVersions,
      activeKeyVersion,
      canUnlockWithPassword,
      canUnlockWithPasskeyPrf,
      isUnlocked,
      autoLockMinutes,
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
      addRotatedIdentityKey,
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
