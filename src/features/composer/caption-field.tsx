import { clsx } from 'clsx';
import { useId, useMemo } from 'react';

import { useApp } from '../../app/store';
import type { DraftId } from '../../bindings/DraftId';
import type { DraftIssue } from '../../bindings/DraftIssue';
import { countCaption, describeIssue, LIMITS } from '../../lib/caption';
import { usedTags } from '../../lib/caption-tags';
import type { UsedTag } from '../../lib/caption-tags';
import { Icon } from '../../ui/icon';
import { TagTextarea } from './tag-textarea';

function Counter({
  label,
  value,
  max,
}: {
  label: string;
  value: number;
  max: number;
}): React.JSX.Element {
  const over = value > max;
  return (
    <div className={clsx('tabular flex items-baseline gap-1', over ? 'text-reject' : 'text-ink-3')}>
      <span>{label}</span>
      <span className={clsx(over ? 'font-semibold' : 'text-ink-2')}>
        {value.toLocaleString('ja-JP')}
      </span>
      <span>/ {max.toLocaleString('ja-JP')}</span>
    </div>
  );
}

/**
 * Hashtags and mentions from earlier captions: each other draft once, and the queued posts of
 * this draft or of drafts since deleted. This draft's own text is what is being typed.
 */
function useUsedTags(draftId: DraftId): readonly UsedTag[] {
  const drafts = useApp((state) => state.drafts);
  const jobs = useApp((state) => state.jobs);
  return useMemo(() => {
    const others = drafts.filter((draft) => draft.id !== draftId);
    const counted = new Set(others.map((draft) => draft.id));
    return usedTags([
      ...others.map((draft) => ({ caption: draft.caption, at: draft.updatedAt })),
      ...jobs
        .filter((job) => job.draftId === null || !counted.has(job.draftId))
        .map((job) => ({ caption: job.caption, at: job.createdAt })),
    ]);
  }, [drafts, jobs, draftId]);
}

/**
 * Caption with live counts against Instagram's caption limits. Typing `#` or `@` offers the
 * hashtags and mentions used in earlier captions.
 */
export function CaptionField({
  draftId,
  caption,
  onChange,
  disabled,
}: {
  draftId: DraftId;
  caption: string;
  onChange: (caption: string) => void;
  disabled: boolean;
}): React.JSX.Element {
  const id = useId();
  const used = useUsedTags(draftId);
  const counts = countCaption(caption);
  return (
    <div>
      <label htmlFor={id} className="text-ink-2 mb-1.5 block text-[12px] font-semibold">
        キャプション
      </label>
      <TagTextarea
        id={id}
        value={caption}
        used={used}
        disabled={disabled}
        onChange={onChange}
        className="border-line bg-well text-ink placeholder:text-ink-3 focus:border-accent block w-full resize-y rounded-md border px-3 py-2.5 text-[13px] leading-relaxed outline-none disabled:opacity-60"
      />
      <div aria-live="polite" className="text-2xs mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
        <Counter label="文字" value={counts.chars} max={LIMITS.captionMaxChars} />
        <Counter label="ハッシュタグ" value={counts.hashtags} max={LIMITS.captionMaxHashtags} />
        <Counter label="メンション" value={counts.mentions} max={LIMITS.captionMaxMentions} />
      </div>
    </div>
  );
}

export function IssueList({ issues }: { issues: readonly DraftIssue[] }): React.JSX.Element | null {
  if (issues.length === 0) {
    return null;
  }
  return (
    <div role="alert" className="border-reject/30 bg-reject/10 rounded-md border px-3 py-2.5">
      <h3 className="text-reject flex items-center gap-1.5 text-[12px] font-semibold">
        <Icon name="alert" size={14} />
        要修正
      </h3>
      <ul className="text-ink-2 mt-1.5 flex list-disc flex-col gap-0.5 pl-5 text-[12px]">
        {issues.map((issue) => (
          <li key={JSON.stringify(issue)}>{describeIssue(issue)}</li>
        ))}
      </ul>
    </div>
  );
}
