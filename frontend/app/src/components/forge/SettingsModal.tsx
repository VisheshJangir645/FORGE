import React, { useEffect } from "react";
import type { ForgeSettings, ProviderType } from "../../types/forge";
import { ForgeIcon } from "./ForgeIcon";

interface Props {
  isOpen: boolean;
  settings: ForgeSettings;
  availableModels: string[];
  onUpdateSetting: <K extends keyof ForgeSettings>(key: K, value: ForgeSettings[K]) => void;
  onChangeProvider: (provider: ProviderType) => void;
  onRefreshModels: () => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<Props> = ({
  isOpen,
  settings,
  availableModels,
  onUpdateSetting,
  onChangeProvider,
  onRefreshModels,
  onClose,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Runtime and Provider Settings"
      onClick={onClose}
    >
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="panel-title">
          <div>
            <span className="eyebrow">CONFIGURATION</span>
            <h3>Runtime & Provider Settings</h3>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close settings">
            <ForgeIcon name="close" />
          </button>
        </div>

        <div className="modal-body">
          <label className="field">
            <span>Provider</span>
            <select
              value={settings.provider}
              onChange={(e) => onChangeProvider(e.target.value as ProviderType)}
            >
              <option value="ollama">Ollama (Local)</option>
              <option value="openai-compatible">
                OpenAI-Compatible (LM Studio / vLLM / OpenAI)
              </option>
              <option value="gemini">Google Gemini</option>
            </select>
          </label>

          <label className="field">
            <span>Base URL</span>
            <input
              type="url"
              value={settings.baseUrl}
              onChange={(e) => onUpdateSetting("baseUrl", e.target.value)}
              placeholder="http://localhost:11434"
            />
          </label>

          {settings.provider !== "ollama" && (
            <>
              <label className="field">
                <span>API Key</span>
                <input
                  type="password"
                  value={settings.apiKey}
                  onChange={(e) => onUpdateSetting("apiKey", e.target.value)}
                  placeholder="Stored in session only unless remembered below"
                />
              </label>
              <label
                className="field"
                style={{ flexDirection: "row", alignItems: "center", gap: "8px" }}
              >
                <input
                  type="checkbox"
                  checked={settings.rememberApiKey}
                  onChange={(e) => onUpdateSetting("rememberApiKey", e.target.checked)}
                />
                <span>Remember API key in localStorage across browser restarts</span>
              </label>
            </>
          )}

          <label className="field">
            <span>
              Model{" "}
              <button type="button" className="inline-link" onClick={onRefreshModels}>
                Refresh list
              </button>
            </span>
            <input
              type="text"
              list="forge-model-list"
              value={settings.model}
              onChange={(e) => onUpdateSetting("model", e.target.value)}
              placeholder="Enter or pick any model"
            />
            <datalist id="forge-model-list">
              {availableModels.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </label>

          <label className="field">
            <span>Temperature ({settings.temperature.toFixed(2)})</span>
            <input
              type="range"
              min="0"
              max="2"
              step="0.05"
              value={settings.temperature}
              onChange={(e) => onUpdateSetting("temperature", parseFloat(e.target.value))}
            />
          </label>

          <label className="field">
            <span>Context Char Budget ({settings.contextCharBudget})</span>
            <input
              type="number"
              min={1000}
              max={200000}
              step={1000}
              value={settings.contextCharBudget}
              onChange={(e) =>
                onUpdateSetting(
                  "contextCharBudget",
                  Math.max(1000, parseInt(e.target.value || "16000", 10)),
                )
              }
            />
          </label>

          <label className="field">
            <span>Global System Prompt Override (optional)</span>
            <textarea
              rows={3}
              value={settings.systemPrompt}
              onChange={(e) => onUpdateSetting("systemPrompt", e.target.value)}
              placeholder="Leave empty to use the active Sub-agent prompt..."
            />
          </label>

          <label className="field">
            <span>Local Bridge / MCP Proxy URL (optional)</span>
            <input
              type="url"
              value={settings.mcpProxyUrl}
              onChange={(e) => onUpdateSetting("mcpProxyUrl", e.target.value)}
              placeholder="e.g. http://127.0.0.1:4571"
            />
          </label>

          <label className="field">
            <span>User Initials</span>
            <input
              type="text"
              maxLength={3}
              value={settings.userInitials}
              onChange={(e) => onUpdateSetting("userInitials", e.target.value.toUpperCase())}
            />
          </label>
        </div>
      </div>
    </div>
  );
};
