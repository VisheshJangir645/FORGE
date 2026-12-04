import type { ForgeSettings, ProviderType } from "../types/forge";
import type { McpToolDefinition } from "./mcpClient";
import { consumeTextStream, parseStreamLine } from "../../../../shared/streamParser.mjs";

export interface ToolCallRequest {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface LlmMessage {
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  toolCalls?: ToolCallRequest[];
  toolCallId?: string;
  toolName?: string;
}

export interface StreamCallbacks {
  onFirstToken?: () => void;
  onChunk: (chunk: string) => void;
  onToolCalls?: (calls: ToolCallRequest[]) => void;
  onComplete: () => void;
  onError: (error: Error) => void;
  onAbort?: () => void;
}

export function getDefaultBaseUrl(provider: ProviderType): string {
  switch (provider) {
    case "ollama":
      return "http://localhost:11434";
    case "openai-compatible":
      return "http://localhost:1234/v1";
    case "gemini":
      return "https://generativelanguage.googleapis.com/v1beta";
  }
}

export const parseStreamPayload = parseStreamLine;

export async function fetchAvailableModels(
  settings: Pick<ForgeSettings, "provider" | "baseUrl" | "apiKey">,
  signal?: AbortSignal,
): Promise<string[]> {
  const cleanUrl = settings.baseUrl.replace(/\/$/, "");
  if (!cleanUrl) return [];

  if (settings.provider === "ollama") {
    const res = await fetch(`${cleanUrl}/api/tags`, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { models?: Array<{ name?: unknown }> };
    return Array.isArray(data.models) ? data.models.map((m) => String(m.name)) : [];
  }

  if (settings.provider === "openai-compatible") {
    const headers: Record<string, string> = {};
    if (settings.apiKey.trim()) headers["Authorization"] = `Bearer ${settings.apiKey.trim()}`;
    const res = await fetch(`${cleanUrl}/models`, { headers, signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { data?: Array<{ id?: unknown }> };
    return Array.isArray(data.data) ? data.data.map((m) => String(m.id)) : [];
  }

  if (settings.provider === "gemini") {
    if (!settings.apiKey.trim()) return ["gemini-2.5-pro", "gemini-2.5-flash"];
    const res = await fetch(
      `${cleanUrl}/models?key=${encodeURIComponent(settings.apiKey.trim())}`,
      { signal },
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { models?: Array<{ name?: unknown }> };
    return Array.isArray(data.models)
      ? data.models
          .map((m) => String(m.name || "").replace(/^models\//, ""))
          .filter((name) => name.includes("gemini"))
      : ["gemini-2.5-pro", "gemini-2.5-flash"];
  }

  return [];
}

export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (!/^https?:\/\//i.test(trimmed)) return `http://${trimmed}`;
  return trimmed;
}

export function isDefaultLocalOllamaUrl(url: string): boolean {
  if (!url) return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:11434)?$/i.test(url);
}

export function buildDirectOllamaCandidates(baseUrl: string): string[] {
  const cleanUrl = normalizeBaseUrl(baseUrl);
  const seen = new Set<string>();
  const candidates: string[] = [];
  const add = (value: string) => {
    const normalized = normalizeBaseUrl(value);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      candidates.push(normalized);
    }
  };

  if (cleanUrl) {
    add(cleanUrl);
    if (cleanUrl.includes("://localhost")) {
      add(cleanUrl.replace("://localhost", "://127.0.0.1"));
    } else if (cleanUrl.includes("://127.0.0.1")) {
      add(cleanUrl.replace("://127.0.0.1", "://localhost"));
    }
  }

  if (isDefaultLocalOllamaUrl(cleanUrl)) {
    for (const port of [11434, 11435, 11436]) {
      add(`http://127.0.0.1:${port}`);
      add(`http://localhost:${port}`);
    }
    add("http://[::1]:11434");
  }

  return candidates;
}

export function buildBridgeCandidates(mcpProxyUrl: string): string[] {
  const seen = new Set<string>();
  const candidates: string[] = [];
  const runtimeBridgeUrl =
    typeof globalThis !== "undefined" &&
    typeof (globalThis as { __FORGE_BRIDGE_URL__?: unknown }).__FORGE_BRIDGE_URL__ === "string"
      ? ((globalThis as { __FORGE_BRIDGE_URL__?: string }).__FORGE_BRIDGE_URL__ ?? "")
      : "";
  for (const raw of [
    mcpProxyUrl,
    runtimeBridgeUrl,
    "http://127.0.0.1:4571",
    "http://localhost:4571",
  ]) {
    const normalized = normalizeBaseUrl(raw);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      candidates.push(normalized);
    }
  }
  return candidates;
}

export async function probeBridgeUrl(
  mcpProxyUrl: string,
  signal?: AbortSignal,
): Promise<string | null> {
  for (const candidate of buildBridgeCandidates(mcpProxyUrl)) {
    try {
      const res = await fetch(`${candidate}/health`, { signal });
      if (res.ok) return candidate;
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") throw err;
    }
  }
  return null;
}

export async function probeOllamaWithFallbacks(
  baseUrl: string,
  mcpProxyUrl: string,
  signal?: AbortSignal,
): Promise<{
  models: string[];
  resolvedBaseUrl: string;
  viaBridge: boolean;
  detectedOllamaUrl?: string;
}> {
  const cleanUrl = normalizeBaseUrl(baseUrl);
  const directCandidates = buildDirectOllamaCandidates(cleanUrl);
  const customTarget = cleanUrl && !isDefaultLocalOllamaUrl(cleanUrl) ? cleanUrl : "";

  let lastError: Error | null = null;
  for (const candidate of directCandidates) {
    try {
      const models = await fetchAvailableModels(
        { provider: "ollama", baseUrl: candidate, apiKey: "" },
        signal,
      );
      return {
        models,
        resolvedBaseUrl: candidate,
        viaBridge: false,
        detectedOllamaUrl: candidate,
      };
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") throw err;
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  const directSet = new Set(directCandidates);
  for (const bridgeCandidate of buildBridgeCandidates(mcpProxyUrl)) {
    if (directSet.has(bridgeCandidate)) continue;
    try {
      const headers: Record<string, string> = {};
      if (customTarget) headers["X-Ollama-Url"] = customTarget;

      const discoverRes = await fetch(`${bridgeCandidate}/api/ollama/discover`, {
        headers,
        signal,
      });
      if (discoverRes.ok) {
        const data = (await discoverRes.json()) as {
          ollamaUrl?: unknown;
          url?: unknown;
          models?: Array<{ name?: unknown }>;
        };
        const models = Array.isArray(data.models) ? data.models.map((m) => String(m.name)) : [];
        const rawUrl = typeof data.ollamaUrl === "string" ? data.ollamaUrl : data.url;
        const detectedOllamaUrl = typeof rawUrl === "string" ? rawUrl : customTarget || undefined;
        return {
          models,
          resolvedBaseUrl: bridgeCandidate,
          viaBridge: true,
          detectedOllamaUrl,
        };
      }
      if (discoverRes.status !== 404) {
        throw new Error(`HTTP ${discoverRes.status}`);
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") throw err;
    }

    try {
      const tagsHeaders: Record<string, string> = {};
      if (customTarget) tagsHeaders["X-Ollama-Url"] = customTarget;
      const tagsRes = await fetch(`${bridgeCandidate}/api/tags`, {
        headers: tagsHeaders,
        signal,
      });
      if (!tagsRes.ok) throw new Error(`HTTP ${tagsRes.status}`);
      const data = (await tagsRes.json()) as { models?: Array<{ name?: unknown }> };
      const models = Array.isArray(data.models) ? data.models.map((m) => String(m.name)) : [];
      return {
        models,
        resolvedBaseUrl: bridgeCandidate,
        viaBridge: true,
        detectedOllamaUrl: customTarget || undefined,
      };
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") throw err;
    }
  }

  throw (
    lastError ??
    new Error(
      `Ollama not detected at ${cleanUrl || "http://localhost:11434"}. Start Ollama or run the local bridge.`,
    )
  );
}

function toOpenAiTools(tools: McpToolDefinition[]) {
  return tools.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: t.inputSchema ?? { type: "object", properties: {} },
    },
  }));
}

function toOpenAiMessages(messages: LlmMessage[]) {
  return messages.map((m) => {
    if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
      return {
        role: "assistant",
        content: m.content || null,
        tool_calls: m.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
        })),
      };
    }
    if (m.role === "tool") {
      return {
        role: "tool",
        tool_call_id: m.toolCallId || "",
        name: m.toolName,
        content: m.content,
      };
    }
    return { role: m.role, content: m.content };
  });
}

