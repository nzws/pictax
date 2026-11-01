import type { LocationId } from '../bindings/LocationId';
import { locationId } from './ids';

/** Mirrors `location::NAME_MAX_CHARS`. */
export const LOCATION_NAME_MAX_CHARS = 100;

export interface LocationLink {
  id: LocationId;
  /** The name the link's slug spells, if it has one. */
  slugName: string | null;
}

const HOSTS = new Set(['instagram.com', 'www.instagram.com', 'm.instagram.com']);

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
    return new URL(text.includes('://') ? text : `https://${text}`);
  } catch {
    return null;
  }
}

function slugToName(slug: string): string | null {
  const name = (decode(slug) ?? '').replaceAll('-', ' ').split(/\s+/u).filter(Boolean).join(' ');
  return name === ''
    ? null
    : (name.match(CODE_POINT) ?? []).slice(0, LOCATION_NAME_MAX_CHARS).join('');
}

/**
 * Reads an Instagram location link the way `location::parse_link` does, so the form can name
 * the place and flag a wrong link before saving. Returns null for anything else.
 */
export function parseLocationLink(raw: string): LocationLink | null {
  const text = raw.trim();
  if (/^\d{1,30}$/u.test(text)) {
    return { id: locationId(text), slugName: null };
  }
  const url = parseUrl(text);
  if (url === null) {
    return null;
  }
  const [explore, locations, id = '', slug = ''] = url.pathname.split('/').filter(Boolean);
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    !HOSTS.has(url.hostname) ||
    explore !== 'explore' ||
    locations !== 'locations' ||
    !/^\d{1,30}$/u.test(id)
  ) {
    return null;
  }
  return { id: locationId(id), slugName: slugToName(slug) };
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

/** A Google search for the Instagram location pages matching `query`. */
export function locationSearchUrl(query: string): string {
  const url = new URL('https://www.google.com/search');
  url.searchParams.set('q', `site:www.instagram.com/explore/locations ${query.trim()}`);
  return url.toString();
}
