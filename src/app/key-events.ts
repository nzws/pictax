const TEXT_ENTRY =
  'textarea, select, [contenteditable="true"], input:not([type="range"]):not([type="checkbox"]):not([type="radio"])';
const ARROW_OWNER = 'input[type="range"], [role="slider"], [role="radiogroup"], [role="group"]';
/** Controls that act on Enter or Space themselves. */
const INTERACTIVE =
  'button, a[href], input, textarea, select, [contenteditable="true"], [role="button"], [role="menuitem"], [role="slider"], [role="tab"], [role="switch"], [role="option"], [role="checkbox"], [role="radio"]';
/** Marks a control whose Enter and Space belong to the screen shortcuts, like a photo tile. */
export const HOTKEY_TARGET = { 'data-hotkeys': '' } as const;
const ACTIVATION_KEYS = new Set(['Enter', ' ']);
/** Keys sliders and segmented controls use to move their own value or focus. */
const OWNED_NAVIGATION_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);

/**
 * Whether the app should handle this key: not while typing into a field or while a modal is
 * open, navigation keys stay with sliders and segmented controls that use them, and Enter and
 * Space stay with the focused control they activate unless it is marked with `HOTKEY_TARGET`.
 */
export function isOutsideTyping(event: KeyboardEvent): boolean {
  const target = event.target instanceof Element ? event.target : null;
  if ((target?.closest(TEXT_ENTRY) ?? null) !== null) {
    return false;
  }
  const plain = !event.metaKey && !event.ctrlKey;
  if (
    plain &&
    OWNED_NAVIGATION_KEYS.has(event.key) &&
    (target?.closest(ARROW_OWNER) ?? null) !== null
  ) {
    return false;
  }
  const control = target?.closest(INTERACTIVE) ?? null;
  if (
    plain &&
    ACTIVATION_KEYS.has(event.key) &&
    control !== null &&
    !control.matches('[data-hotkeys]')
  ) {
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
