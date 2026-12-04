import { describe, expect, test } from 'bun:test';
import http from 'node:http';
import {
  buildDirectOllamaCandidates,
  fetchAvailableModels,
  getDefaultBaseUrl,
  normalizeBaseUrl,
  parseStreamPayload,
  probeOllamaWithFallbacks,
  sanitizeGeminiSchema,
  streamCompletion,
  toGeminiContents,
  toOllamaMessages,
} from '../../frontend/app/src/lib/llmStream';
import type { ForgeSettings } from '../../frontend/app/src/types/forge';

function makeSettings(overrides: Partial<ForgeSettings> = {}): ForgeSettings {
  return {
    provider: 'ollama',
    baseUrl: 'http://127.0.0.1:11434',
    apiKey: '',
    rememberApiKey: false,
    model: 'llama3.1',
    temperature: 0.2,
    systemPrompt: '',
    contextCharBudget: 16000,
    userInitials: 'ME',
    mcpProxyUrl: '',
    ...overrides,
  };
}

async function withServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
  fn: (baseUrl: string) => Promise<void>
) {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('getDefaultBaseUrl', () => {
  test('returns expected defaults for each provider', () => {
    expect(getDefaultBaseUrl('ollama')).toBe('http://localhost:11434');
    expect(getDefaultBaseUrl('openai-compatible')).toBe('http://localhost:1234/v1');
    expect(getDefaultBaseUrl('gemini')).toBe('https://generativelanguage.googleapis.com/v1beta');
  });
});

describe('parseStreamPayload', () => {
  test('parses Ollama, Bridge, OpenAI SSE, Gemini SSE, and errors', () => {
    expect(parseStreamPayload('{"message":{"content":"hello"}}')).toEqual({ chunk: 'hello' });
    expect(parseStreamPayload('{"chunk":"abc"}')).toEqual({ chunk: 'abc' });
    expect(parseStreamPayload('{"response":"resp"}')).toEqual({ chunk: 'resp' });
    expect(parseStreamPayload('data: {"choices":[{"delta":{"content":"hi"}}]}')).toEqual({ chunk: 'hi' });
    expect(
      parseStreamPayload('data: {"candidates":[{"content":{"parts":[{"text":"gem"}]}}]}')
    ).toEqual({ chunk: 'gem' });
    expect(parseStreamPayload('data: [DONE]')).toBeNull();
    expect(parseStreamPayload('')).toBeNull();
    expect(parseStreamPayload('invalid-json')).toBeNull();
    expect(parseStreamPayload('{"error":"bad request"}')).toEqual({ error: 'bad request' });
    expect(parseStreamPayload('{"error":{"message":"rate limit"}}')).toEqual({ error: 'rate limit' });
  });
});

describe('fetchAvailableModels', () => {
  test('fetches models for ollama, openai-compatible, and gemini', async () => {
    await withServer(
      (req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (req.url === '/api/tags') {
          res.end(JSON.stringify({ models: [{ name: 'qwen3-coder:30b' }, { name: 'llama3.1' }] }));
        } else if (req.url === '/models' && req.headers.authorization === 'Bearer secret-key') {
          res.end(JSON.stringify({ data: [{ id: 'gpt-4o-mini' }] }));
        } else if (req.url?.startsWith('/models?key=gem-key')) {
          res.end(
            JSON.stringify({
              models: [{ name: 'models/gemini-2.5-pro' }, { name: 'models/embedding-001' }],
            })
          );
        } else {
          res.writeHead(401);
          res.end();
        }
      },
      async (baseUrl) => {
        expect(await fetchAvailableModels({ provider: 'ollama', baseUrl, apiKey: '' })).toEqual([
          'qwen3-coder:30b',
          'llama3.1',
        ]);
        expect(
          await fetchAvailableModels({ provider: 'openai-compatible', baseUrl, apiKey: 'secret-key' })
        ).toEqual(['gpt-4o-mini']);
        expect(await fetchAvailableModels({ provider: 'gemini', baseUrl, apiKey: 'gem-key' })).toEqual([
          'gemini-2.5-pro',
        ]);
      }
    );
  });
});

describe('streamCompletion', () => {
  test('streams split NDJSON chunks and flushes trailing buffer for Ollama', async () => {
    await withServer(
      (_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
        res.write('{"message":{"content":"Hel');
        setTimeout(() => {
          res.write('lo"}}\n{"message":{"content":" 🚀"}}');
          res.end();
        }, 15);
      },
      async (baseUrl) => {
        let out = '';
        let firstToken = false;
        let completed = false;
        await streamCompletion(
          [{ role: 'user', content: 'hi' }],
          makeSettings({ provider: 'ollama', baseUrl }),
          {
            onFirstToken: () => { firstToken = true; },
            onChunk: (c) => { out += c; },
            onComplete: () => { completed = true; },
            onError: (e) => { throw e; },
          }
        );
        expect(firstToken).toBe(true);
        expect(completed).toBe(true);
        expect(out).toBe('Hello 🚀');
      }
    );
  });

  test('streams OpenAI SSE and Gemini SSE payloads with correct request bodies', async () => {
    let seenOpenAiAuth = '';
    let seenGeminiSystem = '';

    await withServer(
      async (req, res) => {
        let body = '';
        for await (const c of req) body += c;
        const parsed = JSON.parse(body);

        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        if (req.url === '/chat/completions') {
          seenOpenAiAuth = String(req.headers.authorization || '');
          res.write('data: {"choices":[{"delta":{"content":"open"}}]}\n');
          res.write('data: {"choices":[{"delta":{"content":"ai"}}]}\n');
          res.write('data: [DONE]\n');
          res.end();
        } else {
          seenGeminiSystem = parsed.systemInstruction?.parts?.[0]?.text || '';
          res.write('data: {"candidates":[{"content":{"parts":[{"text":"gem"}]}}]}\n');
          res.end();
        }
      },
      async (baseUrl) => {
        let openAiOut = '';
        await streamCompletion(
          [{ role: 'user', content: 'hi' }],
          makeSettings({ provider: 'openai-compatible', baseUrl, apiKey: 'k123' }),
          {
            onChunk: (c) => { openAiOut += c; },
            onComplete: () => {},
            onError: (e) => { throw e; },
          }
        );
        expect(seenOpenAiAuth).toBe('Bearer k123');
        expect(openAiOut).toBe('openai');

        let gemOut = '';
        await streamCompletion(
          [
            { role: 'system', content: 'be concise' },
            { role: 'user', content: 'hi' },
          ],
          makeSettings({ provider: 'gemini', baseUrl, apiKey: 'g123', model: 'gemini-2.5-flash' }),
          {
            onChunk: (c) => { gemOut += c; },
            onComplete: () => {},
            onError: (e) => { throw e; },
          }
        );
        expect(seenGeminiSystem).toBe('be concise');
        expect(gemOut).toBe('gem');
      }
    );
  });

  test('handles mid-stream errors, HTTP errors, and abort', async () => {
    await withServer(
      (req, res) => {
        if (req.url === '/api/chat') {
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
          res.write('{"message":{"content":"partial"}}\n');
          res.write('{"error":"model crashed"}\n');
          res.end();
        } else {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'model not found' }));
        }
      },
      async (baseUrl) => {
        let caught: Error | null = null;
        let partial = '';
        await streamCompletion(
          [{ role: 'user', content: 'hi' }],
          makeSettings({ provider: 'ollama', baseUrl }),
          {
            onChunk: (c) => { partial += c; },
            onComplete: () => {},
            onError: (e) => { caught = e; },
          }
        );
        expect(partial).toBe('partial');
        expect(caught?.message).toContain('model crashed');

        const controller = new AbortController();
        controller.abort();
        let aborted = false;
        await streamCompletion(
          [{ role: 'user', content: 'hi' }],
          makeSettings({ provider: 'ollama', baseUrl }),
          {
            onChunk: () => {},
            onComplete: () => {},
            onError: () => {},
            onAbort: () => { aborted = true; },
          },
          controller.signal
        );
        expect(aborted).toBe(true);
      }
    );
  });

  test('provider-specific network error messages omit OLLAMA_ORIGINS for non-Ollama', async () => {
    let oaiErr: Error | null = null;
    await streamCompletion(
      [{ role: 'user', content: 'hi' }],
      makeSettings({ provider: 'openai-compatible', baseUrl: 'http://127.0.0.1:1' }),
      {
        onChunk: () => {},
        onComplete: () => {},
        onError: (e) => { oaiErr = e; },
      }
    );
    expect(oaiErr?.message).toContain('openai-compatible');
    expect(oaiErr?.message).not.toContain('OLLAMA_ORIGINS');
  });
});


