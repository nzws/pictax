import { clsx } from 'clsx';

import { chordLabel, labelKey } from '../app/shortcuts';
import type { Shortcut } from '../app/shortcuts';

/** One key chord drawn as a key cap, e.g. `mod+shift+z` as `⇧⌘Z`. */
export function Kbd({
  chord,
  className,
}: {
  chord: string;
  className?: string;
}): React.JSX.Element {
  return (
    <kbd
      className={clsx(
        'tabular border-line-strong bg-raised text-ink inline-grid h-5 min-w-5 place-items-center rounded-[4px] border px-1 font-sans text-[11px] leading-none shadow-[inset_0_-1px_0_rgb(0_0_0/0.35)]',
        className,
      )}
    >
      {chordLabel(chord)}
    </kbd>
  );
}

/**
 * The `(K)` after a control's label. Hidden from the accessible name because the control
 * carries the same key in `aria-keyshortcuts`, which assistive technology announces as a
 * shortcut; the name stays the action word that speech control users say.
 */
export function KeyHint({ shortcut }: { shortcut: Shortcut }): React.JSX.Element {
  return (
    <span aria-hidden="true" className="tabular font-normal opacity-55">
      ({labelKey(shortcut)})
    </span>
  );
}
