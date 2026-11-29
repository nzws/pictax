import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderApp } from '../../test/render-app';

function cell(name: string): HTMLElement {
  return screen.getByRole('button', { name: new RegExp(`^${name}\\.`, 'u') });
}

describe('pressing a selected photo', () => {
  it('keeps the selection on press and narrows it on click', async () => {
    const { user } = await renderApp();
    await user.click(cell('DSC01001'));
    await user.keyboard('{Meta>}');
    await user.click(cell('DSC01002'));
    await user.keyboard('{/Meta}');

    fireEvent.mouseDown(cell('DSC01001'), { button: 0 });
    expect(cell('DSC01002').getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(cell('DSC01001'));
    expect(cell('DSC01002').getAttribute('aria-pressed')).toBe('false');
    expect(cell('DSC01001').getAttribute('aria-pressed')).toBe('true');
  });
});
