import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  toggleAutoLaunch: (enabled: boolean) => ipcRenderer.invoke('toggle-auto-launch', enabled),
  getAutoLaunchState: () => ipcRenderer.invoke('get-auto-launch-state'),
  syncSettings: (settings: { baseUrl: string; model: string; temperature: number }) =>
    ipcRenderer.invoke('sync-settings', settings)
});
