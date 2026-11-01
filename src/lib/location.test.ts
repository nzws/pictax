import { describe, expect, it } from 'vitest';

import { locationId } from './ids';
import { locationNameError, locationSearchUrl, parseLocationLink } from './location';

describe('parseLocationLink', () => {
  it.each([
    [
      'https://www.instagram.com/explore/locations/213385402/cafe-aalto/',
      '213385402',
      'cafe aalto',
    ],
    [' instagram.com/explore/locations/213385402/cafe-aalto?igsh=abc ', '213385402', 'cafe aalto'],
    [
      'https://www.instagram.com/explore/locations/1234/%E3%82%AB%E3%83%95%E3%82%A7/',
      '1234',
      'カフェ',
    ],
    ['https://m.instagram.com/explore/locations/1234/', '1234', null],
    ['https://www.instagram.com/explore/locations/1234/%E3%8/', '1234', null],
    ['1234567890', '1234567890', null],
  ])('reads %s', (raw, id, slugName) => {
    expect(parseLocationLink(raw)).toStrictEqual({ id, slugName });
  });

  it.each([
    '',
    'https://www.instagram.com/p/DAbCdEfGhIj/',
    'https://www.instagram.com/explore/locations/abc/x/',
    'https://evil.example/explore/locations/1234/x/',
    'https://www.instagram.com.evil.example/explore/locations/1234/',
    'ftp://www.instagram.com/explore/locations/1234/',
  ])('refuses %j', (raw) => {
    expect(parseLocationLink(raw)).toBeNull();
  });
});

describe('locationNameError', () => {
  const withSlug = { id: locationId('1'), slugName: 'cafe aalto' };
  const without = { id: locationId('1'), slugName: null };

  it('accepts a typed name or a slug name, up to 100 characters', () => {
    expect(locationNameError('', withSlug)).toBeNull();
    expect(locationNameError('店'.repeat(100), without)).toBeNull();
  });

  it('asks for a name or a shorter one', () => {
    expect(locationNameError(' ', without)).toBe('名前を入力してください');
    expect(locationNameError('店'.repeat(101), without)).toBe('名前は100文字以内にしてください');
  });
});

describe('locationSearchUrl', () => {
  it('searches Google for Instagram location pages only', () => {
    const url = new URL(locationSearchUrl('  カフェ アアルト '));
    expect(url.origin + url.pathname).toBe('https://www.google.com/search');
    expect(url.searchParams.get('q')).toBe(
      'site:www.instagram.com/explore/locations カフェ アアルト',
    );
  });
});
