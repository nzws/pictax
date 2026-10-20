import { Dialog } from '@base-ui/react/dialog';
import { clsx } from 'clsx';
import { useEffect, useRef, useState } from 'react';

import type { Backend } from '../../api/backend';
import { attempt, useBackend } from '../../app/backend-context';
import { SHORTCUTS, shortcutIdFor } from '../../app/shortcuts';
import type { Shortcut } from '../../app/shortcuts';
import { useApp } from '../../app/store';
import { Button } from '../../ui/button';
import type { IconName } from '../../ui/icon';
import { MODAL_BACKDROP, MODAL_POPUP } from '../../ui/sheet';
import { addLibraryFolder } from '../library/empty-library';
import { GuideKey, STEPS } from './guide-steps';

const LAST = STEPS.length - 1;

interface Position {
  index: number;
  /** Which way the last move went, so the new step slides in from that side. */
  direction: 'forward' | 'back';
}

const START: Position = { index: 0, direction: 'forward' };

/** Where the guide ends: a first launch ends by adding a folder; a library with one just closes. */
type Ending = { kind: 'addFolder'; run: () => void } | { kind: 'done' };

interface Action {
  label: string;
  icon?: IconName | undefined;
  shortcut?: Shortcut | undefined;
  run: () => void;
}

const KEYS = SHORTCUTS.guide.keys;

interface StepContext {
  index: number;
  ending: Ending;
  next: () => void;
  close: () => void;
}

/** The footer buttons for a step: the dismiss button (if any) and the primary action. */
function actionsFor({ index, ending, next, close }: StepContext): {
  dismiss: Action | null;
  primary: Action;
} {
  if (index < LAST) {
    return {
      dismiss: { label: 'スキップ', shortcut: KEYS.skip, run: close },
      primary: { label: '次へ', shortcut: KEYS.next, run: next },
    };
  }
  if (ending.kind === 'addFolder') {
    return {
      dismiss: { label: 'あとで', shortcut: KEYS.skip, run: close },
      primary: { label: 'フォルダを追加', icon: 'folderPlus', run: ending.run },
    };
  }
  return { dismiss: null, primary: { label: '完了', run: close } };
}

function Progress({ index }: { index: number }): React.JSX.Element {
  return (
    <div className="flex items-center gap-2.5">
      <ol aria-hidden="true" className="flex gap-1">
        {STEPS.map((step, position) => (
          <li
            key={step.title}
            className={clsx(
              'h-1 w-4 rounded-full transition-colors duration-200',
              position === index && 'bg-accent',
              position < index && 'bg-ink-3',
              position > index && 'bg-white/10',
            )}
          />
        ))}
      </ol>
      <span className="tabular text-2xs text-ink-3">
        {index + 1} / {STEPS.length}
      </span>
    </div>
  );
}

/** Marks the guide as seen, so it does not open by itself again. */
async function markSeen(backend: Backend): Promise<void> {
  const settings = await attempt(backend.invoke('get_settings'));
  if (settings !== undefined && !settings.onboardingCompleted) {
    await attempt(
      backend.invoke('update_settings', { settings: { ...settings, onboardingCompleted: true } }),
    );
  }
}

/** Opens the guide once settings say it has not been seen yet. */
function useFirstLaunch(): void {
  const backend = useBackend();
  const setHelp = useApp((state) => state.setHelp);
  useEffect(() => {
    let live = true;
    const check = async (): Promise<void> => {
      const settings = await attempt(backend.invoke('get_settings'));
      if (live && settings?.onboardingCompleted === false) {
        setHelp('guide');
      }
    };
    void check();
    return () => {
      live = false;
    };
  }, [backend, setHelp]);
}

/** The current step, starting over each time the guide opens. */
function useStep(open: boolean): [Position, (direction: Position['direction']) => void] {
  const [position, setPosition] = useState(START);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setPosition(START);
    }
  }
  const go = (direction: Position['direction']): void => {
    const index = position.index + (direction === 'forward' ? 1 : -1);
    if (index >= 0 && index <= LAST) {
      setPosition({ index, direction });
    }
  };
  return [position, go];
}

/**
 * The step-by-step guide to the workflow. It opens by itself on first launch and from the help
 * menu; closing it any way (finish, skip, Escape) records it as seen. ← and → page through it.
 */
export function Guide(): React.JSX.Element {
  const backend = useBackend();
  const help = useApp((state) => state.help);
  const setHelp = useApp((state) => state.setHelp);
  const empty = useApp((state) => state.roots.length === 0);
  const primaryRef = useRef<HTMLButtonElement | null>(null);
  const open = help === 'guide';
  const [{ index, direction }, go] = useStep(open);
  useFirstLaunch();

  const close = (): void => {
    setHelp('closed');
    void markSeen(backend);
  };
  const ending: Ending = empty
    ? {
        kind: 'addFolder',
        run: () => {
          close();
          void addLibraryFolder(backend);
        },
      }
    : { kind: 'done' };
  const { dismiss, primary } = actionsFor({
    index,
    ending,
    next: () => go('forward'),
    close,
  });
  const step = STEPS[index];

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          close();
        }
      }}
      disablePointerDismissal
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={MODAL_BACKDROP} />
        <Dialog.Popup
          aria-label="使い方ガイド"
          initialFocus={primaryRef}
          className={clsx(MODAL_POPUP, 'w-[600px] max-w-[calc(100vw-48px)]')}
          onKeyDown={(event) => {
            // Escape (skip) is left to the dialog, which closes on it.
            const id = shortcutIdFor('guide', event.nativeEvent);
            if (id === 'next' || id === 'previous') {
              event.preventDefault();
              go(id === 'next' ? 'forward' : 'back');
            }
          }}
        >
          {step === undefined ? null : (
            <div
              key={index}
              className="guide-step flex min-h-0 flex-col"
              data-direction={direction}
            >
              <div
                aria-hidden="true"
                className="border-line bg-surround grid h-[216px] shrink-0 place-items-center overflow-hidden border-b"
              >
                <step.Stage />
              </div>
              <div className="flex min-h-[172px] flex-col px-6 pt-5 pb-4">
                <h2 className="text-[17px] leading-tight font-semibold tracking-[-0.015em]">
                  {step.title}
                </h2>
                <p className="text-ink-2 mt-2 text-[13px] leading-[1.65] text-pretty [word-break:auto-phrase]">
                  {step.body}
                </p>
                {step.keys === undefined ? null : (
                  <ul aria-label="キー操作" className="mt-3.5 flex flex-wrap gap-x-4 gap-y-2">
                    {step.keys.map((shortcut) => (
                      <GuideKey key={shortcut.label} shortcut={shortcut} />
                    ))}
                  </ul>
                )}
                {step.note === undefined ? null : <div className="mt-3.5">{step.note}</div>}
              </div>
            </div>
          )}
          <footer className="border-line bg-well/60 flex items-center gap-2 border-t px-5 py-3">
            <Progress index={index} />
            <div className="flex-1" />
            {dismiss === null ? null : (
              <Button tone="quiet" shortcut={dismiss.shortcut} onClick={() => dismiss.run()}>
                {dismiss.label}
              </Button>
            )}
            {index === 0 ? null : (
              <Button shortcut={KEYS.previous} onClick={() => go('back')}>
                {KEYS.previous.label}
              </Button>
            )}
            <Button
              ref={primaryRef}
              tone="primary"
              icon={primary.icon}
              shortcut={primary.shortcut}
              onClick={() => primary.run()}
            >
              {primary.label}
            </Button>
          </footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
