import { checked, type Gap, type LookedUp } from '../checked';

/** A part of the warnings for a route, as it was looked up at some time. */
export function lookedUp<T>(found: T[], gaps: Gap[] = [], lookedUpUnixS = 0): LookedUp<T> {
  return { ...checked(found, gaps), lookedUpUnixS };
}