export function sanitizeGeminiSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) {
    return schema.map(sanitizeGeminiSchema);
  }
  if (!schema || typeof schema !== "object") {
    return schema;
  }
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(schema as Record<string, unknown>)) {
    if (key === "additionalProperties" || key === "$schema") continue;
    out[key] = sanitizeGeminiSchema(val);
  }
  return out;
}

export function toOllamaMessages(messages: LlmMessage[]) {
  return messages.map((m) => {
    if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
      return {
        role: "assistant",
        content: m.content || "",
        tool_calls: m.toolCalls.map((tc) => ({
          function: { name: tc.name, arguments: tc.arguments },
        })),
      };
    }
    if (m.role === "tool") {
      return {
        role: "tool",
        content: m.content,
        ...(m.toolName ? { tool_name: m.toolName } : {}),
      };
    }
    return { role: m.role, content: m.content };
  });
}

export function toGeminiContents(messages: LlmMessage[]) {
  const contents: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }> = [];
  for (const m of messages) {
    if (m.role === "system") continue;
    if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
      const parts: Array<Record<string, unknown>> = [];
      if (m.content && m.content.trim()) {
        parts.push({ text: m.content });
      }
      for (const tc of m.toolCalls) {
        parts.push({ functionCall: { name: tc.name, args: tc.arguments } });
      }
      contents.push({ role: "model", parts });
      continue;
    }
    if (m.role === "tool") {
      const fnPart = {
        functionResponse: {
          name: m.toolName || "tool",
          response: { result: m.content },
        },
      };
      const prev = contents[contents.length - 1];
      if (prev && prev.role === "user" && prev.parts.every((p) => "functionResponse" in p)) {
        prev.parts.push(fnPart);
      } else {
        contents.push({ role: "user", parts: [fnPart] });
      }
      continue;
    }
    contents.push({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    });
  }
  return contents;
}

