/** Closes an exhaustive switch; the type checker proves this is never called. */
export function unreachable(value: never): never {
  throw new Error(`unreachable: ${JSON.stringify(value)}`);
}
