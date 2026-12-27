import { createContext, useContext } from 'react';

import type { ChangeSource } from '@/core/db/change-source';
import type { AppDatabase } from '@/core/db/types';
import type { HapticsPort } from '@/core/platform/expo-platform';
import type { DemoSettings, DemoSettingsStore } from '@/core/sync/demo-settings';
import type { SimulatedRemoteApi } from '@/core/sync/simulated-remote/simulated-remote-api';
import type { SyncEngine } from '@/core/sync/sync-engine';
import type { SyncStatusStore } from '@/core/sync/sync-status';
import type { ExpensesRepository } from '@/features/expenses/data/expenses-repository';
import type { TripsRepository } from '@/features/trips/data/trips-repository';

/** The app's dependency graph, built once by `createAppServices` (the composition root). */
export type AppServices = {
  readonly db: AppDatabase;
  readonly deviceId: string;
  /** Wall clock for the UI (relative times, countdowns, rate staleness). Injected so tests control it. */
  readonly now: () => number;
  readonly trips: TripsRepository;
  readonly expenses: ExpensesRepository;
  readonly engine: SyncEngine;
  /** The in-app server of demo mode. Null when the app talks to a real one. */
  readonly simulator: SimulatedRemoteApi | null;
  /** Address of the real server. Null in demo mode. */
  readonly serverUrl: string | null;
  readonly changes: ChangeSource;
  readonly haptics: HapticsPort;
  readonly syncStatus: SyncStatusStore;
  readonly demoSettings: DemoSettingsStore;
  readonly updateDemoSettings: (patch: Partial<DemoSettings>) => void;
  /** Effective connectivity used by the engine: OS network && !simulateOffline. */
  readonly isOnline: () => boolean;
  /** Wires triggers (NetInfo, foreground, change listener). Returns a teardown. */
  readonly start: () => () => void;
};

export const AppServicesContext = createContext<AppServices | null>(null);

export function useAppServices(): AppServices {
  const services = useContext(AppServicesContext);
  if (!services) throw new Error('useAppServices must be used inside <AppServicesProvider>');
  return services;
}
