import { useCallback, useEffect, useState } from "react";
import type { ForgeSettings } from "../types/forge";
import { getDefaultBaseUrl } from "../lib/llmStream";

const SETTINGS_KEY = "forge-settings-v1";

export const DEFAULT_FORGE_SETTINGS: ForgeSettings = {
  provider: "ollama",
  baseUrl: getDefaultBaseUrl("ollama"),
  apiKey: "",
  model: "llama3.1",
  temperature: 0.2,
  systemPrompt: "",
  contextCharBudget: 16000,
  userInitials: "ME",
  mcpProxyUrl: "",
};

export function useForgeSettings() {
  const [settings, setSettings] = useState<ForgeSettings>(DEFAULT_FORGE_SETTINGS);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        setSettings({
          ...DEFAULT_FORGE_SETTINGS,
          ...parsed,
          temperature:
            typeof parsed.temperature === "number" && !Number.isNaN(parsed.temperature)
              ? parsed.temperature
              : DEFAULT_FORGE_SETTINGS.temperature,
          contextCharBudget:
            typeof parsed.contextCharBudget === "number" && parsed.contextCharBudget > 0
              ? parsed.contextCharBudget
              : DEFAULT_FORGE_SETTINGS.contextCharBudget,
        });
      }
    } catch {
      // Keep defaults on parse error
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage quota errors
    }
  }, [settings, hydrated]);

  const updateSetting = useCallback(
    <K extends keyof ForgeSettings>(key: K, value: ForgeSettings[K]) => {
      setSettings((prev) => ({ ...prev, [key]: value }));
    },
    [],
  );

  const setProvider = useCallback((provider: ForgeSettings["provider"]) => {
    setSettings((prev) => ({
      ...prev,
      provider,
      baseUrl: getDefaultBaseUrl(provider),
      model: provider === "gemini" ? "gemini-2.5-flash" : prev.model,
    }));
  }, []);

  return { settings, updateSetting, setProvider, hydrated };
}
