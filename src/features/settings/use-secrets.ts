import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { attempt, useBackend } from '../../app/backend-context';
import type { SecretKind } from '../../bindings/SecretKind';

const SECRET_KINDS: readonly SecretKind[] = ['instagramClientSecret', 'stagingSecretAccessKey'];
const NO_SECRETS: Record<SecretKind, string> = {
  instagramClientSecret: '',
  stagingSecretAccessKey: '',
};

/**
 * Keychain secrets: what the user typed (stored on save), and whether the keychain holds each.
 * The stored values themselves never reach the UI.
 */
export function useSecrets(): {
  typed: Record<SecretKind, string>;
  stored: Record<SecretKind, boolean | null>;
  type: (kind: SecretKind, value: string) => void;
  persist: () => Promise<boolean>;
  remove: (kind: SecretKind, label: string) => Promise<void>;
} {
  const backend = useBackend();
  const [typed, setTyped] = useState(NO_SECRETS);
  const [stored, setStored] = useState<Record<SecretKind, boolean | null>>({
    instagramClientSecret: null,
    stagingSecretAccessKey: null,
  });
  const record = (kind: SecretKind, present: boolean): void => {
    setStored((current) => ({ ...current, [kind]: present }));
  };

  useEffect(() => {
    let cancelled = false;
    const load = async (kind: SecretKind): Promise<void> => {
      const present = await attempt(backend.invoke('has_secret', { kind }));
      if (!cancelled && present !== undefined) {
        setStored((current) => ({ ...current, [kind]: present }));
      }
    };
    for (const kind of SECRET_KINDS) {
      void load(kind);
    }
    return () => {
      cancelled = true;
    };
  }, [backend]);

  return {
    typed,
    stored,
    type: (kind, value) => {
      setTyped((current) => ({ ...current, [kind]: value }));
    },
    persist: async () => {
      const entered = SECRET_KINDS.filter((kind) => typed[kind].trim() !== '');
      const results = await Promise.all(
        entered.map((kind) => attempt(backend.invoke('set_secret', { kind, value: typed[kind] }))),
      );
      const failed = new Set(entered.filter((_, index) => results[index] === undefined));
      for (const kind of entered) {
        if (!failed.has(kind)) {
          record(kind, true);
        }
      }
      setTyped((current) => ({
        instagramClientSecret: failed.has('instagramClientSecret')
          ? current.instagramClientSecret
          : '',
        stagingSecretAccessKey: failed.has('stagingSecretAccessKey')
          ? current.stagingSecretAccessKey
          : '',
      }));
      return failed.size === 0;
    },
    remove: async (kind, label) => {
      if ((await attempt(backend.invoke('set_secret', { kind, value: '' }))) !== undefined) {
        record(kind, false);
        toast.success(`${label}を削除しました`);
      }
    },
  };
}
