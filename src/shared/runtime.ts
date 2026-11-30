import type { AppState, BroadcastEvent, RuntimeMessage } from './types';

export async function sendMessage<T = { ok: boolean }>(msg: RuntimeMessage): Promise<T> {
  return (await chrome.runtime.sendMessage(msg)) as T;
}

export async function fetchAppState(): Promise<AppState> {
  const res = await sendMessage<{ ok: boolean; state: AppState }>({ type: 'GET_STATE' });
  return res.state;
}

export function subscribeEvents(handler: (event: BroadcastEvent) => void): () => void {
  const listener = (message: unknown) => {
    const evt = message as BroadcastEvent | undefined;
    if (evt && (evt.type === 'STATE_UPDATED' || evt.type === 'LOCATE_TAB_EFFECT')) {
      handler(evt);
    }
  };
  chrome.runtime.onMessage.addListener(listener);
  return () => chrome.runtime.onMessage.removeListener(listener);
}
