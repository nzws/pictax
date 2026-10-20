import { fireEvent, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { SliderField } from './slider-field';

function ignore(): void {
  // These tests watch activity only.
}

function setup(): { log: boolean[] } {
  const log: boolean[] = [];
  render(
    <>
      <SliderField
        label="傾き補正"
        value={0}
        min={-45}
        max={45}
        step={0.1}
        neutral={0}
        format={String}
        onChange={ignore}
        onCommit={ignore}
        onReset={ignore}
        onActiveChange={(active) => {
          log.push(active);
        }}
      />
      <button type="button">次</button>
    </>,
  );
  return { log };
}

describe('slider activity', () => {
  it('is active from pointer down until the pointer is released anywhere', () => {
    const { log } = setup();
    fireEvent.pointerDown(screen.getByRole('slider'));
    expect(log).toStrictEqual([true]);
    fireEvent.pointerUp(globalThis.document.body);
    expect(log).toStrictEqual([true, false]);
  });

  it('is active while it has keyboard focus, whatever other keys do', async () => {
    const user = userEvent.setup();
    const { log } = setup();
    await user.tab();
    expect(screen.getByRole('slider')).toHaveFocus();
    await user.keyboard('{ArrowRight}g');
    expect(log).toStrictEqual([true]);
    await user.tab();
    expect(log).toStrictEqual([true, false]);
  });
});
