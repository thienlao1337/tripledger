/** Generates globally unique ids (UUIDv4 in the app). Injected so tests are deterministic. */
export type IdGenerator = { next(): string };

/** Deterministic ids for tests and fixtures: `${prefix}-0001`, `${prefix}-0002`, … */
export function createSequentialIds(prefix = 'id'): IdGenerator {
  let counter = 0;
  return { next: () => `${prefix}-${String(++counter).padStart(4, '0')}` };
}
