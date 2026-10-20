import type { Backend } from './backend';
import { createFakeBackend } from './fake/fake-backend';
import { tauriBackend } from './tauri-backend';

/** The Tauri bridge inside the app window; the in-memory fake in a plain browser. */
export function selectBackend(): Backend {
  return '__TAURI_INTERNALS__' in globalThis ? tauriBackend : createFakeBackend();
}
