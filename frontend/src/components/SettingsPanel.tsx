import React, { useState, useEffect, useCallback } from 'react';
import styles from './SettingsPanel.module.css';
import type { AppSettings } from '../hooks/useSettings';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettings;
  updateSetting: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
}

export const SettingsPanel: React.FC<Props> = ({ isOpen, onClose, settings, updateSetting }) => {
  const [models, setModels] = useState<string[]>([]);
  const [isFetchingModels, setIsFetchingModels] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);

  const isValidUrl = (url: string) => {
    try {
      new URL(url);
      return true;
    } catch {
      return false;
    }
  };

  const fetchModels = useCallback(async (baseUrl: string) => {
    if (!isValidUrl(baseUrl)) return;
    
    setIsFetchingModels(true);
    try {
      // Clean up trailing slash just in case
      const cleanUrl = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
      const res = await fetch(`${cleanUrl}/api/tags`);
      if (!res.ok) throw new Error('Failed to fetch');
      const data = await res.json();
      if (data && data.models && Array.isArray(data.models)) {
        setModels(data.models.map((m: any) => m.name));
      }
    } catch (err) {
      console.warn("Could not fetch Ollama models:", err);
      // Fallback: we just keep the models empty, triggering the free-text input fallback
      setModels([]);
    } finally {
      setIsFetchingModels(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      fetchModels(settings.baseUrl);
      
      // Sync auto launch state from OS
      if (window.electronAPI) {
        window.electronAPI.getAutoLaunchState().then((isEnabled: boolean) => {
          if (isEnabled !== settings.autoLaunch) {
            updateSetting('autoLaunch', isEnabled);
          }
        }).catch((err: any) => console.error('Failed to sync auto launch state', err));
      }
    }
  }, [isOpen, settings.baseUrl, fetchModels]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const handleBaseUrlChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newUrl = e.target.value;
    updateSetting('baseUrl', newUrl);
    if (!isValidUrl(newUrl)) {
      setUrlError('Invalid URL format (e.g., http://localhost:11434)');
    } else {
      setUrlError(null);
    }
  };

  if (!isOpen) return null;

  return (
    <>
      <div className={styles.backdrop} onClick={onClose} />
      <div className={styles.drawer}>
        <div className={styles.header}>
          <h2>Settings</h2>
          <button className={styles.closeButton} onClick={onClose}>&times;</button>
        </div>

        <div className={styles.body}>
          <div className={styles.formGroup}>
            <label>Ollama Base URL</label>
            <input 
              type="text" 
              value={settings.baseUrl} 
              onChange={handleBaseUrlChange} 
              className={urlError ? styles.inputError : ''}
            />
            {urlError && <div className={styles.errorText}>{urlError}</div>}
          </div>

          <div className={styles.formGroup}>
            <label>
              Model
              <button 
                className={styles.refreshButton} 
                onClick={() => fetchModels(settings.baseUrl)}
                title="Refresh models"
                disabled={isFetchingModels || !!urlError}
              >
                ↻
              </button>
            </label>
            {models.length > 0 ? (
              <select 
                value={settings.model} 
                onChange={(e) => updateSetting('model', e.target.value)}
              >
                {models.map(m => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            ) : (
              <input 
                type="text" 
                value={settings.model} 
                onChange={(e) => updateSetting('model', e.target.value)}
                placeholder="e.g. llama3.1"
              />
            )}
          </div>

          <div className={styles.formGroup}>
            <label>System Prompt</label>
            <textarea 
              value={settings.systemPrompt} 
              onChange={(e) => updateSetting('systemPrompt', e.target.value)}
              placeholder="e.g. You are a concise coding assistant..."
              rows={4}
            />
          </div>

          <div className={styles.formGroup}>
            <label>Temperature ({settings.temperature.toFixed(2)})</label>
            <input 
              type="range" 
              min="0" 
              max="2" 
              step="0.05" 
              value={settings.temperature} 
              onChange={(e) => updateSetting('temperature', parseFloat(e.target.value))}
            />
          </div>

          {/* Only show auto-launch if electron API is available */}
          {window.electronAPI && (
            <div className={styles.formGroup}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <input
                  type="checkbox"
                  checked={settings.autoLaunch}
                  onChange={async (e) => {
                    const checked = e.target.checked;
                    try {
                      const finalState = await window.electronAPI!.toggleAutoLaunch(checked);
                      updateSetting('autoLaunch', finalState);
                    } catch (err) {
                      console.error('Failed to toggle auto-launch', err);
                      // Revert toggle if it fails
                      updateSetting('autoLaunch', !checked);
                    }
                  }}
                />
                Launch on Login (Background)
              </label>
            </div>
          )}
        </div>
      </div>
    </>
  );
};
