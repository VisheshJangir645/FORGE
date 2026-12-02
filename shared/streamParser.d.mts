export interface ParsedToolCallItem {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface OpenAiToolCallDelta {
  index?: number;
  id?: string;
  function?: {
    name?: string;
    arguments?: string;
  };
}

export interface ParsedStreamChunk {
  chunk?: string;
  error?: string;
  toolCalls?: ParsedToolCallItem[];
  toolCallDeltas?: OpenAiToolCallDelta[];
}

export function parseStreamLine(line: string): ParsedStreamChunk | null;

export function consumeTextStream(
  body: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>,
  onChunk: (chunk: string) => void,
  onFirstToken?: () => void,
  onToolPayload?: (parsed: ParsedStreamChunk) => void,
): Promise<void>;
