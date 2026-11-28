import { contextBridge, ipcRenderer } from 'electron';

// Preload bridge for NexaBrowser Desktop (Electron + Chromium)
contextBridge.exposeInMainWorld('nexaDesktop', {
  launchProfile: (profileConfig: unknown) => ipcRenderer.invoke('nexa:launch-profile', profileConfig),
  stopProfile: (profileId: string) => ipcRenderer.invoke('nexa:stop-profile', profileId),
  wipeProfileSession: (partitionKey: string, profileId: string) =>
    ipcRenderer.invoke('nexa:wipe-profile', { partitionKey, profileId }),
  getActivePartitions: () => ipcRenderer.invoke('nexa:active-partitions'),
  humanType: (profileId: string, text: string, options?: unknown) =>
    ipcRenderer.invoke('nexa:human-type', { profileId, text, options }),
});
