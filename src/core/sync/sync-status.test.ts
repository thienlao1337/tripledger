import { createTestDatabase } from '@/core/db/testing/create-test-database';

import { DEFAULT_DEMO_SETTINGS, loadDemoSettings, saveDemoSettings } from './demo-settings';
import { deriveSyncBadge } from './sync-status';

const counts = (PENDING = 0, IN_FLIGHT = 0, FAILED = 0) => ({
  PENDING,
  IN_FLIGHT,
  FAILED,
  total: PENDING + IN_FLIGHT + FAILED,
});

describe('deriveSyncBadge', () => {
  it.each([
    [
      { online: true, isSyncing: false, counts: counts() },
      { kind: 'SYNCED', label: 'Synced' },
    ],
    [
      { online: true, isSyncing: false, counts: counts(2) },
      { kind: 'PENDING', label: '2 pending' },
    ],
    [
      { online: true, isSyncing: true, counts: counts(1, 1) },
      { kind: 'SYNCING', label: 'Syncing 2…' },
    ],
    [
      { online: false, isSyncing: false, counts: counts() },
      { kind: 'OFFLINE', label: 'Offline' },
    ],
    [
      { online: false, isSyncing: false, counts: counts(3) },
      { kind: 'OFFLINE', label: 'Offline · 3 pending' },
    ],
    [
      { online: true, isSyncing: true, counts: counts(1, 0, 2) },
      { kind: 'FAILED', label: '2 failed' },
    ],
  ])('%o → %o', (input, expected) => {
    expect(deriveSyncBadge(input)).toMatchObject(expected);
  });
});

describe('demo settings persistence', () => {
  it('round-trips through app_meta and falls back to defaults on garbage', () => {
    const t = createTestDatabase();
    expect(loadDemoSettings(t.db)).toEqual(DEFAULT_DEMO_SETTINGS);
    saveDemoSettings(t.db, { simulateOffline: true, latencyMs: 1200, failureRate: 0.3 });
    expect(loadDemoSettings(t.db)).toEqual({ simulateOffline: true, latencyMs: 1200, failureRate: 0.3 });
    t.sqlite.prepare(`UPDATE app_meta SET value = '{"latencyMs": -5' WHERE key = 'demo.settings'`).run();
    expect(loadDemoSettings(t.db)).toEqual(DEFAULT_DEMO_SETTINGS);
    t.close();
  });
});
