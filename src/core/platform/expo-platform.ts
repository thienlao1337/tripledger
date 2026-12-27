import NetInfo from '@react-native-community/netinfo';
import * as Haptics from 'expo-haptics';
import { AppState, Platform } from 'react-native';

/** Connectivity as reported by the OS. `null` until the first report arrives. */
export type NetworkMonitor = {
  subscribe(listener: (connected: boolean) => void): () => void;
};

const netInfo: NetworkMonitor = {
  subscribe(listener) {
    return NetInfo.addEventListener((state) => {
      // `isInternetReachable` is null while unknown: trust `isConnected` until it resolves.
      listener(state.isConnected === true && state.isInternetReachable !== false);
    });
  },
};

/**
 * NetInfo is the wrong tool on web: it probes reachability by fetching `/` (someone else's page when
 * the app is hosted under a sub-path), and in Chromium it only listens to `navigator.connection`,
 * which may stay silent when the network goes away. The browser's own events say what we need.
 */
const browserEvents: NetworkMonitor = {
  subscribe(listener) {
    const report = () => listener(navigator.onLine);
    report();
    window.addEventListener('online', report);
    window.addEventListener('offline', report);
    return () => {
      window.removeEventListener('online', report);
      window.removeEventListener('offline', report);
    };
  },
};

export const networkMonitor: NetworkMonitor = Platform.OS === 'web' ? browserEvents : netInfo;

/** Fires when the app returns to the foreground. */
export function onForeground(listener: () => void): () => void {
  let previous: string | null | undefined = AppState.currentState;
  const subscription = AppState.addEventListener('change', (next) => {
    if (previous !== 'active' && next === 'active') listener();
    previous = next;
  });
  return () => subscription.remove();
}

export type HapticsPort = {
  success(): void;
  warning(): void;
  selection(): void;
};

/** Fire-and-forget: haptics are a nicety and must never surface an error (simulators, web). */
export const expoHaptics: HapticsPort = {
  success: () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined),
  warning: () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined),
  selection: () => void Haptics.selectionAsync().catch(() => undefined),
};
