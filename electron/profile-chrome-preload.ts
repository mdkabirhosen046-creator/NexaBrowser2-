import { contextBridge, ipcRenderer } from 'electron';

const profileArg = process.argv.find((item) => item.startsWith('--nexa-chrome-id='));
const profileId = profileArg ? profileArg.slice('--nexa-chrome-id='.length) : '';

contextBridge.exposeInMainWorld('nexaBrowserChrome', {
  profileId,
  sendAction: (action: Record<string, unknown>) => {
    ipcRenderer.send('nexa:chrome-action', { profileId, ...action });
  },
  ready: () => {
    ipcRenderer.send('nexa:chrome-ready', profileId);
  },
  onState: (callback: (state: unknown) => void) => {
    ipcRenderer.on('nexa:chrome-state', (_event, state) => callback(state));
  },
});
