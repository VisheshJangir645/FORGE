import React, { useEffect, useState } from "react";
import { DEFAULT_FORGE_SETTINGS } from "../../hooks/useForgeSettings";
import type { ForgeSettings, ProviderType } from "../../types/forge";
import { ForgeIcon } from "./ForgeIcon";

type SettingsTab = "provider" | "model" | "agent" | "data";

interface Props {
  isOpen: boolean;
  settings: ForgeSettings;
  availableModels: string[];
  healthStatus?: "checking" | "online" | "offline";
  onUpdateSetting: <K extends keyof ForgeSettings>(key: K, value: ForgeSettings[K]) => void;
  onChangeProvider: (provider: ProviderType) => void;
  onRefreshModels: () => Promise<void> | void;
  onClose: () => void;
}

export const SettingsModal: React.FC<Props> = ({
  isOpen,
  settings,
  availableModels,
  healthStatus = "checking",
  onUpdateSetting,
  onChangeProvider,
  onRefreshModels,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>("provider");
  const [showApiKey, setShowApiKey] = useState(false);
  const [testing, setTesting] = useState(false);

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

  const handleTestConnection = async () => {
    setTesting(true);
    try {
      await onRefreshModels();
    } finally {
      setTesting(false);
    }
  };

  const handleResetDefaults = () => {
    onChangeProvider(DEFAULT_FORGE_SETTINGS.provider);
    onUpdateSetting("model", DEFAULT_FORGE_SETTINGS.model);
    onUpdateSetting("temperature", DEFAULT_FORGE_SETTINGS.temperature);
    onUpdateSetting("contextCharBudget", DEFAULT_FORGE_SETTINGS.contextCharBudget);
    onUpdateSetting("systemPrompt", DEFAULT_FORGE_SETTINGS.systemPrompt);
    onUpdateSetting("mcpProxyUrl", DEFAULT_FORGE_SETTINGS.mcpProxyUrl);
    onUpdateSetting("approvalMode", DEFAULT_FORGE_SETTINGS.approvalMode);
    onUpdateSetting("maxToolRounds", DEFAULT_FORGE_SETTINGS.maxToolRounds);
    onUpdateSetting("userInitials", DEFAULT_FORGE_SETTINGS.userInitials);
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Runtime and Provider Settings"
      onClick={onClose}
    >
      <div className="modal-card modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="panel-title">
          <div>
            <span className="eyebrow">CONFIGURATION</span>
            <h3>Runtime &amp; Provider Settings</h3>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close settings">
            <ForgeIcon name="close" />
          </button>
        </div>

        <div className="settings-tabs" role="tablist" aria-label="Settings sections">
          {(
            [
              ["provider", "Provider & Auth"],
              ["model", "Model & Context"],
              ["agent", "Agent & Bridge"],
              ["data", "Data & Profile"],
            ] as [SettingsTab, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={activeTab === id}
              className={activeTab === id ? "settings-tab active" : "settings-tab"}
              onClick={() => setActiveTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="modal-body">
          {activeTab === "provider" && (
            <>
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
                <span>
                  Base URL{" "}
                  {settings.provider === "ollama" && (
                    <button type="button" className="inline-link" onClick={handleTestConnection}>
                      Auto-detect
                    </button>
                  )}
                </span>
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
                    <span>
                      API Key{" "}
                      <button
                        type="button"
                        className="inline-link"
                        onClick={() => setShowApiKey((v) => !v)}
                      >
                        {showApiKey ? "Hide" : "Show"}
                      </button>
                    </span>
                    <input
                      type={showApiKey ? "text" : "password"}
                      value={settings.apiKey}
                      onChange={(e) => onUpdateSetting("apiKey", e.target.value)}
                      placeholder="Stored in session only unless remembered below"
                    />
                  </label>
                  <label className="field-check">
                    <input
                      type="checkbox"
                      checked={settings.rememberApiKey}
                      onChange={(e) => onUpdateSetting("rememberApiKey", e.target.checked)}
                    />
                    <span>Remember API key in localStorage across browser restarts</span>
                  </label>
                </>
              )}

              <div className="settings-conn-row">
                <button
                  type="button"
                  className="scope-btn primary"
                  style={{ flex: "none" }}
                  onClick={() => void handleTestConnection()}
                  disabled={testing}
                >
                  {testing ? "Testing..." : "Test Connection"}
                </button>
                <span className="settings-conn-status">
                  <span className={`status-dot ${healthStatus}`} />
                  {healthStatus === "online"
                    ? `Connected (${availableModels.length} models)`
                    : healthStatus === "checking"
                      ? "Checking..."
                      : "Offline — verify URL or API key"}
                </span>
              </div>
            </>
          )}

          {activeTab === "model" && (
            <>
              <label className="field">
                <span>
                  Model{" "}
                  <button type="button" className="inline-link" onClick={handleTestConnection}>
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
            </>
          )}

          {activeTab === "agent" && (
            <>
              <label className="field">
                <span>Agent Approval Mode</span>
                <select
                  value={settings.approvalMode}
                  onChange={(e) =>
                    onUpdateSetting("approvalMode", e.target.value as ForgeSettings["approvalMode"])
                  }
                >
                  <option value="ask">Ask before writes &amp; commands (Recommended)</option>
                  <option value="auto-edits">Auto-approve file edits, ask for commands</option>
                  <option value="autonomous">Autonomous (auto-approve within workspace)</option>
                </select>
                {settings.approvalMode === "autonomous" && (
                  <small className="field-warn">
                    Autonomous mode executes file writes and shell commands inside the workspace
                    without confirmation.
                  </small>
                )}
              </label>

              <label className="field">
                <span>Max Tool Rounds ({settings.maxToolRounds})</span>
                <input
                  type="number"
                  min={5}
                  max={50}
                  step={1}
                  value={settings.maxToolRounds}
                  onChange={(e) =>
                    onUpdateSetting(
                      "maxToolRounds",
                      Math.max(5, Math.min(50, parseInt(e.target.value || "25", 10) || 25)),
                    )
                  }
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
                <span>Bridge Auth Token (optional, X-Forge-Token)</span>
                <input
                  type="password"
                  value={settings.bridgeToken ?? ""}
                  onChange={(e) => onUpdateSetting("bridgeToken", e.target.value)}
                  placeholder="Only needed if bridge requires X-Forge-Token"
                />
              </label>
            </>
          )}

          {activeTab === "data" && (
            <>
              <label className="field">
                <span>User Initials</span>
                <input
                  type="text"
                  maxLength={3}
                  value={settings.userInitials}
                  onChange={(e) => onUpdateSetting("userInitials", e.target.value.toUpperCase())}
                />
              </label>

              <div className="settings-conn-row">
                <button
                  type="button"
                  className="scope-btn danger"
                  style={{ flex: "none" }}
                  onClick={handleResetDefaults}
                >
                  Reset Settings to Defaults
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