export async function streamCompletion(
  messages: LlmMessage[],
  settings: ForgeSettings,
  callbacks: StreamCallbacks,
  signal?: AbortSignal,
  tools?: McpToolDefinition[],
): Promise<void> {
  const cleanUrl = settings.baseUrl.replace(/\/$/, "");

  try {
    let url = "";
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    let bodyPayload: unknown;
    const hasTools = Array.isArray(tools) && tools.length > 0;

    if (settings.provider === "ollama") {
      url = `${cleanUrl}/api/chat`;
      if (settings.ollamaTargetUrl) {
        headers["X-Ollama-Url"] = settings.ollamaTargetUrl;
      }
      bodyPayload = {
        model: settings.model,
        messages: toOllamaMessages(messages),
        stream: true,
        options: { temperature: settings.temperature },
        ...(hasTools ? { tools: toOpenAiTools(tools) } : {}),
      };
    } else if (settings.provider === "openai-compatible") {
      url = `${cleanUrl}/chat/completions`;
      if (settings.apiKey.trim()) {
        headers["Authorization"] = `Bearer ${settings.apiKey.trim()}`;
      }
      bodyPayload = {
        model: settings.model,
        messages: toOpenAiMessages(messages),
        stream: true,
        temperature: settings.temperature,
        ...(hasTools ? { tools: toOpenAiTools(tools) } : {}),
      };
    } else {
      const keyParam = settings.apiKey.trim()
        ? `&key=${encodeURIComponent(settings.apiKey.trim())}`
        : "";
      url = `${cleanUrl}/models/${encodeURIComponent(settings.model)}:streamGenerateContent?alt=sse${keyParam}`;
      const systemMsg = messages.find((m) => m.role === "system");
      const contents = toGeminiContents(messages);
      bodyPayload = {
        ...(systemMsg ? { systemInstruction: { parts: [{ text: systemMsg.content }] } } : {}),
        contents,
        generationConfig: { temperature: settings.temperature },
        ...(hasTools
          ? {
              tools: [
                {
                  functionDeclarations: tools.map((t) => ({
                    name: t.name,
                    description: t.description,
                    parameters: sanitizeGeminiSchema(
                      t.inputSchema ?? { type: "object", properties: {} },
                    ),
                  })),
                },
              ],
            }
          : {}),
      };
    }

    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(bodyPayload),
      signal,
    });

    if (!response.ok) {
      let msg = `HTTP ${response.status} - ${response.statusText}`;
      try {
        const errJson = (await response.json()) as { error?: string | { message?: string } };
        if (typeof errJson?.error === "object" && errJson.error?.message)
          msg = errJson.error.message;
        else if (typeof errJson?.error === "string") msg = errJson.error;
      } catch {
        // Fallback to HTTP status
      }
      throw new Error(msg);
    }

    if (!response.body) {
      throw new Error("Response body is empty.");
    }

    const collectedCalls: ToolCallRequest[] = [];
    const openAiAccumulators = new Map<number, { id: string; name: string; argsRaw: string }>();

    await consumeTextStream(response.body, callbacks.onChunk, callbacks.onFirstToken, (parsed) => {
      if (parsed.toolCalls) {
        collectedCalls.push(...parsed.toolCalls);
      }
      if (parsed.toolCallDeltas) {
        for (const d of parsed.toolCallDeltas) {
          const idx = d.index ?? 0;
          const entry = openAiAccumulators.get(idx) ?? {
            id: d.id || `call_${idx}`,
            name: "",
            argsRaw: "",
          };
          if (d.id) entry.id = d.id;
          if (d.function?.name) entry.name += d.function.name;
          if (d.function?.arguments) entry.argsRaw += d.function.arguments;
          openAiAccumulators.set(idx, entry);
        }
      }
    });

    if (openAiAccumulators.size > 0) {
      for (const entry of Array.from(openAiAccumulators.values())) {
        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs = entry.argsRaw ? (JSON.parse(entry.argsRaw) as Record<string, unknown>) : {};
        } catch {
          parsedArgs = {};
        }
        if (entry.name) {
          collectedCalls.push({ id: entry.id, name: entry.name, arguments: parsedArgs });
        }
      }
    }

    if (collectedCalls.length > 0) {
      callbacks.onToolCalls?.(collectedCalls);
    }

    callbacks.onComplete();
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "AbortError") {
      callbacks.onAbort?.();
    } else if (err instanceof Error && err.name === "TypeError") {
      const hint =
        settings.provider === "ollama"
          ? "Ensure Ollama (or the local bridge) is running and CORS (e.g. OLLAMA_ORIGINS) allows this origin."
          : "Ensure the server is reachable and CORS allows this origin.";
      callbacks.onError(new Error(`Cannot reach ${settings.provider} at ${cleanUrl}. ${hint}`));
    } else {
      callbacks.onError(err instanceof Error ? err : new Error(String(err)));
    }
  }
}
