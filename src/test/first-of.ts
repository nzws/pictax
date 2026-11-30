/** The first item, for tests that need one to exist; throws on an empty list. */
export function firstOf<T>(items: readonly T[]): T {
  const [first] = items;
  if (first === undefined) {
    throw new Error('empty list');
  }
  return first;
}
