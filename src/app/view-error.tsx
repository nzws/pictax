import type { FallbackProps } from 'react-error-boundary';

import { Button } from '../ui/button';

/** Shown in place of a screen that failed to render; the rest of the window keeps working. */
export function ViewError({ error, resetErrorBoundary }: FallbackProps): React.JSX.Element {
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div role="alert" className="bg-surround grid h-full place-items-center p-8">
      <div className="max-w-md text-center">
        <h2 className="text-[15px] font-semibold">画面を表示できません</h2>
        <p className="text-ink-3 mt-1.5 text-[12px] break-words">{message}</p>
        <Button tone="primary" className="mt-4" onClick={resetErrorBoundary}>
          再表示
        </Button>
      </div>
    </div>
  );
}
