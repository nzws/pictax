import { useId } from 'react';
import type { ReactNode } from 'react';

const INPUT =
  'h-7 w-full rounded-md border border-line bg-well px-2.5 text-[12.5px] text-ink outline-none placeholder:text-ink-3 focus:border-accent';

export function SettingsGroup({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <fieldset className="border-line border-b pb-4 last:border-b-0">
      <legend className="mb-2.5 text-[12.5px] font-semibold">{title}</legend>
      {note === undefined ? null : (
        <p className="text-2xs text-ink-3 -mt-1.5 mb-2.5 leading-relaxed">{note}</p>
      )}
      <div className="flex flex-col gap-2.5">{children}</div>
    </fieldset>
  );
}

/** A label column beside a control; `children` receives the id to put on the control. */
export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string | undefined;
  children: (id: string) => ReactNode;
}): React.JSX.Element {
  const id = useId();
  return (
    <div className="grid grid-cols-[150px_1fr] items-center gap-3">
      <label htmlFor={id} className="text-ink-2 text-[12px]">
        {label}
        {hint === undefined ? null : <span className="text-2xs text-ink-3 block">{hint}</span>}
      </label>
      <div>{children(id)}</div>
    </div>
  );
}

/** Label column for a control that names itself (a segmented control). */
export function Row({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <div className="grid grid-cols-[150px_1fr] items-center gap-3">
      <span className="text-ink-2 text-[12px]">{label}</span>
      <div>{children}</div>
    </div>
  );
}

export function NumberField({
  label,
  hint,
  value,
  min,
  max,
  unit,
  onChange,
}: {
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  unit?: string;
  onChange: (value: number) => void;
}): React.JSX.Element {
  return (
    <Field label={label} hint={hint}>
      {(id) => (
        <div className="flex items-center gap-2">
          <input
            id={id}
            type="number"
            min={min}
            max={max}
            required
            value={Number.isNaN(value) ? '' : value}
            onChange={(event) => onChange(event.target.valueAsNumber)}
            className={`${INPUT} tabular w-28`}
          />
          {unit === undefined ? null : <span className="text-2xs text-ink-3">{unit}</span>}
        </div>
      )}
    </Field>
  );
}

export function TextField({
  label,
  value,
  placeholder,
  onChange,
}: {
  label: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
}): React.JSX.Element {
  return (
    <Field label={label}>
      {(id) => (
        <input
          id={id}
          value={value}
          placeholder={placeholder}
          spellCheck={false}
          onChange={(event) => onChange(event.target.value)}
          className={INPUT}
        />
      )}
    </Field>
  );
}

/** A connection the backend does not offer yet, shown as a plain status, not a fake control. */
export function NotConnected({ label }: { label: string }): React.JSX.Element {
  return (
    <Row label={label}>
      <span className="text-2xs text-ink-3 w-fit rounded bg-white/6 px-2 leading-5">未接続</span>
    </Row>
  );
}
