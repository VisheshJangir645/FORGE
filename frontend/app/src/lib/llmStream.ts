import type { ForgeSettings, ProviderType } from "../types/forge";

export interface LlmMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

export interface StreamCallbacks {
  onFirstToken?: () => void;
  onChunk: (chunk: string) => void;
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

export function parseStreamPayload(line: string): { chunk?: string; error?: string } | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  const payload = trimmed.startsWith("data:") ? trimmed.slice(5).trim() : trimmed;
  if (!payload || payload === "[DONE]") return null;

  try {
    const data = JSON.parse(payload);
    if (typeof data.error === "string" && data.error) {
      return { error: data.error };
    }
    if (data.error && typeof data.error.message === "string") {
      return { error: data.error.message };
    }
    // Ollama /api/chat
    if (data.message && typeof data.message.content === "string") {
      return { chunk: data.message.content };
    }
    // Ollama /api/generate or bridge
    if (typeof data.chunk === "string") {
      return { chunk: data.chunk };
    }
    if (typeof data.response === "string") {
      return { chunk: data.response };
    }
    // OpenAI-compatible SSE
    if (Array.isArray(data.choices) && data.choices[0]?.delta?.content) {
      return { chunk: data.choices[0].delta.content };
    }
    // Gemini SSE
    const geminiText = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (typeof geminiText === "string") {
      return { chunk: geminiText };
    }
  } catch {
    return null;
  }
  return null;
}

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

export async function streamCompletion(
  messages: LlmMessage[],
  settings: ForgeSettings,
  callbacks: StreamCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  const cleanUrl = settings.baseUrl.replace(/\/$/, "");

  try {
    let url = "";
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    let bodyPayload: unknown;

    if (settings.provider === "ollama") {
      url = `${cleanUrl}/api/chat`;
      bodyPayload = {
        model: settings.model,
        messages,
        stream: true,
        options: { temperature: settings.temperature },
      };
    } else if (settings.provider === "openai-compatible") {
      url = `${cleanUrl}/chat/completions`;
      if (settings.apiKey.trim()) {
        headers["Authorization"] = `Bearer ${settings.apiKey.trim()}`;
      }
      bodyPayload = {
        model: settings.model,
        messages,
        stream: true,
        temperature: settings.temperature,
      };
    } else {
      const keyParam = settings.apiKey.trim()
        ? `&key=${encodeURIComponent(settings.apiKey.trim())}`
        : "";
      url = `${cleanUrl}/models/${encodeURIComponent(settings.model)}:streamGenerateContent?alt=sse${keyParam}`;
      const systemMsg = messages.find((m) => m.role === "system");
      const contents = messages
        .filter((m) => m.role !== "system")
        .map((m) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: m.content }],
        }));
      bodyPayload = {
        ...(systemMsg ? { systemInstruction: { parts: [{ text: systemMsg.content }] } } : {}),
        contents,
        generationConfig: { temperature: settings.temperature },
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

    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let firstTokenSeen = false;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        if (!firstTokenSeen) {
          firstTokenSeen = true;
          callbacks.onFirstToken?.();
        }

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          const parsed = parseStreamPayload(line);
          if (!parsed) continue;
          if (parsed.error) throw new Error(parsed.error);
          if (parsed.chunk) callbacks.onChunk(parsed.chunk);
        }
      }

      buffer += decoder.decode();
      if (buffer.trim()) {
        const finalParsed = parseStreamPayload(buffer);
        if (finalParsed?.error) throw new Error(finalParsed.error);
        if (finalParsed?.chunk) callbacks.onChunk(finalParsed.chunk);
      }

      callbacks.onComplete();
    } finally {
      reader.releaseLock();
    }
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "AbortError") {
      callbacks.onAbort?.();
    } else if (err instanceof Error && err.name === "TypeError") {
      callbacks.onError(
        new Error(
          `Cannot reach ${settings.provider} at ${cleanUrl}. Ensure the server is running and CORS (e.g. OLLAMA_ORIGINS) allows this origin.`,
        ),
      );
    } else {
      callbacks.onError(err instanceof Error ? err : new Error(String(err)));
    }
  }
}
