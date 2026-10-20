import { AlertDialog } from '@base-ui/react/alert-dialog';
import { Dialog } from '@base-ui/react/dialog';
import { clsx } from 'clsx';
import type { ReactNode } from 'react';

// Modals stack above the queue panel (z-20) and stay centred, since no trigger anchors them.
// They open a few times a session, so they fade in with a slight scale over 200ms ease-out,
// and reduced motion keeps only the fade.
export const MODAL_BACKDROP =
  'fixed inset-0 z-40 bg-black/55 transition-opacity duration-200 ease-(--ease-out) data-starting-style:opacity-0 data-ending-style:opacity-0';
export const MODAL_POPUP =
  'fixed top-1/2 left-1/2 z-50 flex max-h-[min(86vh,760px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-line-strong bg-chrome text-ink shadow-[0_24px_80px_rgb(0_0_0/0.55)] outline-none transition-[opacity,scale] duration-200 ease-(--ease-out) data-starting-style:opacity-0 data-ending-style:opacity-0 motion-safe:data-starting-style:scale-96 motion-safe:data-ending-style:scale-96';

interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  width?: string;
  children: ReactNode;
  footer?: ReactNode;
}

/** A dismissible modal panel: Escape, the backdrop and the close button all close it. */
export function Sheet({
  open,
  onOpenChange,
  title,
  description,
  width = 'w-[560px]',
  children,
  footer,
}: SheetProps): React.JSX.Element {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className={MODAL_BACKDROP} />
        <Dialog.Popup className={clsx(MODAL_POPUP, width, 'max-w-[calc(100vw-48px)]')}>
          <header className="border-line flex items-start justify-between gap-4 border-b px-5 pt-4 pb-3">
            <div className="min-w-0">
              <Dialog.Title className="text-[15px] font-semibold tracking-[-0.01em]">
                {title}
              </Dialog.Title>
              {description === undefined ? null : (
                <Dialog.Description className="text-ink-2 mt-0.5">{description}</Dialog.Description>
              )}
            </div>
            <Dialog.Close
              aria-label="閉じる"
              className="press text-ink-2 hover:text-ink -mr-1.5 grid size-7 place-items-center rounded-md transition-[background-color,transform] duration-150 hover:bg-white/6"
            >
              <svg aria-hidden="true" width="14" height="14" viewBox="0 0 20 20" fill="none">
                <path
                  d="M5.5 5.5l9 9M14.5 5.5l-9 9"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
              </svg>
            </Dialog.Close>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer === undefined ? null : (
            <footer className="border-line bg-well/60 flex justify-end gap-2 border-t px-5 py-3">
              {footer}
            </footer>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

interface ConfirmProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  children?: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  busy?: boolean;
}

/**
 * Explicit confirmation for an irreversible action. An alert dialog: the backdrop does not
 * dismiss it, focus starts on the cancel button, and only the confirm button proceeds.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  confirmLabel,
  onConfirm,
  busy = false,
}: ConfirmProps): React.JSX.Element {
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={MODAL_BACKDROP} />
        <AlertDialog.Popup className={clsx(MODAL_POPUP, 'w-[440px] max-w-[calc(100vw-48px)]')}>
          <div className="px-5 pt-5">
            <AlertDialog.Title className="text-[15px] font-semibold tracking-[-0.01em]">
              {title}
            </AlertDialog.Title>
            <AlertDialog.Description className="text-ink-2 mt-1">
              {description}
            </AlertDialog.Description>
          </div>
          {children === undefined ? null : (
            <div className="min-h-0 overflow-y-auto px-5 pt-4">{children}</div>
          )}
          <div className="flex justify-end gap-2 px-5 pt-5 pb-4">
            <AlertDialog.Close className="press border-line bg-raised hover:bg-hover h-8 rounded-md border px-3.5 text-[13px] transition-[background-color,transform] duration-150">
              キャンセル
            </AlertDialog.Close>
            <button
              type="button"
              disabled={busy}
              onClick={onConfirm}
              className="press bg-accent text-accent-ink h-8 rounded-md px-3.5 text-[13px] font-semibold transition-[filter,transform] duration-150 hover:brightness-110 disabled:opacity-50"
            >
              {confirmLabel}
            </button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
