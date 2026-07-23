import { useState, useEffect } from 'react';

export interface AppSettings {
  baseUrl: string;
  model: string;
  systemPrompt: string;
  temperature: number;
  autoLaunch: boolean;
}

const SETTINGS_KEY = 'assistant-settings';

const DEFAULT_SETTINGS: AppSettings = {
  baseUrl: import.meta.env.VITE_OLLAMA_BASE_URL || 'http://localhost:11434',
  model: import.meta.env.VITE_DEFAULT_MODEL || 'llama3.1',
  systemPrompt: '',
  temperature: import.meta.env.VITE_DEFAULT_TEMPERATURE ? parseFloat(import.meta.env.VITE_DEFAULT_TEMPERATURE) : 0.7,
  autoLaunch: false,
};

export function useSettings() {
  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const stored = localStorage.getItem(SETTINGS_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        return {
          ...DEFAULT_SETTINGS,
          ...parsed,
          temperature: typeof parsed.temperature === 'number' ? parsed.temperature : DEFAULT_SETTINGS.temperature,
        };
      }
    } catch (e) {
      console.warn('Failed to parse settings from localStorage', e);
    }
    return DEFAULT_SETTINGS;
  });

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch (e) {
      console.warn('Failed to save settings to localStorage', e);
    }

    // Sync relevant settings to Electron main process (for the Express server)
    if (window.electronAPI?.syncSettings) {
      window.electronAPI.syncSettings({
        baseUrl: settings.baseUrl,
        model: settings.model,
        temperature: settings.temperature
      }).catch((err: unknown) => console.warn('Failed to sync settings to main process', err));
    }
  }, [settings]);

  const updateSetting = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setSettings((prev) => ({
      ...prev,
      [key]: value
    }));
  };

  return { settings, updateSetting };
}
