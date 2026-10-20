import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..', '..');

function rustCommands(): string[] {
  const lib = readFileSync(join(root, 'src-tauri', 'src', 'lib.rs'), 'utf8');
  const handler = /generate_handler!\[(?<body>[^\]]*)\]/u.exec(lib)?.groups?.['body'] ?? '';
  return handler
    .split(',')
    .map((path) => path.trim().split('::').at(-1) ?? '')
    .filter((name) => name !== '')
    .toSorted((left, right) => left.localeCompare(right));
}

function tsCommands(): string[] {
  const contract = readFileSync(join(root, 'src', 'api', 'backend.ts'), 'utf8');
  const body =
    /export interface Commands \{(?<body>[\s\S]*?)\n\}/u.exec(contract)?.groups?.['body'] ?? '';
  return [...body.matchAll(/^ {2}(?<name>[a-z_]+):/gmu)]
    .map((match) => match.groups?.['name'] ?? '')
    .toSorted((left, right) => left.localeCompare(right));
}

describe('command registry', () => {
  it('registers exactly the commands the TypeScript contract declares', () => {
    const rust = rustCommands();
    expect(rust.length).toBeGreaterThan(30);
    expect(tsCommands()).toStrictEqual(rust);
  });
});
