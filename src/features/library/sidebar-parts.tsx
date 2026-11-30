import { clsx } from 'clsx';
import { useId, useState } from 'react';
import type { ReactNode } from 'react';

import { Icon } from '../../ui/icon';
import type { IconName } from '../../ui/icon';

export function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}): React.JSX.Element {
  const id = useId();
  return (
    <section aria-labelledby={id} className="mt-4 first:mt-1">
      <div className="mb-0.5 flex h-6 items-center justify-between pr-1 pl-2.5">
        <h2 id={id} className="text-2xs text-ink-3 font-semibold">
          {title}
        </h2>
        {action}
      </div>
      <ul className="flex flex-col gap-px">{children}</ul>
    </section>
  );
}

export interface ItemProps {
  icon?: IconName;
  label: string;
  detail?: ReactNode;
  current: boolean;
  marked?: boolean;
  onClick: (event: React.MouseEvent) => void;
  title?: string;
  /** Set when the item accepts dropped photos. */
  drop?: { setNodeRef: (element: HTMLElement | null) => void; isOver: boolean };
}

export function Item({
  icon,
  label,
  detail,
  current,
  marked = false,
  onClick,
  title,
  drop,
}: ItemProps): React.JSX.Element {
  return (
    <li ref={drop?.setNodeRef}>
      <button
        type="button"
        aria-current={current ? 'true' : undefined}
        aria-pressed={marked ? true : undefined}
        title={title ?? label}
        onClick={onClick}
        className={clsx(
          'flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-2.5 text-left text-[12.5px] transition-colors duration-100',
          current ? 'bg-white/10 text-ink' : 'text-ink-2 hover:bg-white/5 hover:text-ink',
          marked && !current && 'bg-accent-soft text-ink',
          drop?.isOver === true && 'bg-accent-soft text-ink ring-accent ring-1',
        )}
      >
        {icon === undefined ? null : <Icon name={icon} size={15} className="shrink-0 opacity-80" />}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {detail === undefined ? null : (
          <span className="tabular text-2xs text-ink-3 shrink-0">{detail}</span>
        )}
      </button>
    </li>
  );
}

/** Handled items, folded away; it stays open while one of them is the current list. */
export function Archive({
  count,
  holdsCurrent,
  children,
}: {
  count: number;
  holdsCurrent: boolean;
  children: ReactNode;
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false);
  const expanded = open || holdsCurrent;
  if (count === 0) {
    return null;
  }
  return (
    <li className="mt-1">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setOpen(!expanded)}
        className="text-2xs text-ink-3 hover:text-ink-2 flex h-6 w-full items-center gap-1.5 rounded-md px-2.5 text-left"
      >
        <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={12} />
        <span className="flex-1">アーカイブ</span>
        <span className="tabular">{count}</span>
      </button>
      {expanded ? <ul className="flex flex-col gap-px">{children}</ul> : null}
    </li>
  );
}
