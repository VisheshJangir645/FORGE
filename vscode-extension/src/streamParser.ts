export interface ParsedStreamChunk {
  chunk?: string;
  error?: string;
}

/**
 * Parses a single NDJSON or SSE `data:` line from Bridge, Ollama, or OpenAI-compatible streams.
 */
export function parseStreamLine(line: string): ParsedStreamChunk | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  const payload = trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed;
  if (!payload || payload === '[DONE]') return null;

  try {
    const data = JSON.parse(payload);
    if (typeof data.error === 'string' && data.error) {
      return { error: data.error };
    }
    if (data.error && typeof data.error.message === 'string') {
      return { error: data.error.message };
    }
    if (typeof data.chunk === 'string') {
      return { chunk: data.chunk };
    }
    if (data.message && typeof data.message.content === 'string') {
      return { chunk: data.message.content };
    }
    if (typeof data.response === 'string') {
      return { chunk: data.response };
    }
    if (Array.isArray(data.choices) && data.choices[0]?.delta?.content) {
      return { chunk: data.choices[0].delta.content };
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Consumes a Fetch `Response.body` (Web ReadableStream or Node AsyncIterable)
 * and emits parsed text chunks via `onChunk`.
 */
export async function consumeTextStream(
  body: any,
  onChunk: (chunk: string) => void
): Promise<void> {
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const processText = (text: string) => {
    buffer += text;
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      const parsed = parseStreamLine(line);
      if (!parsed) continue;
      if (parsed.error) throw new Error(parsed.error);
      if (parsed.chunk) onChunk(parsed.chunk);
    }
  };

  if (typeof body.getReader === 'function') {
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
    const parsed = parseStreamLine(buffer);
    if (parsed?.error) throw new Error(parsed.error);
    if (parsed?.chunk) onChunk(parsed.chunk);
  }
}

/**
 * Strips a single outer Markdown code fence if the model wrapped its output in ```...```.
 */
export function stripOuterCodeFence(text: string): string {
  const trimmed = text.trim();
  const match = /^```[^\n]*\r?\n([\s\S]*?)\r?\n```$/.exec(trimmed);
  return match ? match[1] : text;
}

/**
 * Builds cursor-aware context bounded by `charBudget` so large files don't overflow.
 */
export function buildBoundedContext(
  fullText: string,
  selectionStartOffset: number,
  selectionEndOffset: number,
  isSelectionEmpty: boolean,
  charBudget: number
): string {
  const budget = Math.max(500, charBudget);
  if (!isSelectionEmpty) {
    const selected = fullText.slice(selectionStartOffset, selectionEndOffset);
    if (selected.length >= budget) {
      return selected.slice(0, budget);
    }
    const remaining = budget - selected.length;
    const half = Math.floor(remaining / 2);
    const prefix = fullText.slice(Math.max(0, selectionStartOffset - half), selectionStartOffset);
    const suffix = fullText.slice(selectionEndOffset, Math.min(fullText.length, selectionEndOffset + half));
    return `${prefix}<SELECTION>\n${selected}\n</SELECTION>${suffix}`;
  }

  const half = Math.floor(budget / 2);
  const prefix = fullText.slice(Math.max(0, selectionStartOffset - half), selectionStartOffset);
  const suffix = fullText.slice(selectionStartOffset, Math.min(fullText.length, selectionStartOffset + half));
  return `${prefix}<CURSOR/>${suffix}`;
}
