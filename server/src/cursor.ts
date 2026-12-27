import { z } from 'zod';

/** How far a device has read each trip's feed: trip id → change_seq. */
export type FeedPositions = Readonly<Record<string, number>>;

const PositionsSchema = z.record(z.string(), z.number().int().nonnegative());

/**
 * The pull cursor: opaque to clients. One position per trip instead of one global number, so
 *
 * - a trip joined today is simply missing from the cursor and gets delivered from the start;
 * - writers of different trips never wait for each other to keep the numbers in order.
 */
export function encodeCursor(positions: FeedPositions): string {
  return Buffer.from(JSON.stringify(positions)).toString('base64url');
}

/** An unreadable cursor means "start over": pulling is idempotent, so that is always safe. */
export function decodeCursor(cursor: string | null): FeedPositions {
  if (cursor === null) return {};
  try {
    const parsed = PositionsSchema.safeParse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}