describe('probeOllamaWithFallbacks', () => {
  test('falls back to bridge proxy URL when direct Ollama URL fails', async () => {
    await withServer(
      (req, res) => {
        if (req.url === '/api/tags') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ models: [{ name: 'qwen2.5-coder:7b' }] }));
          return;
        }
        res.writeHead(404);
        res.end();
      },
      async (bridgeUrl) => {
        const result = await probeOllamaWithFallbacks('http://127.0.0.1:1', bridgeUrl);
        expect(result.models).toEqual(['qwen2.5-coder:7b']);
        expect(result.resolvedBaseUrl).toBe(bridgeUrl);
        expect(result.viaBridge).toBe(true);
      }
    );
  });

  test('buildDirectOllamaCandidates includes common local ports only for default local URLs', () => {
    expect(normalizeBaseUrl('192.168.1.25:11434/')).toBe('http://192.168.1.25:11434');
    const localCandidates = buildDirectOllamaCandidates('http://localhost:11434');
    expect(localCandidates).toContain('http://127.0.0.1:11434');
    expect(localCandidates).toContain('http://127.0.0.1:11435');
    expect(localCandidates).toContain('http://127.0.0.1:11436');

    const lanCandidates = buildDirectOllamaCandidates('http://192.168.1.25:11435');
    expect(lanCandidates).toEqual(['http://192.168.1.25:11435']);
  });

  test('passes X-Ollama-Url to bridge /api/ollama/discover for custom URLs', async () => {
    let seenHeader = '';
    await withServer(
      (req, res) => {
        if (req.url === '/api/ollama/discover') {
          seenHeader = String(req.headers['x-ollama-url'] || '');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: true,
              url: seenHeader,
              models: [{ name: 'deepseek-r1:14b' }],
            })
          );
          return;
        }
        res.writeHead(404);
        res.end();
      },
      async (bridgeUrl) => {
        const result = await probeOllamaWithFallbacks('http://127.0.0.1:1', bridgeUrl);
        expect(seenHeader).toBe('http://127.0.0.1:1');
        expect(result.viaBridge).toBe(true);
        expect(result.resolvedBaseUrl).toBe(bridgeUrl);
        expect(result.detectedOllamaUrl).toBe('http://127.0.0.1:1');
        expect(result.models).toEqual(['deepseek-r1:14b']);
      }
    );
  });
});


