import { describe, expect, it } from 'vitest';

import type { PhotoId } from '../bindings/PhotoId';
import { countCaption, draftIssues } from './caption';
import { photoId } from './ids';

const ids = (...values: number[]): PhotoId[] => values.map((value) => photoId(value));
const always = (): boolean => true;

describe('countCaption', () => {
  it('counts unicode characters, hashtags and mentions', () => {
    expect(countCaption('ヘルシンキの朝 🌅 #helsinki #旅行 @friend.name と')).toStrictEqual({
      chars: 38,
      hashtags: 2,
      mentions: 1,
    });
  });

  it('ignores a bare # or @', () => {
    expect(countCaption('# @ ##')).toStrictEqual({ chars: 6, hashtags: 0, mentions: 0 });
  });
});

describe('draftIssues', () => {
  it('is empty for a publishable draft', () => {
    expect(draftIssues('夕暮れ', ids(1, 2), always)).toStrictEqual([]);
  });

  it('reports every Instagram limit that is exceeded', () => {
    const caption = `${'あ'.repeat(2100)} ${'#t '.repeat(31)}${'@u '.repeat(21)}`;
    const issues = draftIssues(
      caption,
      ids(...Array.from({ length: 11 }, (_, i) => i + 1)),
      always,
    );
    expect(issues.map((issue) => issue.kind)).toStrictEqual([
      'tooManyItems',
      'captionTooLong',
      'tooManyHashtags',
      'tooManyMentions',
    ]);
  });

  it('flags an empty draft and missing photos', () => {
    expect(draftIssues('', [], always)).toStrictEqual([{ kind: 'noItems' }]);
    expect(draftIssues('', ids(4), (id) => id !== photoId(4))).toStrictEqual([
      { kind: 'photoUnavailable', photoId: 4 },
    ]);
  });
});
