import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { ErrorBoundary } from 'react-error-boundary';
import { describe, expect, it, vi } from 'vitest';

import { ViewError } from './view-error';

let failing = true;

function Flaky(): React.JSX.Element {
  if (failing) {
    throw new Error('描画に失敗');
  }
  return <p>復帰</p>;
}

describe('view error boundary', () => {
  it('shows the failure in place of the screen and re-renders it on request', async () => {
    vi.spyOn(console, 'error').mockReturnValue();
    render(
      <ErrorBoundary FallbackComponent={ViewError}>
        <Flaky />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('描画に失敗');
    failing = false;
    await userEvent.setup().click(screen.getByRole('button', { name: '再表示' }));
    expect(screen.getByText('復帰')).toBeInTheDocument();
  });
});