describe('streamCompletion native tool calls', () => {
  test('accumulates OpenAI delta.tool_calls and emits onToolCalls', async () => {
    await withServer(
      (_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(
          'data: ' +
            JSON.stringify({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      { index: 0, id: 'call_1', function: { name: 'workspace_read_file', arguments: '{"path":' } },
                    ],
                  },
                },
              ],
            }) +
            '\n'
        );
        res.write(
          'data: ' +
            JSON.stringify({
              choices: [
                {
                  delta: {
                    tool_calls: [{ index: 0, function: { arguments: '"README.md"}' } }],
                  },
                },
              ],
            }) +
            '\n'
        );
        res.write('data: [DONE]\n');
        res.end();
      },
      async (baseUrl) => {
        let receivedCalls: any[] = [];
        await streamCompletion(
          [{ role: 'user', content: 'read readme' }],
          makeSettings({ provider: 'openai-compatible', baseUrl }),
          {
            onChunk: () => {},
            onToolCalls: (calls) => {
              receivedCalls = calls;
            },
            onComplete: () => {},
            onError: (e) => {
              throw e;
            },
          },
          undefined,
          [{ name: 'workspace_read_file', description: 'Read file', inputSchema: { type: 'object', properties: {} } }]
        );
        expect(receivedCalls).toEqual([
          { id: 'call_1', name: 'workspace_read_file', arguments: { path: 'README.md' } },
        ]);
      }
    );
  });

  test('toOllamaMessages preserves assistant tool_calls and tool_name', () => {
    const serialized = toOllamaMessages([
      { role: 'user', content: 'hi' },
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'tc1', name: 'read_workspace_file', arguments: { path: 'a.ts' } }],
      },
      { role: 'tool', toolCallId: 'tc1', toolName: 'read_workspace_file', content: 'file body' },
    ]);
    expect(serialized[1]).toEqual({
      role: 'assistant',
      content: '',
      tool_calls: [{ function: { name: 'read_workspace_file', arguments: { path: 'a.ts' } } }],
    });
    expect(serialized[2]).toEqual({
      role: 'tool',
      content: 'file body',
      tool_name: 'read_workspace_file',
    });
  });

  test('toGeminiContents merges consecutive tool turns, preserves text+functionCall, and sanitizes schema', () => {
    const contents = toGeminiContents([
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'check files' },
      {
        role: 'assistant',
        content: 'Checking now',
        toolCalls: [
          { id: '1', name: 'read_workspace_file', arguments: { path: 'a.ts' } },
          { id: '2', name: 'git_status', arguments: {} },
        ],
      },
      { role: 'tool', toolCallId: '1', toolName: 'read_workspace_file', content: 'A' },
      { role: 'tool', toolCallId: '2', toolName: 'git_status', content: 'clean' },
    ]);

    expect(contents).toHaveLength(3);
    expect(contents[1].role).toBe('model');
    expect(contents[1].parts).toHaveLength(3);
    expect(contents[2].role).toBe('user');
    expect(contents[2].parts).toHaveLength(2);

    const cleaned = sanitizeGeminiSchema({
      $schema: 'http://json-schema.org/draft-07/schema#',
      type: 'object',
      additionalProperties: false,
      properties: { path: { type: 'string' } },
    }) as Record<string, unknown>;
    expect(cleaned.$schema).toBeUndefined();
    expect(cleaned.additionalProperties).toBeUndefined();
    expect(cleaned.type).toBe('object');
  });
});
