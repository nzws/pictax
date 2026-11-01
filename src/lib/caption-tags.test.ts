import { describe, expect, it } from 'vitest';

import { activeTag, insertTag, suggestTags, usedTags } from './caption-tags';
import type { ActiveTag } from './caption-tags';

function tagAt(caption: string, caret: number): ActiveTag {
  const active = activeTag(caption, caret);
  if (active === null) {
    throw new Error(`no tag at ${caret} in ${caption}`);
  }
  return active;
}

describe('usedTags', () => {
  it('ranks tags by how many captions used them, then by how recently', () => {
    const used = usedTags([
      { caption: '#helsinki #sauna #helsinki', at: '2026-01-01' },
      { caption: 'with @aalto.cafe. #Helsinki', at: '2026-03-01' },
      { caption: '#finland', at: '2026-02-01' },
      { caption: '#sauna.', at: '2026-01-15' },
    ]);
    expect(used.map(({ text, count }) => [text, count])).toStrictEqual([
      ['#Helsinki', 2],
      ['#sauna', 2],
      ['@aalto.cafe', 1],
      ['#finland', 1],
    ]);
  });
});

describe('activeTag', () => {
  it('finds the tag the caret is in, through the end of the word', () => {
    expect(activeTag('朝 #hel', 6)).toStrictEqual({ sign: '#', start: 2, end: 6, query: 'hel' });
    expect(activeTag('#helsinki x', 3)).toStrictEqual({
      sign: '#',
      start: 0,
      end: 9,
      query: 'he',
    });
    expect(activeTag('@aalto.ca', 9)).toStrictEqual({
      sign: '@',
      start: 0,
      end: 9,
      query: 'aalto.ca',
    });
    expect(activeTag('朝の#', 3)).toStrictEqual({ sign: '#', start: 2, end: 3, query: '' });
  });

  it('ignores text that is not a tag', () => {
    expect(activeTag('hello', 5)).toBeNull();
    expect(activeTag('mail@example', 12)).toBeNull();
    expect(activeTag('#hel lo', 7)).toBeNull();
    expect(activeTag('#a.b', 4)).toBeNull();
  });
});

describe('suggestTags', () => {
  const used = usedTags([{ caption: '#helsinki #Hel #sauna @helsinki', at: '2026-01-01' }]);

  it('offers tags of the same kind that continue what is typed, in any case', () => {
    expect(suggestTags(used, tagAt('#HEL', 4)).map((tag) => tag.text)).toStrictEqual(['#helsinki']);
  });
});

describe('insertTag', () => {
  it('replaces the tag and leaves the caret after one space', () => {
    const caption = '朝 #hel';
    expect(insertTag(caption, tagAt(caption, 6), '#helsinki')).toStrictEqual({
      caption: '朝 #helsinki ',
      caret: 12,
    });
  });

  it('reuses the space already after the tag', () => {
    const caption = '#he x';
    expect(insertTag(caption, tagAt(caption, 2), '#helsinki')).toStrictEqual({
      caption: '#helsinki x',
      caret: 10,
    });
  });
});
