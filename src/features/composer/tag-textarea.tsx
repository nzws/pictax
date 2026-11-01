import { useId, useLayoutEffect, useRef, useState } from 'react';

import { activeTag, insertTag, suggestTags } from '../../lib/caption-tags';
import type { UsedTag } from '../../lib/caption-tags';

/**
 * Whether the key belongs to an IME composition. WebKit, which the app runs on, sends the Enter
 * that confirms a composition after `compositionend`, marked only by keyCode 229.
 */
function isComposing(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}

function TagList({
  id,
  tags,
  highlighted,
  onInsert,
}: {
  id: string;
  tags: readonly UsedTag[];
  highlighted: number;
  onInsert: (tag: UsedTag) => void;
}): React.JSX.Element {
  return (
    <div
      id={id}
      role="listbox"
      aria-label="ハッシュタグとメンションの候補"
      className="border-line-strong bg-raised absolute inset-x-0 top-full z-30 mt-1 max-h-60 overflow-y-auto rounded-lg border p-1 shadow-[0_12px_40px_rgb(0_0_0/0.5)]"
    >
      {tags.map((tag, index) => (
        <div
          key={tag.text}
          id={`${id}-${index}`}
          role="option"
          tabIndex={-1}
          aria-selected={index === highlighted}
          // The textarea keeps focus, so typing carries on after a click.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onInsert(tag)}
          className="aria-selected:bg-accent/20 flex h-7 cursor-default items-center justify-between gap-3 rounded-md px-2 text-[12.5px] select-none"
        >
          <span className="truncate">{tag.text}</span>
          <span className="text-2xs text-ink-3 tabular shrink-0">{tag.count}回</span>
        </div>
      ))}
    </div>
  );
}

/**
 * A textarea that offers earlier hashtags and mentions while one is typed: the arrow keys pick,
 * Enter or Tab inserts, Escape dismisses. A combobox in the WAI-ARIA sense, written by hand
 * because the combobox primitives only drive a single-line input.
 */
export function TagTextarea({
  id,
  value,
  used,
  disabled,
  className,
  onChange,
}: {
  id: string;
  value: string;
  used: readonly UsedTag[];
  disabled: boolean;
  className: string;
  onChange: (value: string) => void;
}): React.JSX.Element {
  const listId = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  const pendingCaret = useRef<number | null>(null);
  const [caret, setCaret] = useState<number | null>(null);
  const [highlighted, setHighlighted] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const active = caret === null ? null : activeTag(value, caret);
  const tags = active === null || dismissedAt === active.start ? [] : suggestTags(used, active);
  const open = tags.length > 0;
  const current = Math.min(highlighted, tags.length - 1);

  // After a tag goes in, the caret follows it once the new text is rendered. Moving the
  // selection fires `select`, which updates `caret`.
  useLayoutEffect(() => {
    const next = pendingCaret.current;
    if (next !== null && ref.current !== null) {
      pendingCaret.current = null;
      ref.current.setSelectionRange(next, next);
    }
  });

  const insert = (tag: UsedTag | undefined): void => {
    if (active === null || tag === undefined) {
      return;
    }
    const next = insertTag(value, active, tag.text);
    pendingCaret.current = next.caret;
    setHighlighted(0);
    onChange(next.caption);
  };

  const keys: Record<string, () => void> = {
    ArrowDown: () => setHighlighted((current + 1) % tags.length),
    ArrowUp: () => setHighlighted((current - 1 + tags.length) % tags.length),
    Enter: () => insert(tags[current]),
    Tab: () => insert(tags[current]),
    Escape: () => setDismissedAt(active?.start ?? null),
  };

  return (
    <div className="relative">
      <textarea
        ref={ref}
        id={id}
        role="combobox"
        value={value}
        disabled={disabled}
        rows={9}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${current}` : undefined}
        onChange={(event) => {
          setHighlighted(0);
          setDismissedAt(null);
          setCaret(event.target.selectionStart);
          onChange(event.target.value);
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onBlur={() => setCaret(null)}
        onKeyDown={(event) => {
          const key = keys[event.key];
          if (open && key !== undefined && !event.shiftKey && !isComposing(event.nativeEvent)) {
            event.preventDefault();
            event.stopPropagation();
            key();
          }
        }}
        className={className}
      />
      {open ? <TagList id={listId} tags={tags} highlighted={current} onInsert={insert} /> : null}
    </div>
  );
}
