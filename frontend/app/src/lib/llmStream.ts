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

export async function probeOllamaWithFallbacks(
  baseUrl: string,
  mcpProxyUrl: string,
  signal?: AbortSignal,
): Promise<{ models: string[]; resolvedBaseUrl: string; viaBridge: boolean }> {
  const cleanUrl = baseUrl.replace(/\/$/, "");
  const candidates: string[] = [];
  if (cleanUrl) candidates.push(cleanUrl);
  if (cleanUrl.includes("://localhost")) {
    candidates.push(cleanUrl.replace("://localhost", "://127.0.0.1"));
  }

  let lastError: Error | null = null;
  for (const candidate of candidates) {
    try {
      const models = await fetchAvailableModels(
        { provider: "ollama", baseUrl: candidate, apiKey: "" },
        signal,
      );
      return { models, resolvedBaseUrl: candidate, viaBridge: false };
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") throw err;
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  const bridgeCandidate = (mcpProxyUrl.trim() || "http://127.0.0.1:4571").replace(/\/$/, "");
  if (!candidates.includes(bridgeCandidate)) {
    try {
      const models = await fetchAvailableModels(
        { provider: "ollama", baseUrl: bridgeCandidate, apiKey: "" },
        signal,
      );
      return { models, resolvedBaseUrl: bridgeCandidate, viaBridge: true };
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
      bodyPayload = {
        model: settings.model,
        messages: messages.map((m) =>
          m.role === "tool"
            ? { role: "tool", content: m.content }
            : { role: m.role, content: m.content },
        ),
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
      const contents = messages
        .filter((m) => m.role !== "system")
        .map((m) => {
          if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
            return {
              role: "model",
              parts: m.toolCalls.map((tc) => ({
                functionCall: { name: tc.name, args: tc.arguments },
              })),
            };
          }
          if (m.role === "tool") {
            return {
              role: "user",
              parts: [
                {
                  functionResponse: {
                    name: m.toolName || "tool",
                    response: { result: m.content },
                  },
                },
              ],
            };
          }
          return {
            role: m.role === "assistant" ? "model" : "user",
            parts: [{ text: m.content }],
          };
        });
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
                    parameters: t.inputSchema ?? { type: "object", properties: {} },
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
