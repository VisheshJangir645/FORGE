import { useCallback, useEffect, useState } from "react";
import type { ForgeSettings } from "../types/forge";
import { getDefaultBaseUrl } from "../lib/llmStream";

const SETTINGS_KEY = "forge-settings-v1";
const SESSION_KEY = "forge-session-api-key";

export const DEFAULT_FORGE_SETTINGS: ForgeSettings = {
  provider: "ollama",
  baseUrl: getDefaultBaseUrl("ollama"),
  apiKey: "",
  rememberApiKey: false,
  model: "llama3.1",
  temperature: 0.2,
  systemPrompt: "",
  contextCharBudget: 16000,
  userInitials: "ME",
  mcpProxyUrl: "",
  bridgeToken: "",
  approvalMode: "ask",
  maxToolRounds: 25,
};

function getInitialDesktopMcpUrl(): string {
  if (typeof window !== "undefined") {
    const injected = (window as { __FORGE_BRIDGE_URL__?: unknown }).__FORGE_BRIDGE_URL__;
    if (typeof injected === "string" && injected.trim()) {
      return injected.trim().replace(/\/+$/, "");
    }
  }
  return "";
}

function getInitialDesktopBridgeToken(): string {
  if (typeof window !== "undefined") {
    const injected = (window as { __FORGE_BRIDGE_TOKEN__?: unknown }).__FORGE_BRIDGE_TOKEN__;
    if (typeof injected === "string" && injected.trim()) {
      return injected.trim();
    }
  }
  return "";
}

export function useForgeSettings() {
  const [settings, setSettings] = useState<ForgeSettings>(() => ({
    ...DEFAULT_FORGE_SETTINGS,
    mcpProxyUrl: getInitialDesktopMcpUrl(),
    bridgeToken: getInitialDesktopBridgeToken(),
  }));
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      const sessionApiKey = sessionStorage.getItem(SESSION_KEY) ?? "";
      if (raw) {
        const parsed = JSON.parse(raw);
        const rememberApiKey = Boolean(parsed.rememberApiKey);
        const parsedMcpUrl = typeof parsed.mcpProxyUrl === "string" ? parsed.mcpProxyUrl : "";
        const parsedBridgeToken = typeof parsed.bridgeToken === "string" ? parsed.bridgeToken : "";
        setSettings({
          ...DEFAULT_FORGE_SETTINGS,
          ...parsed,
          mcpProxyUrl: parsedMcpUrl || getInitialDesktopMcpUrl(),
          bridgeToken: parsedBridgeToken || getInitialDesktopBridgeToken(),
          rememberApiKey,
          apiKey: rememberApiKey
            ? typeof parsed.apiKey === "string"
              ? parsed.apiKey
              : ""
            : sessionApiKey,
          temperature:
            typeof parsed.temperature === "number" && !Number.isNaN(parsed.temperature)
              ? parsed.temperature
              : DEFAULT_FORGE_SETTINGS.temperature,
          contextCharBudget:
            typeof parsed.contextCharBudget === "number" && parsed.contextCharBudget > 0
              ? parsed.contextCharBudget
              : DEFAULT_FORGE_SETTINGS.contextCharBudget,
          approvalMode:
            parsed.approvalMode === "ask" ||
            parsed.approvalMode === "auto-edits" ||
            parsed.approvalMode === "autonomous"
              ? parsed.approvalMode
              : DEFAULT_FORGE_SETTINGS.approvalMode,
          maxToolRounds:
            typeof parsed.maxToolRounds === "number" && !Number.isNaN(parsed.maxToolRounds)
              ? Math.max(5, Math.min(50, Math.round(parsed.maxToolRounds)))
              : DEFAULT_FORGE_SETTINGS.maxToolRounds,
        });
      } else if (sessionApiKey) {
        setSettings((prev) => ({ ...prev, apiKey: sessionApiKey }));
      }
    } catch {
      // Keep defaults on parse error
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      const toPersist: ForgeSettings = settings.rememberApiKey
        ? settings
        : { ...settings, apiKey: "" };
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(toPersist));
      if (settings.rememberApiKey) {
        sessionStorage.removeItem(SESSION_KEY);
      } else if (settings.apiKey) {
        sessionStorage.setItem(SESSION_KEY, settings.apiKey);
      } else {
        sessionStorage.removeItem(SESSION_KEY);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [settings, hydrated]);

  const updateSetting = useCallback(
    <K extends keyof ForgeSettings>(key: K, value: ForgeSettings[K]) => {
      setSettings((prev) => {
        if (key === "model" && typeof value === "string") {
          return {
            ...prev,
            model: value,
            providerModels: { ...prev.providerModels, [prev.provider]: value },
          };
        }
        return { ...prev, [key]: value };
      });
    },
    [],
  );

  const setProvider = useCallback((provider: ForgeSettings["provider"]) => {
    setSettings((prev) => {
      const savedModels: Partial<Record<ForgeSettings["provider"], string>> = {
        ...prev.providerModels,
        [prev.provider]: prev.model,
      };
      const remembered = savedModels[provider];
      const nextModel = remembered ?? "";
      return {
        ...prev,
        provider,
        baseUrl: getDefaultBaseUrl(provider),
        model: nextModel,
        providerModels: savedModels,
      };
    });
  }, []);

  return { settings, updateSetting, setProvider, hydrated };
}
