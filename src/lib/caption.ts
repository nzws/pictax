import type { DraftIssue } from '../bindings/DraftIssue';
import type { PhotoId } from '../bindings/PhotoId';
import { unreachable } from './unreachable';

/** Mirrors `draft::limits` in Rust (Instagram Login content publishing). */
export const LIMITS = {
  carouselMaxItems: 10,
  captionMaxChars: 2200,
  captionMaxHashtags: 30,
  captionMaxMentions: 20,
} as const;

const CODE_POINT = /./gsu;
const HASHTAG = /#[\p{L}\p{N}_]+/gu;
const MENTION = /@[\p{L}\p{N}_.]+/gu;

export interface CaptionCounts {
  chars: number;
  hashtags: number;
  mentions: number;
}

export function countCaption(caption: string): CaptionCounts {
  return {
    // Unicode scalar values, like Rust's `chars().count()`.
    chars: caption.match(CODE_POINT)?.length ?? 0,
    hashtags: caption.match(HASHTAG)?.length ?? 0,
    mentions: caption.match(MENTION)?.length ?? 0,
  };
}

/** `draft::TITLE_MAX_CHARS` in Rust. */
export const TITLE_MAX_CHARS = 100;

/** Mirrors `draft::parse_title`: the trimmed title must be non-empty and within the limit. */
export function titleError(title: string): string | null {
  const trimmed = title.trim();
  if (trimmed === '') {
    return 'タイトルを入力してください。';
  }
  return countCaption(trimmed).chars > TITLE_MAX_CHARS
    ? `タイトルは${TITLE_MAX_CHARS}文字までです。`
    : null;
}

export function draftIssues(
  caption: string,
  photoIds: readonly PhotoId[],
  isAvailable: (id: PhotoId) => boolean,
): DraftIssue[] {
  const issues: DraftIssue[] = [];
  const counts = countCaption(caption);
  if (photoIds.length === 0) {
    issues.push({ kind: 'noItems' });
  }
  if (photoIds.length > LIMITS.carouselMaxItems) {
    issues.push({ kind: 'tooManyItems', max: LIMITS.carouselMaxItems, actual: photoIds.length });
  }
  if (counts.chars > LIMITS.captionMaxChars) {
    issues.push({ kind: 'captionTooLong', max: LIMITS.captionMaxChars, actual: counts.chars });
  }
  if (counts.hashtags > LIMITS.captionMaxHashtags) {
    issues.push({
      kind: 'tooManyHashtags',
      max: LIMITS.captionMaxHashtags,
      actual: counts.hashtags,
    });
  }
  if (counts.mentions > LIMITS.captionMaxMentions) {
    issues.push({
      kind: 'tooManyMentions',
      max: LIMITS.captionMaxMentions,
      actual: counts.mentions,
    });
  }
  for (const photoId of photoIds) {
    if (!isAvailable(photoId)) {
      issues.push({ kind: 'photoUnavailable', photoId });
    }
  }
  return issues;
}

export function describeIssue(issue: DraftIssue): string {
  switch (issue.kind) {
    case 'noItems': {
      return '写真が入っていません。';
    }
    case 'tooManyItems': {
      return `写真は${issue.max}枚までです（現在${issue.actual}枚）。`;
    }
    case 'captionTooLong': {
      return `キャプションは${issue.max}文字までです（現在${issue.actual}文字）。`;
    }
    case 'tooManyHashtags': {
      return `ハッシュタグは${issue.max}個までです（現在${issue.actual}個）。`;
    }
    case 'tooManyMentions': {
      return `メンションは${issue.max}件までです（現在${issue.actual}件）。`;
    }
    case 'photoUnavailable': {
      return `写真 #${issue.photoId} が見つかりません。元ファイルを確認してください。`;
    }
    default: {
      return unreachable(issue);
    }
  }
}
