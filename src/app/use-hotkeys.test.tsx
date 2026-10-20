import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { HOTKEY_TARGET, useHotkeys } from './use-hotkeys';
import type { Hotkeys } from './use-hotkeys';

function Screen({ hotkeys, onSave }: { hotkeys: Hotkeys; onSave: () => void }): React.JSX.Element {
  useHotkeys(hotkeys);
  return (
    <>
      <button type="button" onClick={onSave}>
        保存
      </button>
      <button type="button" {...HOTKEY_TARGET} onClick={onSave}>
        写真
      </button>
      <div role="switch" aria-checked="false" tabIndex={0}>
        切り替え
      </div>
    </>
  );
}

/** Renders the screen and returns what happened, in order: shortcuts and button clicks. */
function setup(): string[] {
  const log: string[] = [];
  const record = (entry: string) => (): void => {
    log.push(entry);
  };
  render(
    <Screen
      hotkeys={{
        Enter: record('Enter shortcut'),
        ' ': record('Space shortcut'),
        p: record('P shortcut'),
      }}
      onSave={record('click')}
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

  it('still fire for other keys while a button has focus', async () => {
    const user = userEvent.setup();
    const log = setup();
    screen.getByRole('button', { name: '保存' }).focus();

    await user.keyboard('p');

    expect(log).toStrictEqual(['P shortcut']);
  });

  it('take Enter on a control that is designated for them', async () => {
    const user = userEvent.setup();
    const log = setup();
    screen.getByRole('button', { name: '写真' }).focus();

    await user.keyboard('{Enter}');

    expect(log).toStrictEqual(['Enter shortcut']);
  });

  it('fire when nothing interactive has focus', async () => {
    const user = userEvent.setup();
    const log = setup();

    await user.keyboard('{Enter}');

    expect(log).toStrictEqual(['Enter shortcut']);
  });
});
