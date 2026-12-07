import { z } from 'zod';
import { createStore } from 'zustand/vanilla';

import { getMeta, META_KEYS, setMeta } from '@/core/db/app-meta';
import type { DbExecutor } from '@/core/db/types';

/** Sync Inspector knobs. Persisted in `app_meta` so a demo survives an app restart. */
export const DemoSettingsSchema = z.object({
  simulateOffline: z.boolean().default(false),
  latencyMs: z.number().int().min(0).max(5_000).default(400),
  failureRate: z.number().min(0).max(1).default(0),
});

export type DemoSettings = z.output<typeof DemoSettingsSchema>;

export const DEFAULT_DEMO_SETTINGS: DemoSettings = DemoSettingsSchema.parse({});

export function loadDemoSettings(db: DbExecutor): DemoSettings {
  const raw = getMeta(db, META_KEYS.demoSettings);
  if (raw === null) return DEFAULT_DEMO_SETTINGS;
  try {
    const parsed = DemoSettingsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : DEFAULT_DEMO_SETTINGS;
  } catch {
    return DEFAULT_DEMO_SETTINGS;
  }
}

export function saveDemoSettings(db: DbExecutor, settings: DemoSettings): void {
  setMeta(db, META_KEYS.demoSettings, JSON.stringify(settings));
}

export const createDemoSettingsStore = (initial: DemoSettings) => createStore<DemoSettings>()(() => initial);
export type DemoSettingsStore = ReturnType<typeof createDemoSettingsStore>;
