import { contextBridge, ipcRenderer } from 'electron';
import { EVENT_CHANNELS, INVOKE_CHANNELS } from '../shared/channels';

const INVOKE = new Set(INVOKE_CHANNELS);
const EVENTS = new Set(EVENT_CHANNELS);

contextBridge.exposeInMainWorld('dl', {
  invoke: (channel: string, ...args: unknown[]) => {
    if (!INVOKE.has(channel)) return Promise.resolve({ ok: false, error: `허용되지 않은 채널: ${channel}` });
    return ipcRenderer.invoke(channel, ...args);
  },
  on: (channel: string, fn: (payload: unknown) => void) => {
    if (!EVENTS.has(channel)) throw new Error(`허용되지 않은 채널: ${channel}`);
    const listener = (_e: unknown, payload: unknown) => fn(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
});
