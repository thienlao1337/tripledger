import type { ConfirmOptions } from './confirm-action';

export type { ConfirmOptions } from './confirm-action';

// react-native-web's Alert.alert is a no-op, so destructive actions would silently do nothing.
export function confirmAction({ title, message }: ConfirmOptions): Promise<boolean> {
  return Promise.resolve(window.confirm(`${title}\n\n${message}`));
}

export function notify(title: string, message: string): void {
  window.alert(`${title}\n\n${message}`);
}
