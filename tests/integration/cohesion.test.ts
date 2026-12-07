import { describe, expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fetchAvailableModels, streamCompletion } from '../../frontend/app/src/lib/llmStream';
import { buildWorkspaceContext } from '../../frontend/app/src/hooks/useForgeWorkspace';
import { RELEASES } from '../../web frontend/app/src/config/releases';
import type { ForgeSettings, WorkspaceFile } from '../../frontend/app/src/types/forge';

const require = createRequire(import.meta.url);
const { consumeTextStream, buildBoundedContext } = require('../../vscode-extension/out/streamParser.js');

const ROOT = resolve(import.meta.dir, '../..');

function makeSettings(baseUrl: string, overrides: Partial<ForgeSettings> = {}): ForgeSettings {
  return {
    provider: 'ollama',
    baseUrl,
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

async function startMockProcess(extraEnv: Record<string, string> = {}) {
  const proc = spawn(process.execPath, [resolve(ROOT, 'tests/mocks/mock-ollama.js')], {
    env: { ...process.env, PORT: '0', ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const url = await new Promise<string>((resolveUrl, rejectUrl) => {
    let out = '';
    const timer = setTimeout(() => rejectUrl(new Error('Mock server startup timeout')), 5000);
    proc.stdout.on('data', (chunk) => {
      out += chunk.toString();
      const match = /http:\/\/127\.0\.0\.1:(\d+)/.exec(out);
      if (match) {
        clearTimeout(timer);
        resolveUrl(match[0]);
      }
    });
    proc.stderr.on('data', (chunk) => {
      out += chunk.toString();
    });
    proc.once('exit', (code) => {
      clearTimeout(timer);
      rejectUrl(new Error(`Mock server exited early (${code}): ${out}`));
    });
  });

  return {
    url,
    stop: () => {
      proc.kill();
    },
  };
}

describe('Cross-component cohesion & stress tests', () => {
  test('24 concurrent requests across FORGE frontend & VS Code extension against mock-ollama.js', async () => {
    const mock = await startMockProcess();
    try {
      const models = await fetchAvailableModels({ provider: 'ollama', baseUrl: mock.url, apiKey: '' });
      expect(models).toEqual(['llama3.1']);

      const tasks: Promise<void>[] = [];
      for (let i = 0; i < 8; i++) {
        // 8 Ollama streams
        tasks.push(
          (async () => {
            let acc = '';
            await streamCompletion(
              [{ role: 'user', content: `req-${i}` }],
              makeSettings(mock.url, { provider: 'ollama' }),
              {
                onChunk: (c) => { acc += c; },
                onComplete: () => {},
                onError: (e) => { throw e; },
              }
            );
            expect(acc).toBe('hello world');
          })()
        );

        // 8 OpenAI-compatible streams
        tasks.push(
          (async () => {
            let acc = '';
            await streamCompletion(
              [{ role: 'user', content: `oai-${i}` }],
              makeSettings(mock.url, { provider: 'openai-compatible' }),
              {
                onChunk: (c) => { acc += c; },
                onComplete: () => {},
                onError: (e) => { throw e; },
              }
            );
            expect(acc).toBe('hello world');
          })()
        );

        // 8 VS Code extension /generate streams
        tasks.push(
          (async () => {
            const res = await fetch(`${mock.url}/generate`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ instruction: `gen-${i}` }),
            });
            expect(res.ok).toBe(true);
            let acc = '';
            await consumeTextStream(res.body, (c: string) => { acc += c; });
            expect(acc).toBe('const ok = true;');
          })()
        );
      }

      await Promise.all(tasks);
    } finally {
      mock.stop();
    }
  });

  test('Concurrent mixed completion + mid-flight AbortController cancellation stress test', async () => {
    const mock = await startMockProcess({ MOCK_DELAY_MS: '25' });
    try {
      const results = await Promise.all(
        Array.from({ length: 10 }, (_, idx) => {
          const controller = new AbortController();
          if (idx % 2 === 0) {
            setTimeout(() => controller.abort(), 10);
          }
          return new Promise<'aborted' | 'completed'>((resolveOutcome, rejectOutcome) => {
            let acc = '';
            void streamCompletion(
              [{ role: 'user', content: `mix-${idx}` }],
              makeSettings(mock.url),
              {
                onChunk: (c) => { acc += c; },
                onComplete: () => {
                  expect(acc).toBe('hello world');
                  resolveOutcome('completed');
                },
                onAbort: () => resolveOutcome('aborted'),
                onError: (e) => rejectOutcome(e),
              },
              controller.signal
            );
          });
        })
      );

      expect(results.filter((r) => r === 'aborted').length).toBe(5);
      expect(results.filter((r) => r === 'completed').length).toBe(5);
    } finally {
      mock.stop();
    }
  });

  test('Split multi-byte UTF-8 chunks across TCP boundary for both FORGE & VS Code parser', async () => {
    const emojiPayload = Buffer.from(JSON.stringify({ message: { content: '🚀🔥你好' }, chunk: '🚀🔥你好' }) + '\n', 'utf-8');
    const splitAt = emojiPayload.indexOf(Buffer.from('🚀')) + 2; // split mid-4-byte emoji

    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      res.write(emojiPayload.subarray(0, splitAt));
      setTimeout(() => {
        res.write(emojiPayload.subarray(splitAt));
        res.end();
      }, 10);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as { port: number };
    const url = `http://127.0.0.1:${port}`;

    try {
      let forgeOut = '';
      await streamCompletion([{ role: 'user', content: 'utf8' }], makeSettings(url), {
        onChunk: (c) => { forgeOut += c; },
        onComplete: () => {},
        onError: (e) => { throw e; },
      });
      expect(forgeOut).toBe('🚀🔥你好');
      expect(forgeOut.includes('\uFFFD')).toBe(false);

      const res = await fetch(url);
      let extOut = '';
      await consumeTextStream(res.body, (c: string) => { extOut += c; });
      expect(extOut).toBe('🚀🔥你好');
      expect(extOut.includes('\uFFFD')).toBe(false);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  test('Large-scale workspace (1.5 MB) & cursor context (500 KB) budget stress test', () => {
    const bigFiles: WorkspaceFile[] = Array.from({ length: 150 }, (_, i) => ({
      path: `src/module_${i}.ts`,
      name: `module_${i}.ts`,
      content: `export const val_${i} = "${'x'.repeat(10_000)}";\n`,
      size: 10_025,
    }));

    const t0 = performance.now();
    const ctx = buildWorkspaceContext(bigFiles, new Set(['src/module_5.ts', 'src/module_99.ts']), 'src/module_140.ts', 16000);
    const dt = performance.now() - t0;

    expect(dt).toBeLessThan(100);
    expect(ctx.startsWith('--- FILE: src/module_140.ts ---')).toBe(true);
    expect(ctx.length).toBeLessThanOrEqual(16100);

    const hugeFile = 'const line = 1;\n'.repeat(32_000); // ~512 KB
    const t1 = performance.now();
    const bounded = buildBoundedContext(hugeFile, 250_000, 250_000, true, 12000);
    const dt1 = performance.now() - t1;
    expect(dt1).toBeLessThan(50);
    expect(bounded).toContain('<CURSOR/>');
    expect(bounded.length).toBeLessThanOrEqual(12100);
  });

  test('Web frontend download releases & built SSR Worker bundle integration', async () => {
    expect(RELEASES.windows.downloadUrl).toMatch(/^https:\/\//);
    expect(RELEASES.windows.downloadUrl).toMatch(/\.exe$/i);
    expect(RELEASES.windows.downloadUrl).toContain(RELEASES.windows.filename);
    expect(RELEASES.windows.downloadUrl).not.toContain('cloudfront.net');
    expect(RELEASES.windows.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(RELEASES.windows.steps.length).toBeGreaterThanOrEqual(3);
    expect(RELEASES.mac.steps.length).toBeGreaterThanOrEqual(3);
    expect(RELEASES.linux.steps.length).toBeGreaterThanOrEqual(3);

    const serverBundle = resolve(ROOT, 'web frontend/app/dist/server/server.js');
    const clientDir = resolve(ROOT, 'web frontend/app/dist/client');
    expect(existsSync(serverBundle)).toBe(true);
    expect(existsSync(clientDir)).toBe(true);

    const workerMod = await import(serverBundle);
    const worker = workerMod.default;
    expect(typeof worker.fetch).toBe('function');

    const homeRes: Response = await worker.fetch(new Request('http://localhost/'), {}, {});
    expect(homeRes.status).toBe(200);
    expect(homeRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(homeRes.headers.get('Content-Security-Policy')).toContain("default-src 'self'");
    const html = await homeRes.text();
    expect(html).toContain('FORGE');
    expect(html).toContain('Download FORGE');

    const robotsRes: Response = await worker.fetch(new Request('http://localhost/robots.txt'), {}, {});
    expect(robotsRes.status).toBe(200);
    expect(await robotsRes.text()).toContain('User-agent: *');

    const sitemapRes: Response = await worker.fetch(new Request('http://localhost/sitemap.xml'), {}, {});
    expect(sitemapRes.status).toBe(200);
    expect(await sitemapRes.text()).toContain('<urlset');
  });

  test('Autonomous builder end-to-end loop: scaffold, test, fix bug, and re-verify via bridge', async () => {
    const { mkdtemp, rm } = await import('node:fs/promises');
    const os = await import('node:os');
    const { createBridgeServer } = await import('../../bridge/server.mjs');
    const { callMcpTool, fetchMcpTools } = await import('../../frontend/app/src/lib/mcpClient');

    const tmpWs = await mkdtemp(resolve(os.tmpdir(), 'forge-e2e-ws-'));
    const tmpState = await mkdtemp(resolve(os.tmpdir(), 'forge-e2e-state-'));
    const bridge = createBridgeServer({
      port: 0,
      workspaceRoot: tmpWs,
      stateDir: tmpState,
      requireAuthToken: true,
      authToken: 'e2e-token',
    });

    try {
      const { port } = await bridge.start();
      const base = `http://127.0.0.1:${port}`;
      const tools = await fetchMcpTools(base, undefined, 'e2e-token');
      expect(tools.some((t) => t.name === 'write_workspace_file')).toBe(true);
      expect(tools.some((t) => t.name === 'run_workspace_command')).toBe(true);

      // Round 1: scaffold package.json, buggy index.js, and index.test.js
      await callMcpTool(
        base,
        'write_workspace_file',
        { path: 'package.json', content: JSON.stringify({ name: 'mini-app', type: 'module' }, null, 2) },
        undefined,
        'e2e-token',
      );
      await callMcpTool(
        base,
        'write_workspace_file',
        { path: 'index.js', content: 'export function add(a, b) {\n  return a - b;\n}\n' },
        undefined,
        'e2e-token',
      );
      await callMcpTool(
        base,
        'write_workspace_file',
        {
          path: 'index.test.js',
          content:
            "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from './index.js';\ntest('add', () => { assert.equal(add(2, 3), 5); });\n",
        },
        undefined,
        'e2e-token',
      );

      // Round 2: run test -> fails
      const failRun = JSON.parse(
        await callMcpTool(
          base,
          'run_workspace_command',
          { command: 'node --test index.test.js' },
          undefined,
          'e2e-token',
        ),
      );
      expect(failRun.exitCode).not.toBe(0);

      // Round 3: edit_workspace_file fixes the bug
      await callMcpTool(
        base,
        'edit_workspace_file',
        { path: 'index.js', target: 'return a - b;', replacement: 'return a + b;' },
        undefined,
        'e2e-token',
      );

      // Round 4: re-run test -> passes
      const passRun = JSON.parse(
        await callMcpTool(
          base,
          'run_workspace_command',
          { command: 'node --test index.test.js' },
          undefined,
          'e2e-token',
        ),
      );
      expect(passRun.exitCode).toBe(0);
    } finally {
      await bridge.stop();
      await rm(tmpWs, { recursive: true, force: true });
      await rm(tmpState, { recursive: true, force: true });
    }
  });
});
