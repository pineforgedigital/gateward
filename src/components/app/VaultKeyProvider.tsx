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
  unwrapPrivateKeyWithKek,
} from "@/lib/crypto";

export interface VaultAccountKeys {
  kdfSalt: string | null;
  encryptedPrivateKey: string;
}

export interface UnlockVaultParams {
  password: string;
  kdfSaltB64: string;
  encryptedPrivateKeyB64: string;
}

interface VaultKeyContextValue {
  userId: string | null;
  canUnlockWithPassword: boolean;
  isUnlocked: boolean;
  isUnlockModalOpen: boolean;
  openUnlockModal: () => void;
  closeUnlockModal: () => void;
  getPrivateKey: () => Uint8Array<ArrayBuffer> | null;
  getKek: () => CryptoKey | null;
  unlockWithPassword: (params: UnlockVaultParams) => Promise<void>;
  unlockWithAccountPassword: (password: string) => Promise<void>;
  lockKeys: () => void;
}

const VaultKeyContext = createContext<VaultKeyContextValue | null>(null);

interface VaultKeyProviderProps {
  children: ReactNode;
  userId?: string | null;
  accountKeys?: VaultAccountKeys | null;
}

export function VaultKeyProvider({
  children,
  userId = null,
  accountKeys = null,
}: VaultKeyProviderProps) {
  const privateKeyRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const kekRef = useRef<CryptoKey | null>(null);
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [isUnlockModalOpen, setIsUnlockModalOpen] = useState(false);

  const lockKeys = useCallback(() => {
    if (privateKeyRef.current) {
      privateKeyRef.current.fill(0);
      privateKeyRef.current = null;
    }
    kekRef.current = null;
    setIsUnlocked(false);
  }, []);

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

  const canUnlockWithPassword = Boolean(accountKeys?.kdfSalt);

  const unlockWithAccountPassword = useCallback(
    async (password: string) => {
      if (!accountKeys?.kdfSalt) {
        throw new Error(
          "Account password key slot is unavailable for local unlock.",
        );
      }
      try {
        await unlockWithPassword({
          password,
          kdfSaltB64: accountKeys.kdfSalt,
          encryptedPrivateKeyB64: accountKeys.encryptedPrivateKey,
        });
      } catch {
        throw new Error(
          "Could not unlock your vault keys. Check your account password.",
        );
      }
    },
    [accountKeys, unlockWithPassword],
  );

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
      canUnlockWithPassword,
      isUnlocked,
      isUnlockModalOpen,
      openUnlockModal,
      closeUnlockModal,
      getPrivateKey,
      getKek,
      unlockWithPassword,
      unlockWithAccountPassword,
      lockKeys,
    }),
    [
      userId,
      canUnlockWithPassword,
      isUnlocked,
      isUnlockModalOpen,
      openUnlockModal,
      closeUnlockModal,
      getPrivateKey,
      getKek,
      unlockWithPassword,
      unlockWithAccountPassword,
      lockKeys,
    ],
  );

  return (
    <VaultKeyContext.Provider value={value}>
      {children}
      <VaultUnlockModal
        isOpen={isUnlockModalOpen}
        canUnlock={canUnlockWithPassword}
        onUnlock={unlockWithAccountPassword}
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
