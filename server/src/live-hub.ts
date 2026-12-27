import type { TripChange } from './database';

export type LiveClient = { send(data: string): void };

/**
 * Sockets of the devices connected to *this* instance. Told about changes by the database
 * (so every instance hears of every change) and passes a bare "changed" on to the trip's
 * other members. No trip data goes through here.
 */
export class LiveHub {
  private readonly clients = new Map<string, Set<LiveClient>>();

  constructor(private readonly membersOf: (tripId: string) => Promise<readonly string[]>) {}

  add(deviceId: string, client: LiveClient): () => void {
    const sockets = this.clients.get(deviceId) ?? new Set();
    this.clients.set(deviceId, sockets.add(client));
    client.send(JSON.stringify({ type: 'ready' }));
    return () => {
      sockets.delete(client);
      if (sockets.size === 0 && this.clients.get(deviceId) === sockets) this.clients.delete(deviceId);
    };
  }

  async announce(change: TripChange): Promise<void> {
    if (this.clients.size === 0) return;
    for (const deviceId of await this.membersOf(change.tripId)) {
      if (deviceId === change.deviceId) continue;
      for (const client of this.clients.get(deviceId) ?? []) client.send(JSON.stringify({ type: 'changed' }));
    }
  }
}
