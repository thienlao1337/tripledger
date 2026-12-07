import { randomUUID } from 'expo-crypto';

import type { IdGenerator } from './ids';

/** Cryptographically random UUIDv4 via expo-crypto (native CSPRNG). */
export const expoIdGenerator: IdGenerator = { next: () => randomUUID() };
