import type { Backend } from './backend';
import type { FakeScenario } from './fake/fake-backend';
import { tauriBackend } from './tauri-backend';

export function isTauri(): boolean {
  return '__TAURI_INTERNALS__' in globalThis;
}

/** The fake's dataset, chosen with `?data=worst` or `?data=empty` in a plain browser. */
export function fakeScenario(): FakeScenario {
  const value = new URLSearchParams(globalThis.location.search).get('data');
  return value === 'worst' || value === 'empty' ? value : 'demo';
}

/**
 * The Tauri bridge inside the app window; the in-memory fake in a plain browser. The fake
 * is loaded lazily so the app bundle does not ship it.
 */
export async function selectBackend(): Promise<Backend> {
  if (isTauri()) {
    return tauriBackend;
  }
  const { createFakeBackend } = await import('./fake/fake-backend');
  return createFakeBackend({ scenario: fakeScenario() });
}
