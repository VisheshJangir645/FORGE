/**
 * Type declarations for the Electron preload API exposed via contextBridge.
 * This replaces `(window as any).electronAPI` casts with proper type safety.
 */
export interface ElectronAPI {
  toggleAutoLaunch: (enabled: boolean) => Promise<boolean>;
  getAutoLaunchState: () => Promise<boolean>;
  syncSettings: (settings: { baseUrl: string; model: string; temperature: number }) => Promise<{
    baseUrl: string;
    model: string;
    temperature: number;
  }>;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}
