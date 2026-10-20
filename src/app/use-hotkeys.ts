import { useEffect, useEffectEvent } from 'react';

/**
 * Handlers keyed by chord: optional `mod+` (⌘ or Ctrl) and `shift+` prefixes, then the
 * `KeyboardEvent.key` with letters lower-cased, e.g. `p`, `shift+ArrowLeft`, `mod+shift+z`.
 */
export type Hotkeys = Readonly<Record<string, (event: KeyboardEvent) => void>>;

const TEXT_ENTRY =
  'textarea, select, [contenteditable="true"], input:not([type="range"]):not([type="checkbox"]):not([type="radio"])';
const ARROW_OWNER = 'input[type="range"], [role="slider"], [role="radiogroup"], [role="group"]';

/**
 * Whether the app should handle this key: not while typing into a field or while a modal is
 * open, and plain keys stay with sliders and segmented controls that use the arrows.
 */
export function isOutsideTyping(event: KeyboardEvent): boolean {
  const target = event.target instanceof Element ? event.target : null;
  if ((target?.closest(TEXT_ENTRY) ?? null) !== null) {
    return false;
  }
  const plain = !event.metaKey && !event.ctrlKey;
  if (plain && (target?.closest(ARROW_OWNER) ?? null) !== null) {
    return false;
  }
  return document.querySelector('[role="dialog"], [role="alertdialog"]') === null;
}

export function chordOf(event: KeyboardEvent): string {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const mod = event.metaKey || event.ctrlKey ? 'mod+' : '';
  const letterOrNamed = key.length > 1 || /[a-z]/u.test(key);
  const shift = event.shiftKey && letterOrNamed ? 'shift+' : '';
  return `${mod}${shift}${key}`;
}

/** Window-level shortcuts for the current screen. */
export function useHotkeys(hotkeys: Hotkeys): void {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || !isOutsideTyping(event)) {
      return;
    }
    const handler = hotkeys[chordOf(event)];
    if (handler !== undefined) {
      event.preventDefault();
      handler(event);
    }
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent): void => {
      onKeyDown(event);
    };
    globalThis.addEventListener('keydown', listener);
    return () => {
      globalThis.removeEventListener('keydown', listener);
    };
  }, []);
}
