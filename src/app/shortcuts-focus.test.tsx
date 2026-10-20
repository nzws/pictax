import { act, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { Segmented } from '../ui/segmented';
import { useShortcutsById } from './shortcuts';
import type { ShortcutInput } from './shortcuts';

function Keys({
  screenId,
  onKey,
}: {
  screenId: 'compare' | 'editor';
  onKey: (event: string) => void;
}): React.JSX.Element {
  const record =
    (id: string) =>
    ({ down }: ShortcutInput): void => {
      onKey(`${id} ${down ? 'down' : 'up'}`);
    };
  useShortcutsById(screenId, {
    pick: record('pick'),
    move: record('move'),
    showOriginal: record('showOriginal'),
  });
  return (
    <Segmented
      label="判定"
      options={[
        { value: 'picked', label: '採用' },
        { value: 'rejected', label: '除外' },
      ]}
      value="picked"
      onChange={(next) => {
        onKey(`change ${next}`);
      }}
    />
  );
}

function setup(screenId: 'compare' | 'editor'): { events: string[] } {
  const events: string[] = [];
  render(
    <Keys
      screenId={screenId}
      onKey={(event) => {
        events.push(event);
      }}
    />,
  );
  return { events };
}

function key(type: 'keydown' | 'keyup', init: KeyboardEventInit): void {
  act(() => {
    globalThis.dispatchEvent(new KeyboardEvent(type, { bubbles: true, ...init }));
  });
}

describe('shortcut focus and holds', () => {
  it('fires a letter shortcut while a segmented group has focus, but leaves it the arrows', async () => {
    const { events } = setup('compare');
    const user = userEvent.setup();
    screen.getByRole('button', { name: '採用' }).focus();
    await user.keyboard('p');
    await user.keyboard('{ArrowRight}');
    expect(events).toStrictEqual(['pick down']);
  });

  it('releases a hold even when a modifier is pressed before the key comes up', () => {
    const { events } = setup('editor');
    key('keydown', { key: '\\', code: 'Backslash' });
    key('keydown', { key: 'Meta', code: 'MetaLeft', metaKey: true });
    key('keyup', { key: '\\', code: 'Backslash', metaKey: true });
    key('keyup', { key: 'Meta', code: 'MetaLeft' });
    expect(events).toStrictEqual(['showOriginal down', 'showOriginal up']);
  });
});
