import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createBridgeServer } from "../../bridge/server.mjs";

test("bridge server exposes /health, /mcp/tools, /mcp/call, and streams /generate", async () => {
  // Mock upstream Ollama server
  const mockOllama = http.createServer((req, res) => {
    if (req.url === "/api/tags" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ models: [{ name: "qwen3-coder:30b" }] }));
      return;
    }
    if (req.url === "/api/chat" && req.method === "POST") {
      res.writeHead(200, { "Content-Type": "application/x-ndjson" });
      res.write('{"message":{"content":"const a = 1;"}}\n');
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => mockOllama.listen(0, "127.0.0.1", resolve));
  const ollamaPort = mockOllama.address().port;
  const tmpStateDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ca-bridge-"));

  const bridge = createBridgeServer({
    port: 0,
    provider: "ollama",
    ollamaBaseUrl: `http://127.0.0.1:${ollamaPort}`,
    workspaceRoot: process.cwd(),
    stateDir: tmpStateDir,
  });

  try {
    const { port, discoveryFile } = await bridge.start();
    const discovery = JSON.parse(await fs.promises.readFile(discoveryFile, "utf-8"));
    assert.equal(discovery.port, port);

    const healthRes = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.status, "ok");

    const tagsRes = await fetch(`http://127.0.0.1:${port}/api/tags`);
    assert.equal(tagsRes.status, 200);
    const tagsData = await tagsRes.json();
    assert.equal(tagsData.models[0].name, "qwen3-coder:30b");

    const chatRes = await fetch(`http://127.0.0.1:${port}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "qwen3-coder:30b", messages: [] }),
    });
    assert.equal(chatRes.status, 200);
    assert.ok((await chatRes.text()).includes("const a = 1;"));

    const toolsRes = await fetch(`http://127.0.0.1:${port}/mcp/tools`);
    const toolsData = await toolsRes.json();
    assert.ok(Array.isArray(toolsData.tools));
    assert.ok(toolsData.tools.some((t) => t.name === "read_workspace_file"));

    const callRes = await fetch(`http://127.0.0.1:${port}/mcp/call`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "read_workspace_file", arguments: { path: "package.json" } }),
    });
    const callData = await callRes.json();
    assert.equal(callRes.status, 200, JSON.stringify(callData));
    assert.ok(callData.content.includes('"name": "forge"'), callData.content);

    const escapeRes = await fetch(`http://127.0.0.1:${port}/mcp/call`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "read_workspace_file", arguments: { path: "../../etc/passwd" } }),
    });
    assert.equal(escapeRes.status, 400);

    const genRes = await fetch(`http://127.0.0.1:${port}/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ instruction: "declare a", fileContext: "", mode: "edit" }),
    });
    assert.equal(genRes.status, 200);
    const genText = await genRes.text();
    assert.ok(genText.includes('{"chunk":"const a = 1;"}'));
  } finally {
    await bridge.stop();
    await fs.promises.rm(tmpStateDir, { recursive: true, force: true });
    await new Promise((resolve) => mockOllama.close(resolve));
  }
});

test("bridge server falls back to ephemeral port on EADDRINUSE", async () => {
  const blocker = http.createServer((_req, res) => res.end("busy"));
  await new Promise((resolve) => blocker.listen(0, "127.0.0.1", resolve));
  const busyPort = blocker.address().port;
  const tmpStateDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ca-bridge-busy-"));

  const bridge = createBridgeServer({
    port: busyPort,
    stateDir: tmpStateDir,
  });

  try {
    const { port } = await bridge.start();
    assert.notEqual(port, busyPort);
    assert.ok(port > 0);
  } finally {
    await bridge.stop();
    await fs.promises.rm(tmpStateDir, { recursive: true, force: true });
    await new Promise((resolve) => blocker.close(resolve));
  }
});


test("bridge server speaks JSON-RPC 2.0 /mcp and spawns stdio MCP servers from .mcp.json", async () => {
  const tmpWorkspace = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ca-mcp-ws-"));
  const tmpStateDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ca-mcp-state-"));
  const mockScript = path.resolve(process.cwd(), "tests/mocks/mock-mcp-stdio.mjs");

  await fs.promises.writeFile(
    path.join(tmpWorkspace, ".mcp.json"),
    JSON.stringify({
      mcpServers: {
        mockstdio: {
          command: process.execPath,
          args: [mockScript],
        },
      },
    }),
    "utf-8",
  );

  const bridge = createBridgeServer({
    port: 0,
    workspaceRoot: tmpWorkspace,
    stateDir: tmpStateDir,
  });

  try {
    const { port } = await bridge.start();
    const base = `http://127.0.0.1:${port}`;

    // 1. Standard JSON-RPC 2.0 initialize
    const initRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1.0" } },
      }),
    }).then((r) => r.json());
    assert.equal(initRes.result.serverInfo.name, "forge-bridge");

    // 2. tools/list includes both built-in and namespaced stdio tool
    const listRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    }).then((r) => r.json());
    const toolNames = listRes.result.tools.map((t) => t.name);
    assert.ok(toolNames.includes("git_status"));
    assert.ok(toolNames.includes("mockstdio__echo"));

    // 3. tools/call invokes the spawned stdio child process
    const callRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "mockstdio__echo", arguments: { message: "hello-mcp" } },
      }),
    }).then((r) => r.json());
    assert.equal(callRes.result.isError, false);
    assert.equal(callRes.result.content[0].text, "echo:hello-mcp");

    // 4. Unknown JSON-RPC method returns -32601
    const unknownRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 4, method: "unknown/method", params: {} }),
    }).then((r) => r.json());
    assert.equal(unknownRes.error.code, -32601);

    // 5. Server status endpoint lists mockstdio as connected
    const serversRes = await fetch(`${base}/mcp/servers`).then((r) => r.json());
    const stdioEntry = serversRes.servers.find((s) => s.name === "mockstdio");
    assert.equal(stdioEntry.status, "connected");
    assert.equal(stdioEntry.transport, "stdio");
  } finally {
    await bridge.stop();
    await fs.promises.rm(tmpWorkspace, { recursive: true, force: true });
    await fs.promises.rm(tmpStateDir, { recursive: true, force: true });
  }
});
