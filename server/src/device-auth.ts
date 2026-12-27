import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';

import { eq } from 'drizzle-orm';

import type { ServerDatabase } from './database';
import { devices, serverInfo } from './schema';

const hash = (secret: string) => createHash('sha256').update(secret).digest('hex');
const matches = (secret: string, expected: string) =>
  timingSafeEqual(Buffer.from(hash(secret), 'hex'), Buffer.from(expected, 'hex'));

/**
 * Anonymous device accounts: no e-mail, no password. A device invents its own secret and
 * presents it with every request; the server only ever stores the hash.
 */
export class DeviceAuth {
  constructor(
    private readonly db: ServerDatabase,
    private readonly now: () => number,
  ) {}

  /** Repeatable with the same secret (the first answer may get lost). False: the id is taken. */
  async register(deviceId: string, secret: string): Promise<boolean> {
    await this.db
      .insert(devices)
      .values({ id: deviceId, secretHash: hash(secret), createdAt: this.now() })
      .onConflictDoNothing();
    return (await this.verify(deviceId, secret)) !== null;
  }

  /** The device behind a `<deviceId>.<secret>` token, or null. */
  async authenticate(token: string): Promise<string | null> {
    const dot = token.indexOf('.');
    return dot <= 0 ? null : this.verify(token.slice(0, dot), token.slice(dot + 1));
  }

  private async verify(deviceId: string, secret: string): Promise<string | null> {
    const [device] = await this.db.select().from(devices).where(eq(devices.id, deviceId));
    return device && matches(secret, device.secretHash) ? device.id : null;
  }
}

/** This database's identity, created on first start. A client that sees a new one uploads everything again. */
export async function getServerId(db: ServerDatabase): Promise<string> {
  await db.insert(serverInfo).values({ id: 1, serverId: randomUUID() }).onConflictDoNothing();
  const [row] = await db.select().from(serverInfo).where(eq(serverInfo.id, 1));
  if (!row) throw new Error('server_info is empty');
  return row.serverId;
}
