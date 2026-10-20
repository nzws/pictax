import type { Backend } from './backend';
import { createFakeBackend } from './fake/fake-backend';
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

/** The Tauri bridge inside the app window; the in-memory fake in a plain browser. */
export function selectBackend(): Backend {
  return isTauri() ? tauriBackend : createFakeBackend({ scenario: fakeScenario() });
}
