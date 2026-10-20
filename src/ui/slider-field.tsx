import { Slider } from '@base-ui/react/slider';
import { clsx } from 'clsx';

interface SliderFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** Value the reset button returns to; the fill grows from here. */
  neutral: number;
  format: (value: number) => string;
  /** Live updates while dragging. */
  onChange: (value: number) => void;
  /** The drag or key press finished; a good moment to record history. */
  onCommit: (value: number) => void;
  onReset: () => void;
}

function single(value: number | readonly number[], fallback: number): number {
  return typeof value === 'number' ? value : (value[0] ?? fallback);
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
  const span = max - min;
  const from = ((Math.min(value, neutral) - min) / span) * 100;
  const to = ((Math.max(value, neutral) - min) / span) * 100;
  const changed = value !== neutral;
  return (
    <Slider.Root
      value={value}
      min={min}
      max={max}
      step={step}
      largeStep={step * 10}
      onValueChange={(next: number | readonly number[]) => onChange(single(next, neutral))}
      onValueCommitted={(next: number | readonly number[]) => onCommit(single(next, neutral))}
      className="group/slider"
    >
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <Slider.Label className="text-ink-2 text-[12px]">{label}</Slider.Label>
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
          <span
            aria-hidden="true"
            className={clsx(
              'tabular min-w-12 text-right text-[12px]',
              changed ? 'text-ink' : 'text-ink-3',
            )}
          >
            {format(value)}
          </span>
        </div>
      </div>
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
            getAriaValueText={(_formatted, raw) => format(raw)}
            className="bg-ink has-focus-visible:outline-accent size-3.5 rounded-full shadow-[0_1px_3px_rgb(0_0_0/0.5)] transition-[scale] duration-100 outline-none has-focus-visible:outline-2 has-focus-visible:outline-offset-2 data-dragging:scale-110"
          />
        </Slider.Track>
      </Slider.Control>
    </Slider.Root>
  );
}
