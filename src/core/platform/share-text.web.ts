/** Desktop browsers mostly have no share sheet: the text goes to the clipboard instead. */
export async function shareText(message: string, _url: string): Promise<{ copied: boolean }> {
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ text: message });
      return { copied: false };
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return { copied: false }; // closed by the user
    }
  }
  await navigator.clipboard.writeText(message);
  return { copied: true };
}
