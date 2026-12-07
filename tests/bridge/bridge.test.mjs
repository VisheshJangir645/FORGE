import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildOllamaCandidates,
  createBridgeServer,
  normalizeOllamaUrl,
} from "../../bridge/server.mjs";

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
    const { port, discoveryFile, token } = await bridge.start();
    const discovery = JSON.parse(await fs.promises.readFile(discoveryFile, "utf-8"));
    assert.equal(discovery.port, port);
    assert.equal(discovery.token, token);
    const authHeaders = { "Content-Type": "application/json", "X-Forge-Token": token };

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
      headers: authHeaders,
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
      headers: authHeaders,
      body: JSON.stringify({ name: "read_workspace_file", arguments: { path: "package.json" } }),
    });
    const callData = await callRes.json();
    assert.equal(callRes.status, 200, JSON.stringify(callData));
    assert.ok(callData.content.includes('"name": "forge"'), callData.content);

    const escapeRes = await fetch(`http://127.0.0.1:${port}/mcp/call`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ name: "read_workspace_file", arguments: { path: "../../etc/passwd" } }),
    });
    assert.equal(escapeRes.status, 400);

    const genRes = await fetch(`http://127.0.0.1:${port}/generate`, {
      method: "POST",
      headers: authHeaders,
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
    const { port, token } = await bridge.start();
    const base = `http://127.0.0.1:${port}`;
    const mcpHeaders = { "Content-Type": "application/json", "X-Forge-Token": token };

    // 1. Standard JSON-RPC 2.0 initialize
    const initRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: mcpHeaders,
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
      headers: mcpHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    }).then((r) => r.json());
    const toolNames = listRes.result.tools.map((t) => t.name);
    assert.ok(toolNames.includes("git_status"));
    assert.ok(toolNames.includes("mockstdio__echo"));

    // 3. tools/call invokes the spawned stdio child process
    const callRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: mcpHeaders,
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
      headers: mcpHeaders,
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
    await fs.promises.rm(tmpWorkspace, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    await fs.promises.rm(tmpStateDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test("normalizeOllamaUrl and buildOllamaCandidates handle OLLAMA_HOST formats and common ports", () => {
  assert.equal(normalizeOllamaUrl("0.0.0.0:11434"), "http://127.0.0.1:11434");
  assert.equal(normalizeOllamaUrl("192.168.1.50:11435/"), "http://192.168.1.50:11435");
  assert.equal(normalizeOllamaUrl("https://ollama.internal/"), "https://ollama.internal");
  assert.equal(normalizeOllamaUrl(""), "");

  const candidates = buildOllamaCandidates({
    overrideUrl: "192.168.1.50:11435",
    configuredUrl: "http://localhost:11434",
    includeCommonPorts: true,
  });
  assert.equal(candidates[0], "http://192.168.1.50:11435");
  assert.ok(candidates.includes("http://127.0.0.1:11434"));
  assert.ok(candidates.includes("http://127.0.0.1:11435"));
  assert.ok(candidates.includes("http://127.0.0.1:11436"));
});

test("bridge /api/ollama/discover resolves dynamic Ollama target and honors X-Ollama-Url", async () => {
  const mockDefault = http.createServer((req, res) => {
    if (req.url === "/api/tags") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ models: [{ name: "default-model" }] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  const mockCustom = http.createServer((req, res) => {
    if (req.url === "/api/tags") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ models: [{ name: "custom-lan-model" }] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => mockDefault.listen(0, "127.0.0.1", resolve));
  await new Promise((resolve) => mockCustom.listen(0, "127.0.0.1", resolve));
  const defaultUrl = `http://127.0.0.1:${mockDefault.address().port}`;
  const customUrl = `http://127.0.0.1:${mockCustom.address().port}`;
  const tmpStateDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ca-bridge-discover-"));

  const bridge = createBridgeServer({
    port: 0,
    provider: "ollama",
    ollamaBaseUrl: defaultUrl,
    workspaceRoot: process.cwd(),
    stateDir: tmpStateDir,
  });

  try {
    const { port } = await bridge.start();
    const discoverDefault = await fetch(`http://127.0.0.1:${port}/api/ollama/discover`).then((r) =>
      r.json(),
    );
    assert.equal(discoverDefault.ok, true);
    assert.equal(discoverDefault.ollamaUrl, defaultUrl);
    assert.equal(discoverDefault.models[0].name, "default-model");

    const discoverOverride = await fetch(`http://127.0.0.1:${port}/api/ollama/discover`, {
      headers: { "X-Ollama-Url": customUrl },
    }).then((r) => r.json());
    assert.equal(discoverOverride.ok, true);
    assert.equal(discoverOverride.ollamaUrl, customUrl);
    assert.equal(discoverOverride.models[0].name, "custom-lan-model");
  } finally {
    await bridge.stop();
    await fs.promises.rm(tmpStateDir, { recursive: true, force: true });
    await new Promise((resolve) => mockDefault.close(resolve));
    await new Promise((resolve) => mockCustom.close(resolve));
  }
});

test("bridge enforces CORS origin allowlist, X-Forge-Token, workspace switching, and builder tools", async () => {
  const tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ca-builder-"));
  const subWorkspace = path.join(tmpRoot, "new-project");
  const tmpStateDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ca-builder-state-"));

  const bridge = createBridgeServer({
    port: 0,
    workspaceRoot: tmpRoot,
    stateDir: tmpStateDir,
    requireAuthToken: true,
    authToken: "secret-forge-token",
  });

  try {
    const { port } = await bridge.start();
    const base = `http://127.0.0.1:${port}`;
    const authHeaders = {
      "Content-Type": "application/json",
      "X-Forge-Token": "secret-forge-token",
    };

    // 1. Disallowed Origin rejected with 403
    const badOrigin = await fetch(`${base}/health`, {
      headers: { Origin: "https://evil.example.com" },
    });
    assert.equal(badOrigin.status, 403);

    // 2. Missing X-Forge-Token rejected with 401 on mutating/MCP/workspace/generate endpoints
    const unauth = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    assert.equal(unauth.status, 401);
    assert.equal((await fetch(`${base}/workspace/files`)).status, 401);
    assert.equal((await fetch(`${base}/workspace/file?path=README.md`)).status, 401);
    assert.equal(
      (await fetch(`${base}/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instruction: "hi" }),
      })).status,
      401,
    );

    // 3. Reject filesystem root on POST /workspace/root
    const rootReject = await fetch(`${base}/workspace/root`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ path: path.parse(tmpRoot).root }),
    });
    assert.equal(rootReject.status, 400);

    // 4. Switch workspace root with createIfMissing
    const switchRes = await fetch(`${base}/workspace/root`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ path: subWorkspace, createIfMissing: true }),
    });
    assert.equal(switchRes.status, 200);
    const switchData = await switchRes.json();
    assert.equal(
      switchData.root.toLowerCase(),
      (await fs.promises.realpath(subWorkspace)).toLowerCase(),
    );

    const callTool = async (name, args, signal) => {
      const res = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 10,
          method: "tools/call",
          params: { name, arguments: args },
        }),
        signal,
      }).then((r) => r.json());
      return res.result;
    };

    // 5. write_workspace_file + CRLF edit_workspace_file + search + delete
    const writeRes = await callTool("write_workspace_file", {
      path: "src/app.js",
      content: "const a = 1;\r\nconst b = 2;\r\n",
    });
    assert.equal(writeRes.isError, false);

    const previewRes = await callTool("edit_workspace_file", {
      path: "src/app.js",
      target: "const b = 2;",
      replacement: "const b = 42;",
      preview: true,
    });
    assert.equal(previewRes.isError, false);
    const previewJson = JSON.parse(previewRes.content[0].text);
    assert.equal(previewJson.preview, true);
    assert.ok(previewJson.after.includes("const b = 42;\r\n"));

    const editRes = await callTool("edit_workspace_file", {
      path: "src/app.js",
      target: "const b = 2;",
      replacement: "const b = 42;",
    });
    assert.equal(editRes.isError, false);
    const diskContent = await fs.promises.readFile(path.join(subWorkspace, "src/app.js"), "utf-8");
    assert.equal(diskContent, "const a = 1;\r\nconst b = 42;\r\n");

    const searchRes = await callTool("search_workspace_files", { query: "b = 42", glob: "*.js" });
    assert.equal(searchRes.isError, false);
    assert.ok(searchRes.content[0].text.includes("src/app.js:2:"));

    // 6. GET /workspace/files and GET /workspace/file
    const filesList = await fetch(`${base}/workspace/files`, { headers: authHeaders }).then((r) => r.json());
    assert.ok(filesList.files.some((f) => f.path === "src/app.js"));
    const fileRead = await fetch(`${base}/workspace/file?path=${encodeURIComponent("src/app.js")}`, {
      headers: authHeaders,
    }).then((r) => r.json());
    assert.equal(fileRead.content, "const a = 1;\r\nconst b = 42;\r\n");

    // 7. run_workspace_command
    const cmdRes = await callTool("run_workspace_command", {
      command: `${JSON.stringify(process.execPath)} -e "console.log(42)"`,
    });
    assert.equal(cmdRes.isError, false);
    const cmdJson = JSON.parse(cmdRes.content[0].text);
    assert.equal(cmdJson.exitCode, 0);
    assert.ok(cmdJson.stdout.includes("42"));

    // 8. edit_workspace_file error cases (0 matches, >1 ambiguous matches) and replaceAll
    const missingEdit = await callTool("edit_workspace_file", {
      path: "src/app.js",
      target: "nonexistent_symbol",
      replacement: "x",
    });
    assert.equal(missingEdit.isError, true);

    await callTool("write_workspace_file", {
      path: "src/dup.js",
      content: "const x = 1;\nconst x = 1;\n",
    });
    const ambigEdit = await callTool("edit_workspace_file", {
      path: "src/dup.js",
      target: "const x = 1;",
      replacement: "const x = 2;",
    });
    assert.equal(ambigEdit.isError, true);

    const replaceAllEdit = await callTool("edit_workspace_file", {
      path: "src/dup.js",
      target: "const x = 1;",
      replacement: "const x = 2;",
      replaceAll: true,
    });
    assert.equal(replaceAllEdit.isError, false);
    assert.equal(
      await fs.promises.readFile(path.join(subWorkspace, "src/dup.js"), "utf-8"),
      "const x = 2;\nconst x = 2;\n",
    );

    // 9. GET /workspace/file rejects path traversal (400) and returns 404 for missing files
    const traversalRead = await fetch(
      `${base}/workspace/file?path=${encodeURIComponent("../../package.json")}`,
      { headers: authHeaders },
    );
    assert.equal(traversalRead.status, 400);

    const missingRead = await fetch(
      `${base}/workspace/file?path=${encodeURIComponent("does-not-exist.txt")}`,
      { headers: authHeaders },
    );
    assert.equal(missingRead.status, 404);

    // 10. Symlink/junction escape rejection
    const outsideDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ca-outside-"));
    try {
      await fs.promises.writeFile(path.join(outsideDir, "secret.txt"), "top-secret", "utf-8");
      const linkPath = path.join(subWorkspace, "escape-link");
      await fs.promises.symlink(
        outsideDir,
        linkPath,
        process.platform === "win32" ? "junction" : "dir",
      );
      const escapeRead = await callTool("read_workspace_file", { path: "escape-link/secret.txt" });
      assert.equal(escapeRead.isError, true);
      const escapeWrite = await callTool("write_workspace_file", {
        path: "escape-link/pwn.txt",
        content: "pwned",
      });
      assert.equal(escapeWrite.isError, true);
    } finally {
      await fs.promises.rm(outsideDir, { recursive: true, force: true });
    }

    // 11. run_workspace_command timeout enforcement & nonzero exit
    const failCmd = await callTool("run_workspace_command", {
      command: `${JSON.stringify(process.execPath)} -e "process.exit(3)"`,
    });
    assert.equal(failCmd.isError, false);
    assert.equal(JSON.parse(failCmd.content[0].text).exitCode, 3);

    const timeoutCmd = await callTool("run_workspace_command", {
      command: `${JSON.stringify(process.execPath)} -e "setTimeout(() => {}, 5000)"`,
      timeoutMs: 250,
    });
    assert.equal(timeoutCmd.isError, false);
    assert.equal(JSON.parse(timeoutCmd.content[0].text).timedOut, true);

    // 12. delete_workspace_file
    const delRes = await callTool("delete_workspace_file", { path: "src/app.js" });
    assert.equal(delRes.isError, false);
  } finally {
    await bridge.stop();
    await fs.promises.rm(tmpRoot, { recursive: true, force: true });
    await fs.promises.rm(tmpStateDir, { recursive: true, force: true });
  }
});
