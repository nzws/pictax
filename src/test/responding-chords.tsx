import { act, render } from '@testing-library/react';

import { SHORTCUTS, useShortcutsById } from '../app/shortcuts';
import type { ScreenId, ShortcutInput } from '../app/shortcuts';

const NAMED_KEYS = [
  'Enter',
  'Escape',
  ' ',
  'Tab',
  'Backspace',
  'Delete',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
];
/** Space through tilde: every printable ASCII character. */
const PRINTABLE = Array.from({ length: 95 }, (_, index) => String.fromCodePoint(32 + index));
const MODIFIERS: readonly KeyboardEventInit[] = [
  {},
  { shiftKey: true },
  { metaKey: true },
  { metaKey: true, shiftKey: true },
  { ctrlKey: true },
];

/**
 * Every chord a screen's shortcut handlers respond to, found by pressing every named and
 * printable key with every modifier combination.
 */
export function respondingChords(screenId: ScreenId): Set<string> {
  const fired = new Set<string>();
  const handlers = Object.fromEntries(
    Object.keys(SHORTCUTS[screenId].keys).map((id) => [
      id,
      ({ chord }: ShortcutInput) => {
        fired.add(chord);
      },
    ]),
  );
  function Probe(): null {
    useShortcutsById(screenId, handlers);
    return null;
  }
  const { unmount } = render(<Probe />);
  for (const key of new Set([...NAMED_KEYS, ...PRINTABLE])) {
    for (const modifiers of MODIFIERS) {
      act(() => {
        document.body.dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifiers }),
        );
      });
    }
  }
  unmount();
  return fired;
}
