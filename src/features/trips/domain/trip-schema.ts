import { z } from 'zod';

import { CURRENCY_CODES } from '@/shared/lib/money';

export const TripNameSchema = z.string().trim().min(1, 'Give the trip a name').max(80);
export const ParticipantNameSchema = z.string().trim().min(1, 'Enter a name').max(40);

export const CreateTripInputSchema = z.object({
  name: TripNameSchema,
  baseCurrency: z.enum(CURRENCY_CODES),
  /** The device owner's display name in this trip (participant kind SELF). */
  ownerName: ParticipantNameSchema,
  /** Travel companions added up front (kind LOCAL). Names must be unique, owner included. */
  otherNames: z.array(ParticipantNameSchema).max(30).default([]),
});

export type CreateTripInput = z.input<typeof CreateTripInputSchema>;

/** Names compare case- and surrounding-whitespace-insensitively ("Bob" = " bob "). */
export function normalizeName(name: string): string {
  return name.trim().toLocaleLowerCase('en-US');
}
