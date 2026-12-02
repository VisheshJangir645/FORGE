/**
 * Parses a single NDJSON or SSE `data:` line from Bridge, Ollama, OpenAI-compatible, or Gemini streams.
 * @param {string} line
 */
export function parseStreamLine(line) {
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

    // Ollama /api/chat (text and/or native tool_calls)
    if (data.message) {
      const out = {};
      if (typeof data.message.content === "string" && data.message.content !== "") {
        out.chunk = data.message.content;
      }
      if (Array.isArray(data.message.tool_calls) && data.message.tool_calls.length > 0) {
        out.toolCalls = data.message.tool_calls.map((tc, idx) => ({
          id: tc.id || `ollama_tc_${idx}`,
          name: tc.function?.name || "",
          arguments:
            typeof tc.function?.arguments === "string"
              ? safeJsonParse(tc.function.arguments)
              : tc.function?.arguments || {},
        }));
      }
      if (out.chunk !== undefined || out.toolCalls !== undefined) return out;
      if (typeof data.message.content === "string") return { chunk: data.message.content };
    }

    if (typeof data.chunk === "string") {
      return { chunk: data.chunk };
    }
    if (typeof data.response === "string") {
      return { chunk: data.response };
    }

    // OpenAI-compatible SSE (content and/or delta.tool_calls)
    const delta = Array.isArray(data.choices) ? data.choices[0]?.delta : null;
    if (delta) {
      const out = {};
      if (typeof delta.content === "string" && delta.content) {
        out.chunk = delta.content;
      }
      if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) {
        out.toolCallDeltas = delta.tool_calls;
      }
      if (out.chunk !== undefined || out.toolCallDeltas !== undefined) return out;
    }

    // Gemini SSE (text parts and/or functionCall parts)
    const parts = data.candidates?.[0]?.content?.parts;
    if (Array.isArray(parts)) {
      const out = {};
      const text = parts
        .filter((p) => typeof p?.text === "string")
        .map((p) => p.text)
        .join("");
      if (text) out.chunk = text;
      const fnCalls = parts
        .filter((p) => p?.functionCall && typeof p.functionCall.name === "string")
        .map((p, idx) => ({
          id: `gemini_fc_${idx}`,
          name: p.functionCall.name,
          arguments: p.functionCall.args || {},
        }));
      if (fnCalls.length > 0) out.toolCalls = fnCalls;
      if (out.chunk !== undefined || out.toolCalls !== undefined) return out;
    }
  } catch {
    return null;
  }
  return null;
}

function safeJsonParse(str) {
  try {
    const parsed = JSON.parse(str);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Consumes a Fetch `Response.body` (Web ReadableStream or Node AsyncIterable)
 * and emits parsed text chunks (and optional tool call events) via callbacks.
 */
export async function consumeTextStream(body, onChunk, onFirstToken, onToolPayload) {
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let firstTokenSeen = false;

  const emitParsed = (parsed) => {
    if (!parsed) return;
    if (parsed.error) throw new Error(parsed.error);
    if (parsed.chunk) onChunk(parsed.chunk);
    if (parsed.toolCalls || parsed.toolCallDeltas) {
      onToolPayload?.(parsed);
    }
  };

  const processText = (text) => {
    if (!firstTokenSeen) {
      firstTokenSeen = true;
      onFirstToken?.();
    }
    buffer += text;
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    for (const line of lines) {
      emitParsed(parseStreamLine(line));
    }
  };

  if (typeof body.getReader === "function") {
    const reader = body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        processText(decoder.decode(value, { stream: true }));
      }
    } finally {
      reader.releaseLock();
    }
  } else {
    for await (const rawChunk of body) {
      processText(decoder.decode(rawChunk, { stream: true }));
    }
  }

  buffer += decoder.decode();
  if (buffer.trim()) {
    emitParsed(parseStreamLine(buffer));
  }
}
