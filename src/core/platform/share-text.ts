import { Share } from 'react-native';

/** Opens the system share sheet. `copied` is only ever true on web (share-text.web.ts). */
export async function shareText(message: string, url: string): Promise<{ copied: boolean }> {
  await Share.share({ message, url });
  return { copied: false };
}
