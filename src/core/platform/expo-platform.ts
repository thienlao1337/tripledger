import NetInfo from '@react-native-community/netinfo';
import * as Haptics from 'expo-haptics';
import { AppState } from 'react-native';

/** Connectivity as reported by the OS. `null` until the first report arrives. */
export type NetworkMonitor = {
  subscribe(listener: (connected: boolean) => void): () => void;
};

export const netInfoMonitor: NetworkMonitor = {
  subscribe(listener) {
    return NetInfo.addEventListener((state) => {
      // `isInternetReachable` is null while unknown: trust `isConnected` until it resolves.
      listener(state.isConnected === true && state.isInternetReachable !== false);
    });
  },
};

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
