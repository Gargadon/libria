import { Channel, invoke, isTauri } from '@tauri-apps/api/core';
import { platform } from '@tauri-apps/plugin-os';

export function isAndroid(): boolean {
  return isTauri() && platform() === 'android';
}

interface DocumentResult {
  cancelled?: boolean;
  path?: string;
  writable?: boolean;
  text?: string;
}

type DocumentRequest =
  | { op: 'open'; path?: string }
  | { op: 'save'; name: string; path?: string; text: string }
  | { op: 'export'; name: string; data: string }
  | { op: 'print'; name: string; text: string };

export async function androidDocument(request: DocumentRequest): Promise<DocumentResult> {
  try {
    return await invoke<DocumentResult>('android_document', { request });
  } catch (error) {
    throw new Error(String(error));
  }
}

export async function exportAndroid(blob: Blob, name: string): Promise<void> {
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  await androidDocument({ op: 'export', name, data });
}

export function showAndroidKeyboard(): void {
  void invoke('android_show_keyboard').catch(() => {});
}

export function setAndroidWelcomeAds(visible: boolean): void {
  if (isAndroid()) void invoke('android_welcome_ads', { visible }).catch(() => {});
}

export const androidDictation: Pick<DesktopAPI, 'dictationStart' | 'dictationStop'> = {
  dictationStart: (id, lang, callback) => {
    const events = new Channel<DictationEvent>();
    events.onmessage = callback;
    return invoke('speech_start', { id, lang, events });
  },
  dictationStop: (id, abort) => invoke('speech_stop', { id, abort }),
};
