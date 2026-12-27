/** Value of `EXPO_PUBLIC_API_URL` for a web build that is served by the sync server itself. */
export const SAME_ORIGIN = 'same-origin';

/**
 * Where the sync server lives, or null for demo mode (the server simulated inside the app).
 * A malformed address throws at startup instead of failing quietly on every sync.
 */
export function resolveServerUrl(
  configured: string | undefined,
  pageOrigin: string | undefined = globalThis.location?.origin,
): string | null {
  const value = configured?.trim();
  if (!value) return null;
  if (value === SAME_ORIGIN) {
    if (!pageOrigin) throw new Error(`EXPO_PUBLIC_API_URL=${SAME_ORIGIN} only works in a web build`);
    return pageOrigin;
  }
  const url = new URL(value);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('EXPO_PUBLIC_API_URL must start with http:// or https://');
  }
  return url.origin;
}
