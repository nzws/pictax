import { useEffect, useEffectEvent } from 'react';

const TEXT_ENTRY =
  'textarea, select, [contenteditable="true"], input:not([type="range"]):not([type="checkbox"]):not([type="radio"])';
const ARROW_OWNER = 'input[type="range"], [role="slider"], [role="radiogroup"], [role="group"]';
/** Controls that act on Enter or Space themselves. */
const INTERACTIVE =
  'button, a[href], input, textarea, select, [contenteditable="true"], [role="button"], [role="menuitem"], [role="slider"], [role="tab"], [role="switch"], [role="option"], [role="checkbox"], [role="radio"]';
/** Marks a control whose Enter and Space belong to the screen shortcuts, like a photo tile. */
export const HOTKEY_TARGET = { 'data-hotkeys': '' } as const;
const ACTIVATION_KEYS = new Set(['Enter', ' ']);

/**
 * Whether the app should handle this key: not while typing into a field or while a modal is
 * open, plain keys stay with sliders and segmented controls that use the arrows, and Enter and
 * Space stay with the focused control they activate unless it is marked with `HOTKEY_TARGET`.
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

/** A keyboard shortcut: the chords that trigger it and what it does, as the help sheet shows it. */
export interface Shortcut {
  /** In `chordOf` form, e.g. `p`, `shift+ArrowLeft`, `mod+shift+z`. */
  readonly chords: readonly string[];
  readonly label: string;
  /** Held rather than pressed: the handler runs on press and again on release. */
  readonly hold?: true;
}

export interface ShortcutScreen {
  readonly title: string;
  readonly keys: Readonly<Record<string, Shortcut>>;
}

const ARROWS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] as const;
const RATINGS = ['0', '1', '2', '3', '4', '5'] as const;

const JUDGE = {
  pick: { chords: ['p'], label: '採用' },
  reject: { chords: ['x'], label: '除外' },
  unreview: { chords: ['u'], label: '未判定に戻す' },
  rate: { chords: RATINGS, label: '星の数（0 で解除）' },
} as const satisfies Record<string, Shortcut>;

/**
 * Every window-level shortcut, by screen. The hotkey handlers, the shortcut sheet and the
 * guide all read this table, so the keys a screen reacts to are the keys the help lists.
 */
export const SHORTCUTS = {
  library: {
    title: 'ライブラリ',
    keys: {
      move: { chords: ARROWS, label: '選択を移動' },
      extend: { chords: ARROWS.map((key) => `shift+${key}`), label: '選択範囲を広げる' },
      ...JUDGE,
      open: { chords: ['Enter'], label: '比較を開く' },
      edit: { chords: ['e'], label: '編集' },
      selectAll: { chords: ['mod+a'], label: 'すべて選択' },
      clear: { chords: ['Escape'], label: '選択を解除' },
    },
  },
  compare: {
    title: '比較',
    keys: {
      move: { chords: ['ArrowLeft', 'ArrowRight'], label: '前後の写真' },
      zoom: { chords: [' '], label: '100%表示' },
      ...JUDGE,
      edit: { chords: ['e', 'Enter'], label: '編集' },
      back: { chords: ['Escape'], label: 'ライブラリへ戻る' },
    },
  },
  editor: {
    title: '編集',
    keys: {
      showOriginal: { chords: ['\\'], label: '補正前を表示（長押し）', hold: true },
      undo: { chords: ['mod+z'], label: '取り消す' },
      redo: { chords: ['mod+shift+z'], label: 'やり直す' },
      back: { chords: ['Escape'], label: '戻る' },
    },
  },
  guide: {
    title: '使い方ガイド',
    keys: {
      next: { chords: ['ArrowRight'], label: '次へ' },
      previous: { chords: ['ArrowLeft'], label: '戻る' },
      skip: { chords: ['Escape'], label: 'スキップ' },
    },
  },
  global: {
    title: 'すべての画面',
    keys: {
      help: { chords: ['?'], label: 'キーボードショートカット' },
    },
  },
} as const satisfies Record<string, ShortcutScreen>;

export type ScreenId = keyof typeof SHORTCUTS;

/** What a shortcut handler learns: the chord that fired it, and for a hold, whether it is down. */
export interface ShortcutInput {
  chord: string;
  down: boolean;
}

export type ShortcutHandler = (input: ShortcutInput) => void;

export type ShortcutHandlers<Screen extends ScreenId> = {
  readonly [Id in keyof (typeof SHORTCUTS)[Screen]['keys']]: ShortcutHandler;
};

function isScreenId(id: string): id is ScreenId {
  return Object.hasOwn(SHORTCUTS, id);
}

/** Screens in the order the help lists them. */
export const SCREEN_IDS: readonly ScreenId[] = Object.keys(SHORTCUTS).filter((id) =>
  isScreenId(id),
);

const KEY_NAMES: Readonly<Record<string, string>> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Enter: 'Enter',
  Escape: 'Esc',
  ' ': 'Space',
};

