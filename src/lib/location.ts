import type { LocationId } from '../bindings/LocationId';
import { locationId } from './ids';

/** Mirrors `location::NAME_MAX_CHARS`. */
export const LOCATION_NAME_MAX_CHARS = 100;

export interface LocationLink {
  id: LocationId;
  /** The name the link's slug spells, if it has one. */
  slugName: string | null;
}

const DIGITS = /^\d{1,30}$/u;
const NAME_AND_ID = /^(?<name>.+)-(?<id>\d+)$/u;

const NOT_A_LINK = 'Facebook の場所ページのリンクではありません';
const NO_ID = 'ID を含むリンクを貼り付けてください';
const INSTAGRAM =
  'Instagram の場所 ID は使えません。Facebook の場所ページのリンクを貼り付けてください';

const CODE_POINT = /./gsu;

/** Length in Unicode scalar values, like Rust's `chars().count()`. */
function charCount(text: string): number {
  return text.match(CODE_POINT)?.length ?? 0;
}

function decode(slug: string): string | null {
  try {
    return decodeURIComponent(slug);
  } catch {
    return null;
  }
}

function parseUrl(text: string): URL | null {
  try {
    return new URL(/^[a-z][a-z\d+.-]*:\/\//iu.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
}

function slugToName(slug: string): string | null {
  const name = (decode(slug) ?? '')
    .replaceAll(/[-+]/gu, ' ')
    .split(/\s+/u)
    .filter(Boolean)
    .join(' ');
  return name === ''
    ? null
    : (name.match(CODE_POINT) ?? []).slice(0, LOCATION_NAME_MAX_CHARS).join('');
}

function isHostOf(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/** `<name>-<id>` or `<id>`, the last path segment of most Page links. */
function named(slug: string): LocationLink | string {
  if (/^\d+$/u.test(slug)) {
    return linkOf(slug, null);
  }
  const groups = NAME_AND_ID.exec(slug)?.groups;
  return groups === undefined ? NO_ID : linkOf(groups['id'] ?? '', groups['name'] ?? '');
}

function linkOf(id: string, slug: string | null): LocationLink | string {
  return DIGITS.test(id)
    ? { id: locationId(id), slugName: slug === null ? null : slugToName(slug) }
    : NO_ID;
}

/** The link, or why it is not one. Mirrors `location::parse_link`. */
function readLink(raw: string): LocationLink | string {
  const text = raw.trim();
  if (DIGITS.test(text)) {
    return { id: locationId(text), slugName: null };
  }
  const url = parseUrl(text);
  if (url === null || !['https:', 'http:'].includes(url.protocol)) {
    return NOT_A_LINK;
  }
  if (isHostOf(url.hostname, 'instagram.com')) {
    return INSTAGRAM;
  }
  if (!isHostOf(url.hostname, 'facebook.com')) {
    return NOT_A_LINK;
  }
  const segments = url.pathname.split('/').filter(Boolean);
  const [first = '', second, third, fourth] = segments;
  if (first === 'pages' && second === 'category' && fourth !== undefined) {
    return named(fourth);
  }
  if ((first === 'pages' || first === 'people') && second !== undefined && third !== undefined) {
    return linkOf(third, second);
  }
  if (first === 'p' && second !== undefined && segments.length === 2) {
    return named(second);
  }
  if (segments.length !== 1) {
    return NO_ID;
  }
  return first === 'profile.php' ? linkOf(url.searchParams.get('id') ?? '', null) : named(first);
}

/**
 * Reads a Facebook place page link the way `location::parse_link` does, so the form can
 * name the place and flag a wrong link before saving. Returns null for anything else.
 */
export function parseLocationLink(raw: string): LocationLink | null {
  const read = readLink(raw);
  return typeof read === 'string' ? null : read;
}

/** Why the pasted text is not a usable link, or null when it is one or still empty. */
export function locationLinkError(raw: string): string | null {
  if (raw.trim() === '') {
    return null;
  }
  const read = readLink(raw);
  return typeof read === 'string' ? read : null;
}

/** Why the typed name cannot be saved for this link, or null when it can. */
export function locationNameError(typed: string, link: LocationLink): string | null {
  const name = typed.trim();
  if (charCount(name) > LOCATION_NAME_MAX_CHARS) {
    return `名前は${LOCATION_NAME_MAX_CHARS}文字以内にしてください`;
  }
  if (name === '' && link.slugName === null) {
    return '名前を入力してください';
  }
  return null;
}

/** A Google search for the Facebook place pages matching `query`. */
export function locationSearchUrl(query: string): string {
  const url = new URL('https://www.google.com/search');
  url.searchParams.set('q', `site:facebook.com/pages ${query.trim()}`);
  return url.toString();
}
