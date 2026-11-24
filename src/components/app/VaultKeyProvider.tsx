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
import {
  decodeBase64Url,
  deriveSplitPasswordKeys,
  unwrapPrivateKeyWithKek,
} from "@/lib/crypto";

export interface UnlockVaultParams {
  password: string;
  kdfSaltB64: string;
  encryptedPrivateKeyB64: string;
}

interface VaultKeyContextValue {
  isUnlocked: boolean;
  getPrivateKey: () => Uint8Array<ArrayBuffer> | null;
  getKek: () => CryptoKey | null;
  unlockWithPassword: (params: UnlockVaultParams) => Promise<void>;
  lockKeys: () => void;
}

const VaultKeyContext = createContext<VaultKeyContextValue | null>(null);

export function VaultKeyProvider({ children }: { children: ReactNode }) {
  const privateKeyRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const kekRef = useRef<CryptoKey | null>(null);
  const [isUnlocked, setIsUnlocked] = useState(false);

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
        kek
      );

      if (privateKeyRef.current) {
        privateKeyRef.current.fill(0);
      }
      privateKeyRef.current = unwrappedPrivateKey;
      kekRef.current = kek;
      setIsUnlocked(true);
    },
    []
  );

  const getPrivateKey = useCallback(() => privateKeyRef.current, []);
  const getKek = useCallback(() => kekRef.current, []);

  const value = useMemo<VaultKeyContextValue>(
    () => ({
      isUnlocked,
      getPrivateKey,
      getKek,
      unlockWithPassword,
      lockKeys,
    }),
    [isUnlocked, getPrivateKey, getKek, unlockWithPassword, lockKeys]
  );

  return (
    <VaultKeyContext.Provider value={value}>{children}</VaultKeyContext.Provider>
  );
}

export function useVaultKey(): VaultKeyContextValue {
  const ctx = useContext(VaultKeyContext);
  if (!ctx) {
    throw new Error("useVaultKey must be used within a VaultKeyProvider");
  }
  return ctx;
}
