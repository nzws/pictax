import { act, fireEvent, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { respondingChords } from '../test/responding-chords';
import { HOTKEY_TARGET } from './key-events';
import { SCREEN_IDS, SHORTCUTS, chordLabel, useShortcuts } from './shortcuts';
import type { Shortcut, ShortcutInput } from './shortcuts';

function CompareKeys({ onKey }: { onKey: (id: string) => void }): React.JSX.Element {
  const record =
    (id: string) =>
    ({ chord }: ShortcutInput): void => {
      onKey(`${id} ${chord}`);
    };
  useShortcuts('compare', {
    move: record('move'),
    zoom: record('zoom'),
    pick: record('pick'),
    reject: record('reject'),
    unreview: record('unreview'),
    rate: record('rate'),
    edit: record('edit'),
    hideGroup: record('hideGroup'),
    back: record('back'),
  });
  return (
    <>
      <button type="button" onClick={() => onKey('click')}>
        保存
      </button>
      <button type="button" {...HOTKEY_TARGET} onClick={() => onKey('click')}>
        写真
      </button>
      <div role="switch" aria-checked="false" tabIndex={0}>
        切り替え
      </div>
    </>
  );
}

/** Renders a screen on the compare shortcuts and returns what happened, in order. */
function setup(): string[] {
  const log: string[] = [];
  render(
    <CompareKeys
      onKey={(entry) => {
        log.push(entry);
      }}
    />,
  );
  return log;
}

describe('screen shortcuts', () => {
  it('leave Enter and Space to the focused button', async () => {
    const user = userEvent.setup();
    const log = setup();
    screen.getByRole('button', { name: '保存' }).focus();

    await user.keyboard('{Enter}');
    await user.keyboard(' ');

    expect(log).toStrictEqual(['click', 'click']);
  });

  it('leave Space to a focused ARIA control', async () => {
    const user = userEvent.setup();
    const log = setup();
    screen.getByRole('switch').focus();

    await user.keyboard(' ');

    expect(log).toStrictEqual([]);
  });

  it('toggle the group once per press of H, ignoring key repeat', () => {
    const log = setup();

    fireEvent.keyDown(document.body, { key: 'h', code: 'KeyH' });
    fireEvent.keyDown(document.body, { key: 'h', code: 'KeyH', repeat: true });
    fireEvent.keyDown(document.body, { key: 'h', code: 'KeyH', repeat: true });

    expect(log).toStrictEqual(['hideGroup h']);
  });

  it('still fire for other keys while a button has focus', async () => {
    const user = userEvent.setup();
    const log = setup();
    screen.getByRole('button', { name: '保存' }).focus();

    await user.keyboard('p');

    expect(log).toStrictEqual(['pick p']);
  });

  it('take Enter on a control that is designated for them', async () => {
    const user = userEvent.setup();
    const log = setup();
    screen.getByRole('button', { name: '写真' }).focus();

    await user.keyboard('{Enter}');

    expect(log).toStrictEqual(['edit Enter']);
  });

  it('fire when nothing interactive has focus', async () => {
    const user = userEvent.setup();
    const log = setup();

    await user.keyboard('{Enter}3');

    expect(log).toStrictEqual(['edit Enter', 'rate 3']);
  });
});

function HoldKeys({ onKey }: { onKey: (entry: string) => void }): React.JSX.Element {
  const record =
    (id: string) =>
    ({ down }: ShortcutInput): void => {
      onKey(`${id} ${down ? 'down' : 'up'}`);
    };
  useShortcuts('editor', {
    showOriginal: record('showOriginal'),
    undo: record('undo'),
    redo: record('redo'),
    back: record('back'),
    grid: record('grid'),
    autoStraighten: record('autoStraighten'),
  });
  return <p>編集</p>;
}

function pressBackslash(type: string, repeat = false): void {
  act(() => {
    document.body.dispatchEvent(
      new KeyboardEvent(type, { key: '\\', repeat, bubbles: true, cancelable: true }),
    );
  });
}

describe('held shortcuts', () => {
  it('report the press once and the release, and release when the window loses focus', () => {
    const log: string[] = [];
    render(
      <HoldKeys
        onKey={(entry) => {
          log.push(entry);
        }}
      />,
    );
    pressBackslash('keydown');
    pressBackslash('keydown', true);
    pressBackslash('keydown', true);
    pressBackslash('keyup');
    pressBackslash('keydown');
    act(() => {
      globalThis.dispatchEvent(new Event('blur'));
    });

    expect(log).toStrictEqual([
      'showOriginal down',
      'showOriginal up',
      'showOriginal down',
      'showOriginal up',
    ]);
  });
});

describe('shortcut table', () => {
  it.each(SCREEN_IDS)('is exactly what the %s handlers respond to', (screenId) => {
    const keys: Readonly<Record<string, Shortcut>> = SHORTCUTS[screenId].keys;
    const listed = Object.values(keys).flatMap((shortcut) => shortcut.chords);
    expect(new Set(listed).size).toBe(listed.length);
    expect(respondingChords(screenId)).toStrictEqual(new Set(listed));
  });

  it('prints chords the way the keys are labelled on a Mac', () => {
    expect(
      ['mod+shift+z', 'shift+ArrowLeft', 'Escape', ' ', 'p', '?', '\\'].map((chord) =>
        chordLabel(chord),
      ),
    ).toStrictEqual(['⇧⌘Z', '⇧←', 'Esc', 'Space', 'P', '?', '\\']);
  });
});
