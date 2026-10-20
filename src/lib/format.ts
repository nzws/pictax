const DAY_FORMAT = new Intl.DateTimeFormat('ja-JP', {
  month: 'long',
  day: 'numeric',
  weekday: 'short',
});

const TIME_FORMAT = new Intl.DateTimeFormat('ja-JP', { hour: '2-digit', minute: '2-digit' });

const DATE_TIME_FORMAT = new Intl.DateTimeFormat('ja-JP', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

const DATE_FORMAT = new Intl.DateTimeFormat('ja-JP', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
});

/** Shot times are camera-local wall clock without a zone; parse them as local time. */
function parseLocal(value: string): Date {
  return new Date(value.length === 10 ? `${value}T00:00:00` : value);
}

/** `2026-09-12` → `9月12日(土)` */
export function formatDay(day: string): string {
  return DAY_FORMAT.format(parseLocal(day));
}

export function formatTime(shotAt: string): string {
  return TIME_FORMAT.format(parseLocal(shotAt));
}

export function formatDateTime(shotAt: string): string {
  return DATE_TIME_FORMAT.format(parseLocal(shotAt));
}

export function formatDate(value: string): string {
  return DATE_FORMAT.format(parseLocal(value));
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function formatCount(count: number): string {
  return count.toLocaleString('ja-JP');
}

/** Last path component, for showing a library folder by name. */
export function folderName(path: string): string {
  return path.split('/').findLast((part) => part.length > 0) ?? path;
}
