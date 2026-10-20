import { Toggle } from '@base-ui/react/toggle';
import { ToggleGroup } from '@base-ui/react/toggle-group';
import { clsx } from 'clsx';

import { ariaKeyshortcuts } from '../app/shortcuts';
import type { Shortcut } from '../app/shortcuts';
import { KeyHint } from './kbd';

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  /** Accessible name when the label is abbreviated. */
  title?: string;
  /** The keyboard shortcut that picks this option; its key follows the label. */
  shortcut?: Shortcut;
}

interface SegmentedProps<T extends string> {
  label: string;
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}

/** A single-choice segmented control; arrow keys move between options. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: SegmentedProps<T>): React.JSX.Element {
  return (
    <ToggleGroup
      aria-label={label}
      value={[value]}
      onValueChange={(next) => {
        const picked = options.find((option) => next.includes(option.value));
        if (picked !== undefined) {
          onChange(picked.value);
        }
      }}
      className={clsx('flex rounded-md border border-line bg-well p-0.5', className)}
    >
      {options.map((option) => (
        <Toggle
          key={option.value}
          value={option.value}
          aria-label={option.title ?? option.label}
          aria-keyshortcuts={
            option.shortcut === undefined ? undefined : ariaKeyshortcuts(option.shortcut)
          }
          className="tabular text-ink-2 hover:text-ink data-pressed:bg-raised data-pressed:text-ink h-6 min-w-0 flex-1 rounded-[5px] px-2 text-[12px] whitespace-nowrap transition-[background-color,color] duration-150 data-pressed:shadow-[0_1px_2px_rgb(0_0_0/0.4)]"
        >
          {option.label}
          {option.shortcut === undefined ? null : (
            <>
              {' '}
              <KeyHint shortcut={option.shortcut} />
            </>
          )}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}