/** How a chord is printed on a key cap: `mod+shift+z` is `⇧⌘Z`, `shift+ArrowLeft` is `⇧←`. */
export function chordLabel(chord: string): string {
  const parts = chord.split('+');
  const key = parts.at(-1) ?? '';
  const shift = parts.includes('shift') ? '⇧' : '';
  const mod = parts.includes('mod') ? '⌘' : '';
  return `${shift}${mod}${KEY_NAMES[key] ?? key.toUpperCase()}`;
}

const ARIA_KEY_NAMES: Readonly<Record<string, string>> = { ' ': 'Space' };

/**
 * A shortcut's chords in `aria-keyshortcuts` syntax, space-separated alternatives, e.g.
 * `mod+shift+z` is `Shift+Meta+Z`.
 */
export function ariaKeyshortcuts(shortcut: Shortcut): string {
  return shortcut.chords
    .map((chord) => {
      const parts = chord.split('+');
      const key = parts.at(-1) ?? '';
      const modifiers = [
        parts.includes('shift') ? 'Shift' : null,
        parts.includes('mod') ? 'Meta' : null,
      ].filter((modifier) => modifier !== null);
      const name = ARIA_KEY_NAMES[key] ?? (key.length === 1 ? key.toUpperCase() : key);
      return [...modifiers, name].join('+');
    })
    .join(' ');
}

/** The key a control's label shows, e.g. `P` for 採用: the shortcut's first chord. */
export function labelKey(shortcut: Shortcut): string {
  return chordLabel(shortcut.chords[0] ?? '');
}

/** A tooltip or label with its key, e.g. `取り消す (⌘Z)`. */
export function withKey(label: string, shortcut: Shortcut): string {
  return `${label} (${labelKey(shortcut)})`;
}

/** A one-line reminder of some keys for a toolbar, e.g. `←→ 前後の写真`. */
export function shortcutHint(shortcuts: readonly Shortcut[]): string {
  return shortcuts
    .map((shortcut) => {
      const caps = shortcut.chords.map((chord) => chordLabel(chord));
      const separator = caps.every((cap) => cap.length === 1) ? '' : '/';
      return `${caps.join(separator)} ${shortcut.label}`;
    })
    .join('　');
}

/** The id of the shortcut on `screen` that `event` presses, for a modal handling its own keys. */
export function shortcutIdFor(screen: ScreenId, event: KeyboardEvent): string | undefined {
  return findShortcut(SHORTCUTS[screen].keys, chordOf(event))?.[0];
}

function findShortcut(
  keys: Readonly<Record<string, Shortcut>>,
  chord: string,
): [string, Shortcut] | undefined {
  return Object.entries(keys).find(([, shortcut]) => shortcut.chords.includes(chord));
}

/** Binds a screen's shortcuts from `SHORTCUTS` to the window while the screen is mounted. */
export function useShortcuts<Screen extends ScreenId>(
  screen: Screen,
  handlers: ShortcutHandlers<Screen>,
): void {
  useShortcutsById(screen, handlers);
}

/**
 * `useShortcuts` with handlers looked up by id at run time; a missing handler ignores its keys.
 * Screens use `useShortcuts`, which makes them handle every shortcut the table lists.
 */
export function useShortcutsById(
  screen: ScreenId,
  byId: Readonly<Record<string, ShortcutHandler>>,
): void {
  const keys: Readonly<Record<string, Shortcut>> = SHORTCUTS[screen].keys;
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || !isOutsideTyping(event)) {
      return;
    }
    const chord = chordOf(event);
    const found = findShortcut(keys, chord);
    if (found === undefined) {
      return;
    }
    const [id, shortcut] = found;
    event.preventDefault();
    if (shortcut.hold !== true || !event.repeat) {
      byId[id]?.({ chord, down: true });
    }
  });
  const onKeyUp = useEffectEvent((event: KeyboardEvent) => {
    const chord = chordOf(event);
    const found = findShortcut(keys, chord);
    if (found?.[1].hold === true) {
      byId[found[0]]?.({ chord, down: false });
    }
  });
  const releaseAll = useEffectEvent(() => {
    for (const [id, shortcut] of Object.entries(keys)) {
      if (shortcut.hold === true) {
        byId[id]?.({ chord: shortcut.chords[0] ?? '', down: false });
      }
    }
  });
  useEffect(() => {
    const down = (event: KeyboardEvent): void => {
      onKeyDown(event);
    };
    const up = (event: KeyboardEvent): void => {
      onKeyUp(event);
    };
    const blur = (): void => {
      releaseAll();
    };
    globalThis.addEventListener('keydown', down);
    globalThis.addEventListener('keyup', up);
    globalThis.addEventListener('blur', blur);
    return () => {
      globalThis.removeEventListener('keydown', down);
      globalThis.removeEventListener('keyup', up);
      globalThis.removeEventListener('blur', blur);
    };
  }, []);
}
