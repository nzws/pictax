import { clsx } from 'clsx';

import { chordLabel } from '../app/shortcuts';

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
