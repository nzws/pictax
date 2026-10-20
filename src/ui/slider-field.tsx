import { Slider } from '@base-ui/react/slider';
import { clsx } from 'clsx';
import { useId } from 'react';

interface SliderFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** Value the reset button and a double-click on the label return to. */
  neutral: number;
  format: (value: number) => string;
  /** Live updates while dragging. */
  onChange: (value: number) => void;
  /** The drag or key press finished; a good moment to record history. */
  onCommit: (value: number) => void;
  onReset: () => void;
}

/**
 * A labelled slider whose fill grows from the neutral value, the way an adjustment reads:
 * left of centre is less, right is more.
 */
export function SliderField({
  label,
  value,
  min,
  max,
  step,
  neutral,
  format,
  onChange,
  onCommit,
  onReset,
}: SliderFieldProps): React.JSX.Element {
  const id = useId();
  const span = max - min;
  const from = ((Math.min(value, neutral) - min) / span) * 100;
  const to = ((Math.max(value, neutral) - min) / span) * 100;
  const changed = value !== neutral;
  return (
    <div className="group/slider">
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-ink-2 text-[12px]">
          {label}
        </label>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onReset}
            disabled={!changed}
            aria-label={`${label}をリセット`}
            className="text-2xs text-ink-3 hover:text-ink rounded px-1 opacity-0 transition-opacity duration-150 group-hover/slider:opacity-100 focus-visible:opacity-100 disabled:hidden"
          >
            リセット
          </button>
          <output
            htmlFor={id}
            className={clsx(
              'tabular min-w-12 text-right text-[12px]',
              changed ? 'text-ink' : 'text-ink-3',
            )}
          >
            {format(value)}
          </output>
        </div>
      </div>
      <Slider.Root
        value={value}
        min={min}
        max={max}
        step={step}
        largeStep={step * 10}
        onValueChange={(next: number | readonly number[]) => {
          onChange(typeof next === 'number' ? next : (next[0] ?? neutral));
        }}
        onValueCommitted={(next: number | readonly number[]) => {
          onCommit(typeof next === 'number' ? next : (next[0] ?? neutral));
        }}
      >
        <Slider.Control className="flex h-5 w-full cursor-pointer touch-none items-center">
          <Slider.Track className="relative h-[3px] w-full rounded-full bg-white/10">
            <span
              aria-hidden="true"
              className="absolute top-1/2 h-2 w-px -translate-y-1/2 bg-white/25"
              style={{ left: `${((neutral - min) / span) * 100}%` }}
            />
            <span
              aria-hidden="true"
              className="bg-accent/80 absolute inset-y-0 rounded-full"
              style={{ left: `${from}%`, width: `${to - from}%` }}
            />
            <Slider.Thumb
              id={id}
              getAriaValueText={(_formatted, raw) => `${label} ${format(raw)}`}
              className="bg-ink focus-visible:outline-accent size-3.5 rounded-full shadow-[0_1px_3px_rgb(0_0_0/0.5)] transition-[scale] duration-100 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 data-dragging:scale-110"
            />
          </Slider.Track>
        </Slider.Control>
      </Slider.Root>
    </div>
  );
}
