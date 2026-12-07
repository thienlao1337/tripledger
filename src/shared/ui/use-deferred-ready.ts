import { useDeferredValue } from 'react';

/**
 * `false` for the first render of a screen, `true` immediately after, in a background
 * (interruptible) render. Database reads are synchronous, so heavy lists would otherwise
 * be built *before* the push animation starts; with this the screen appears at once with
 * a skeleton and the list fills in a frame later.
 */
export function useDeferredReady(): boolean {
  return useDeferredValue(true, false);
}
