import { z } from 'zod';

import { ParticipantNameSchema } from '@/features/trips/domain/trip-schema';

/** Router params arrive as `string | string[] | undefined`; a repeated key keeps the first value. */
const firstValue = (value: unknown) => (Array.isArray(value) ? value[0] : value);

/**
 * `tripledger://join?tripId=<uuid>&name=<display name>`. Deep links are untrusted input:
 * anything can be typed into a URL, so both fields are validated before touching the DB.
 */
export const JoinParamsSchema = z.object({
  tripId: z.preprocess(firstValue, z.uuid({ message: 'This invite link is not valid' })),
  name: z.preprocess(firstValue, ParticipantNameSchema),
});

export type JoinParams = z.output<typeof JoinParamsSchema>;

export type JoinParamsResult = { ok: true; params: JoinParams } | { ok: false; message: string };

export function parseJoinParams(raw: Record<string, unknown>): JoinParamsResult {
  const parsed = JoinParamsSchema.safeParse(raw);
  if (parsed.success) return { ok: true, params: parsed.data };
  const issue = parsed.error.issues[0];
  const field = issue?.path[0];
  if (field === 'name') return { ok: false, message: 'The invite link has no valid name in it.' };
  return { ok: false, message: 'This invite link is not valid. Ask for a new one.' };
}

/** Path + query for `Linking.createURL`, which adds the scheme (or the dev-client prefix). */
export function joinLinkQuery(
  tripId: string,
  name: string,
): { path: 'join'; queryParams: { tripId: string; name: string } } {
  return { path: 'join', queryParams: { tripId, name: name.trim() } };
}

/** Invite that could not be completed yet (trip unknown on this device): retried after each sync. */
export const PendingInviteSchema = z.object({
  tripId: z.string().min(1),
  name: ParticipantNameSchema,
  savedAt: z.number().int(),
});
export type PendingInvite = z.output<typeof PendingInviteSchema>;
export const PendingInvitesSchema = z.array(PendingInviteSchema);

export type JoinStatus =
  | { readonly kind: 'INVALID'; readonly message: string }
  | { readonly kind: 'JOINING' }
  | { readonly kind: 'JOINED'; readonly tripId: string }
  | { readonly kind: 'WAITING_FOR_NETWORK' }
  | { readonly kind: 'WAITING_FOR_SYNC' }
  | { readonly kind: 'NOT_FOUND' };

/**
 * The join screen's state, derived purely from what the database and sync status say
 * (no state machine in React): after the first write everything is a function of data.
 */
export function deriveJoinStatus(input: {
  readonly params: JoinParamsResult;
  readonly tripExists: boolean;
  readonly isMember: boolean;
  readonly pending: PendingInvite | null;
  readonly online: boolean;
  readonly lastSyncedAt: number | null;
}): JoinStatus {
  if (!input.params.ok) return { kind: 'INVALID', message: input.params.message };
  if (input.tripExists && input.isMember) return { kind: 'JOINED', tripId: input.params.params.tripId };
  if (!input.pending) return { kind: 'JOINING' };
  if (!input.online) return { kind: 'WAITING_FOR_NETWORK' };
  // A full sync finished after the invite was saved and the trip still is not here.
  if (input.lastSyncedAt !== null && input.lastSyncedAt > input.pending.savedAt) return { kind: 'NOT_FOUND' };
  return { kind: 'WAITING_FOR_SYNC' };
}
