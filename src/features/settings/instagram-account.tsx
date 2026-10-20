import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { attempt, useBackend } from '../../app/backend-context';
import type { InstagramStatus } from '../../bindings/InstagramStatus';
import { formatDate } from '../../lib/format';
import { Button } from '../../ui/button';
import { Field, INPUT, Row, StatusChip } from './settings-fields';

/** Signing in is two steps: the browser authorizes, then the user pastes where it landed. */
type Step = 'idle' | 'pasteRedirect';

function AccountStatus({
  status,
  busy,
  onConnect,
  onDisconnect,
}: {
  status: InstagramStatus | null;
  busy: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
}): React.JSX.Element {
  if (status === null) {
    return <span className="text-2xs text-ink-3">確認しています</span>;
  }
  if (!status.connected) {
    return (
      <div className="flex items-center gap-2">
        <StatusChip>未接続</StatusChip>
        <Button size="sm" icon="external" disabled={busy} onClick={onConnect}>
          Instagram に接続
        </Button>
      </div>
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <span className="min-w-0 truncate text-[12.5px] font-semibold">@{status.username ?? ''}</span>
      {status.expiresAt === null ? null : (
        <span className="text-2xs text-ink-3 shrink-0">
          有効期限 {formatDate(status.expiresAt)}
        </span>
      )}
      <Button size="sm" tone="quiet" className="ml-auto" onClick={onDisconnect}>
        接続を解除
      </Button>
    </div>
  );
}

/**
 * The Instagram account the app publishes as. Connecting opens Instagram's authorization page
 * in the system browser; the address it redirects to carries the code that finishes sign-in.
 */
export function InstagramAccount({
  prepare,
}: {
  /** Saves the app ID, redirect URI and secret the sign-in reads; false stops the sign-in. */
  prepare: () => Promise<boolean>;
}): React.JSX.Element {
  const backend = useBackend();
  const [status, setStatus] = useState<InstagramStatus | null>(null);
  const [step, setStep] = useState<Step>('idle');
  const [redirect, setRedirect] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      const loaded = await attempt(backend.invoke('instagram_status'));
      if (!cancelled && loaded !== undefined) {
        setStatus(loaded);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [backend]);

  const connect = async (): Promise<void> => {
    setBusy(true);
    const url = (await prepare()) ? await attempt(backend.invoke('instagram_auth_url')) : undefined;
    if (url !== undefined) {
      await attempt(backend.openExternal(url));
      setStep('pasteRedirect');
    }
    setBusy(false);
  };

  const complete = async (): Promise<void> => {
    setBusy(true);
    const connected = await attempt(
      backend.invoke('instagram_complete_auth', { redirectedUrl: redirect }),
    );
    setBusy(false);
    if (connected !== undefined) {
      setStatus(connected);
      setStep('idle');
      setRedirect('');
      toast.success('Instagram に接続しました');
    }
  };

  const disconnect = async (): Promise<void> => {
    const next = await attempt(backend.invoke('instagram_logout'));
    if (next !== undefined) {
      setStatus(next);
    }
  };

  return (
    <>
      <Row label="アカウント">
        <AccountStatus
          status={status}
          busy={busy}
          onConnect={() => {
            void connect();
          }}
          onDisconnect={() => {
            void disconnect();
          }}
        />
      </Row>
      {step === 'pasteRedirect' && status?.connected !== true ? (
        <Field label="移動先のアドレス" hint="許可したあとブラウザに表示されたもの">
          {(id) => (
            <div className="flex items-center gap-2">
              <input
                id={id}
                value={redirect}
                placeholder="https://…?code=…"
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => setRedirect(event.target.value)}
                onKeyDown={(event) => {
                  // Enter here finishes sign-in instead of submitting the settings form.
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void complete();
                  }
                }}
                className={INPUT}
              />
              <Button
                size="sm"
                tone="primary"
                disabled={busy || redirect.trim() === ''}
                onClick={() => {
                  void complete();
                }}
              >
                接続を完了
              </Button>
            </div>
          )}
        </Field>
      ) : null}
    </>
  );
}
