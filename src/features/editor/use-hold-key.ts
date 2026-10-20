import { useEffect, useState } from 'react';

import { isOutsideTyping } from '../../app/use-hotkeys';

/** True while `key` is held down outside a text field; released on blur too. */
export function useHoldKey(key: string): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    const down = (event: KeyboardEvent): void => {
      if (event.key === key && !event.repeat && isOutsideTyping(event)) {
        event.preventDefault();
        setHeld(true);
      }
    };
    const up = (event: KeyboardEvent): void => {
      if (event.key === key) {
        setHeld(false);
      }
    };
    const release = (): void => {
      setHeld(false);
    };
    globalThis.addEventListener('keydown', down);
    globalThis.addEventListener('keyup', up);
    globalThis.addEventListener('blur', release);
    return () => {
      globalThis.removeEventListener('keydown', down);
      globalThis.removeEventListener('keyup', up);
      globalThis.removeEventListener('blur', release);
    };
  }, [key]);
  return held;
}
