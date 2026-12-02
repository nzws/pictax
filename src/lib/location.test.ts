import { describe, expect, it } from 'vitest';

import { locationId } from './ids';
import {
  locationLinkError,
  locationNameError,
  locationSearchUrl,
  parseLocationLink,
} from './location';

describe('parseLocationLink', () => {
  it.each([
    [
      'https://www.facebook.com/pages/Old%20Market%20Hall,%20Helsinki/388978234502423/#',
      '388978234502423',
      'Old Market Hall, Helsinki',
    ],
    ['facebook.com/pages/Cafe-Aalto/123?ref=br_rs', '123', 'Cafe Aalto'],
    [
      'https://m.facebook.com/Old-Market-Hall-388978234502423/?ref=page_internal',
      '388978234502423',
      'Old Market Hall',
    ],
    ['https://www.facebook.com/%E3%82%AB%E3%83%95%E3%82%A7-1234/', '1234', 'カフェ'],
    ['https://www.facebook.com/profile.php?id=100064', '100064', null],
    ['https://www.facebook.com/388978234502423', '388978234502423', null],
    ['https://www.facebook.com/pages/%E3%8/1234/', '1234', null],
    ['388978234502423', '388978234502423', null],
    ['https://www.facebook.com/p/Cafe-Aalto-100063123456789/', '100063123456789', 'Cafe Aalto'],
    [
      'https://www.facebook.com/people/Cafe-Aalto/100063123456789/',
      '100063123456789',
      'Cafe Aalto',
    ],
    ['https://www.facebook.com/pages/category/Cafe/Cafe-Aalto-123456/', '123456', 'Cafe Aalto'],
    ['https://ja-jp.facebook.com/pages/x/1', '1', 'x'],
    ['https://web.facebook.com/pages/x/1', '1', 'x'],
    ['facebook.com/pages/Cafe/123?next=https://example.org/', '123', 'Cafe'],
  ])('reads %s', (raw, id, slugName) => {
    expect(parseLocationLink(raw)).toStrictEqual({ id, slugName });
  });

  it.each([
    '',
    'https://www.instagram.com/explore/locations/213385402/cafe-aalto/',
    'https://www.facebook.com/HelsinkiCentralStation',
    'https://www.facebook.com/-123',
    'https://www.facebook.com/pages/Cafe-Aalto',
    'https://www.facebook.com/profile.php',
    'https://www.facebook.com.evil.example/pages/x/1',
    'ftp://www.facebook.com/pages/x/1',
    'https://maps.google.com/?q=cafe',
  ])('refuses %j', (raw) => {
    expect(parseLocationLink(raw)).toBeNull();
  });
});

describe('locationLinkError', () => {
  it.each([
    ['', null],
    ['388978234502423', null],
    [
      'https://www.instagram.com/explore/locations/213385402/cafe-aalto/',
      'Instagram の場所 ID は使えません。Facebook の場所ページのリンクを貼り付けてください',
    ],
    ['https://www.facebook.com/HelsinkiCentralStation', 'ID を含むリンクを貼り付けてください'],
    ['https://maps.google.com/?q=cafe', 'Facebook の場所ページのリンクではありません'],
  ])('%j → %j', (raw, error) => {
    expect(locationLinkError(raw)).toBe(error);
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
  it('searches Google for Facebook place pages only', () => {
    const url = new URL(locationSearchUrl('  カフェ アアルト '));
    expect(url.origin + url.pathname).toBe('https://www.google.com/search');
    expect(url.searchParams.get('q')).toBe('site:facebook.com/pages カフェ アアルト');
  });
});
