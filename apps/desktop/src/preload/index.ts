import { contextBridge, ipcRenderer } from 'electron';
import { isEventChannel, isInvokeChannel } from '../shared/channels';

contextBridge.exposeInMainWorld('dl', {
  invoke: (channel: string, ...args: unknown[]) => {
    if (!isInvokeChannel(channel)) return Promise.resolve({ ok: false, error: `허용되지 않은 채널: ${channel}` });
    return ipcRenderer.invoke(channel, ...args);
  },
  on: (channel: string, fn: (payload: unknown) => void) => {
    if (!isEventChannel(channel)) throw new Error(`허용되지 않은 채널: ${channel}`);
    const listener = (_e: unknown, payload: unknown) => fn(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
});
