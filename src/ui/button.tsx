import { clsx } from 'clsx';
import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';

import { ariaKeyshortcuts, withKey } from '../app/shortcuts';
import type { Shortcut } from '../app/shortcuts';
import { Icon } from './icon';
import type { IconName } from './icon';
import { KeyHint } from './kbd';

export type ButtonTone = 'plain' | 'primary' | 'quiet' | 'danger';

const TONE: Record<ButtonTone, string> = {
  plain: 'bg-raised text-ink hover:bg-hover border border-line',
  primary: 'bg-accent text-accent-ink font-semibold hover:brightness-110',
  quiet: 'text-ink-2 hover:text-ink hover:bg-white/6',
  danger: 'bg-reject/15 text-reject hover:bg-reject/25 border border-reject/30',
};

const SIZE = { sm: 'h-6 text-2xs', md: 'h-7 text-[12px]' } as const;
const SQUARE = { sm: 'w-6', md: 'w-7' } as const;

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  ref?: Ref<HTMLButtonElement>;
  tone?: ButtonTone;
  size?: 'sm' | 'md';
  icon?: IconName | undefined;
  /** Visible text. Icon-only buttons pass `aria-label` instead. */
  children?: ReactNode;
  /**
   * The keyboard shortcut for the same action. Its key follows the label, `採用 (P)`, or for an
   * icon-only button the tooltip, and is exposed as `aria-keyshortcuts`.
   */
  shortcut?: Shortcut | undefined;
}

export function Button({
  tone = 'plain',
  size = 'md',
  icon,
  children,
  className,
  type = 'button',
  shortcut,
  ...rest
}: ButtonProps): React.JSX.Element {
  const iconOnly = children === undefined;
  const label = rest['aria-label'];
  const tooltip =
    shortcut !== undefined && iconOnly && label !== undefined
      ? withKey(label, shortcut)
      : undefined;
  return (
    <button
      type={type}
      aria-keyshortcuts={shortcut === undefined ? undefined : ariaKeyshortcuts(shortcut)}
      title={tooltip}
      className={clsx(
        'press inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md whitespace-nowrap transition-[background-color,color,filter,transform] duration-150 ease-(--ease-out) disabled:pointer-events-none disabled:opacity-40',
        TONE[tone],
        SIZE[size],
        iconOnly ? SQUARE[size] : 'px-2.5',
        className,
      )}
      {...rest}
    >
      {icon === undefined ? null : <Icon name={icon} size={size === 'sm' ? 14 : 16} />}
      {children}
      {shortcut === undefined || iconOnly ? null : <KeyHint shortcut={shortcut} />}
    </button>
  );
}
