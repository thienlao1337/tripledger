import NetInfo from '@react-native-community/netinfo';
import * as Haptics from 'expo-haptics';
import { AppState, Platform } from 'react-native';

/** Connectivity as reported by the OS. `null` until the first report arrives. */
export type NetworkMonitor = {
  subscribe(listener: (connected: boolean) => void): () => void;
};

// On web NetInfo probes reachability by fetching `/`. When the app is hosted under a sub-path
// (the GitHub Pages demo lives at /tripledger/) that URL is someone else's page or a 404, so the
// probe reports "no internet" forever. The browser's own online/offline events are enough there.
const probesReachability = Platform.OS !== 'web';
if (!probesReachability) {
  NetInfo.configure({ reachabilityShouldRun: () => false });
}

export const netInfoMonitor: NetworkMonitor = {
  subscribe(listener) {
    return NetInfo.addEventListener((state) => {
      // `isInternetReachable` is null while unknown: trust `isConnected` until it resolves.
      // Without the probe NetInfo reports it as false, so it means nothing on web.
      const reachable = !probesReachability || state.isInternetReachable !== false;
      listener(state.isConnected === true && reachable);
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
