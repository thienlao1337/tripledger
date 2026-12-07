import { Alert } from 'react-native';

export type ConfirmOptions = {
  readonly title: string;
  readonly message: string;
  /** The button that does it: "Delete trip", not "OK". */
  readonly confirmLabel: string;
  readonly destructive?: boolean;
};

/** Asks before an action that cannot be undone. Resolves `true` when the user confirms. */
export function confirmAction({ title, message, confirmLabel, destructive = false }: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: confirmLabel, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

/** Tells the user why something did not happen. */
export function notify(title: string, message: string): void {
  Alert.alert(title, message);
}
