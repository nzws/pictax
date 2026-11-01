/** A hashtag or mention used in earlier captions, as it was last written. */
export interface UsedTag {
  text: string;
  /** How many captions used it. */
  count: number;
  lastUsedAt: string;
}

export type TagSign = '#' | '@';

/** The tag the caret is in: its sign, where it starts and the text typed after the sign. */
export interface ActiveTag {
  sign: TagSign;
  start: number;
  end: number;
  query: string;
}

// Same characters as the caption counters in `caption.ts`.
const TAG_CHARS: Record<TagSign, RegExp> = { '#': /[\p{L}\p{N}_]/u, '@': /[\p{L}\p{N}_.]/u };
const TAG_RUN: Record<TagSign, RegExp> = { '#': /^[\p{L}\p{N}_]*$/u, '@': /^[\p{L}\p{N}_.]*$/u };
const TAGS = /[#@][\p{L}\p{N}_.]+/gu;
// Only a Latin word right before the sign makes it part of an address; Japanese text may touch it.
const WORD_CHAR = /[A-Za-z0-9_]/u;

function tagKey(text: string): string {
  return text.toLocaleLowerCase();
}

function tagsIn(caption: string): string[] {
  return (caption.match(TAGS) ?? []).map((raw) =>
    // A hashtag ends at the first `.`; a mention may contain one.
    raw.startsWith('#') ? (raw.split('.')[0] ?? raw) : raw.replace(/\.+$/u, ''),
  );
}

/**
 * Every hashtag and mention in the captions, most used first and then most recent. Tags differing
 * only in case are one tag, spelled as most recently written.
 */
export function usedTags(captions: readonly { caption: string; at: string }[]): UsedTag[] {
  const byKey = new Map<string, UsedTag>();
  for (const { caption, at } of captions) {
    const seen = new Set<string>();
    for (const text of tagsIn(caption)) {
      const key = tagKey(text);
      const known = byKey.get(key);
      if (text.length < 2 || seen.has(key)) {
        // A bare sign, or a tag this caption already counted.
      } else if (known === undefined) {
        byKey.set(key, { text, count: 1, lastUsedAt: at });
      } else {
        known.count += 1;
        if (at > known.lastUsedAt) {
          known.text = text;
          known.lastUsedAt = at;
        }
      }
      seen.add(key);
    }
  }
  return [...byKey.values()].toSorted(
    (left, right) => right.count - left.count || right.lastUsedAt.localeCompare(left.lastUsedAt),
  );
}

/** The hashtag or mention being typed at `caret`, or null when the caret is not in one. */
export function activeTag(caption: string, caret: number): ActiveTag | null {
  const before = caption.slice(0, caret);
  const sign = /[#@][\p{L}\p{N}_.]*$/u.exec(before)?.[0][0];
  if (sign !== '#' && sign !== '@') {
    return null;
  }
  const start = before.lastIndexOf(sign);
  const query = before.slice(start + 1);
  const previous = before.slice(start - 1, start);
  if (WORD_CHAR.test(previous) || !TAG_RUN[sign].test(query)) {
    return null;
  }
  let end = caret;
  for (const char of caption.slice(caret)) {
    if (!TAG_CHARS[sign].test(char)) {
      break;
    }
    end += char.length;
  }
  return { sign, start, end, query };
}

/** Earlier tags that continue what is typed, without the one already typed in full. */
export function suggestTags(
  used: readonly UsedTag[],
  active: ActiveTag,
  limit = 8,
): readonly UsedTag[] {
  const typed = tagKey(active.sign + active.query);
  return used
    .filter((tag) => {
      const key = tagKey(tag.text);
      return key.startsWith(typed) && key !== typed;
    })
    .slice(0, limit);
}

/** The caption with the active tag replaced by `text` and a space, and where the caret goes. */
export function insertTag(
  caption: string,
  active: ActiveTag,
  text: string,
): { caption: string; caret: number } {
  const after = caption.slice(active.end);
  const spacer = /^\s/u.test(after) ? '' : ' ';
  const inserted = text + spacer;
  return {
    caption: caption.slice(0, active.start) + inserted + after,
    caret: active.start + inserted.length + (spacer === '' ? 1 : 0),
  };
}
