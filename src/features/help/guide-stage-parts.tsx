import { clsx } from 'clsx';
import type { ReactNode } from 'react';

import { Icon } from '../../ui/icon';
import type { IconName } from '../../ui/icon';

/*
 * Miniatures of the app's own screens for the guide, drawn from the same tokens. Photos are
 * tonal blocks, so the one amber mark on each stage is the thing to look at.
 */

const TONES = [
  'from-[#5b6068] to-[#34373c]',
  'from-[#6d665c] to-[#3a3631]',
  'from-[#4d5a63] to-[#2c3237]',
  'from-[#625d66] to-[#36333a]',
  'from-[#56605a] to-[#313733]',
  'from-[#6a6560] to-[#3b3835]',
] as const;

export function Shot({
  tone,
  className,
  children,
}: {
  tone: number;
  className?: string;
  children?: ReactNode;
}): React.JSX.Element {
  return (
    <div
      className={clsx(
        'relative rounded-[3px] bg-linear-160',
        TONES[tone % TONES.length],
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Window({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <div
      className={clsx(
        'border-line-strong bg-chrome overflow-hidden rounded-lg border shadow-[0_12px_32px_rgb(0_0_0/0.35)]',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Picked({ className }: { className?: string }): React.JSX.Element {
  return (
    <span
      className={clsx(
        'bg-accent text-accent-ink absolute rounded-[2px] px-1 text-[9px] leading-[13px] font-semibold',
        className,
      )}
    >
      採用
    </span>
  );
}

export function SidebarRow({
  icon,
  label,
  current = false,
}: {
  icon: IconName;
  label: string;
  current?: boolean;
}): React.JSX.Element {
  return (
    <div
      className={clsx(
        'flex h-5 items-center gap-1.5 rounded px-1.5 text-[10px]',
        current ? 'text-ink bg-white/10' : 'text-ink-2',
      )}
    >
      <Icon name={icon} size={11} className="shrink-0 opacity-80" />
      <span className="truncate">{label}</span>
    </div>
  );
}

export function SidebarHeading({
  children,
  action,
}: {
  children: string;
  action?: ReactNode;
}): React.JSX.Element {
  return (
    <div className="text-ink-3 mt-2 flex h-4 items-center justify-between px-1.5 text-[9px] font-semibold first:mt-0">
      {children}
      {action}
    </div>
  );
}
