import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { parseStreamLine } from "../shared/streamParser.mjs";
import { listWorkspaceFilesMetadata, McpHost, resolveSafePath } from "./mcpHost.mjs";

function isAllowedOrigin(origin) {
  if (!origin || typeof origin !== "string") return true;
  if (origin === "tauri://localhost" || origin === "https://tauri.localhost") return true;
  try {
    const u = new URL(origin);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    return u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
  } catch {
    return false;
  }
}

function setCorsHeaders(res, origin) {
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, Mcp-Session-Id, X-Ollama-Url, X-Forge-Token",
  );
}

export function normalizeOllamaUrl(raw) {
  if (!raw || typeof raw !== "string") return "";
  const trimmed = raw.trim().replace(/\/$/, "");
  if (!trimmed) return "";
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    if (u.hostname === "0.0.0.0") u.hostname = "127.0.0.1";
    if (!u.port && u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1")) {
      u.port = "11434";
    }
    return u.origin;
  } catch {
    return "";
  }
}

function isLoopbackOllamaUrl(raw) {
  const norm = normalizeOllamaUrl(raw);
  if (!norm) return false;
  try {
    const u = new URL(norm);
    return u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
  } catch {
    return false;
  }
}

export function buildOllamaCandidates({ configuredUrl, overrideUrl, includeCommonPorts = true }) {
  const seen = new Set();
  const add = (val) => {
    const norm = normalizeOllamaUrl(val);
    if (norm && !seen.has(norm)) seen.add(norm);
    if (norm.includes("://localhost")) {
      const loopback = norm.replace("://localhost", "://127.0.0.1");
      if (!seen.has(loopback)) seen.add(loopback);
    } else if (norm.includes("://127.0.0.1")) {
      const local = norm.replace("://127.0.0.1", "://localhost");
      if (!seen.has(local)) seen.add(local);
    }
  };

  if (overrideUrl) add(overrideUrl);
  if (configuredUrl) add(configuredUrl);
  if (process.env.OLLAMA_HOST) add(process.env.OLLAMA_HOST);
  if (includeCommonPorts) {
    for (const p of [11434, 11435, 11436]) {
      add(`http://127.0.0.1:${p}`);
      add(`http://localhost:${p}`);
    }
    add("http://[::1]:11434");
  }
  return Array.from(seen);
}

const MAX_BODY_BYTES = 4 * 1024 * 1024;

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      throw new Error("Request body exceeds 4 MB limit.");
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf-8");
  return raw ? JSON.parse(raw) : {};
}

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

function sendJsonRpcResult(res, id, result) {
  sendJson(res, 200, { jsonrpc: "2.0", id: id ?? null, result });
}

function sendJsonRpcError(res, id, code, message) {
  sendJson(res, 200, { jsonrpc: "2.0", id: id ?? null, error: { code, message } });
}

export function createBridgeServer(options = {}) {
  const host = options.host || process.env.BRIDGE_HOST || "127.0.0.1";
  const port = options.port ?? Number(process.env.BRIDGE_PORT || 4571);
  const provider = options.provider || process.env.BRIDGE_PROVIDER || "ollama";
  const hasExplicitOllama = Boolean(options.ollamaBaseUrl || process.env.OLLAMA_BASE_URL);
  const ollamaBaseUrl = (
    normalizeOllamaUrl(options.ollamaBaseUrl || process.env.OLLAMA_BASE_URL || process.env.OLLAMA_HOST) ||
    "http://localhost:11434"
  );
  let cachedOllamaUrl = "";
  let cachedOllamaAt = 0;

  async function discoverOllama(overrideUrl) {
    const now = Date.now();
    if (!overrideUrl && cachedOllamaUrl && now - cachedOllamaAt < 15000) {
      return { ollamaUrl: cachedOllamaUrl, models: null };
    }
    const candidates = buildOllamaCandidates({
      configuredUrl: ollamaBaseUrl,
      overrideUrl,
      includeCommonPorts: !hasExplicitOllama,
    });
    let lastErr = "Ollama unreachable";
    for (const base of candidates) {
      try {
        const upstream = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(1500) });
        if (!upstream.ok) continue;
        const data = await upstream.json();
        if (!overrideUrl) {
          cachedOllamaUrl = base;
          cachedOllamaAt = Date.now();
        }
        return {
          ollamaUrl: base,
          models: Array.isArray(data?.models) ? data.models : [],
          raw: JSON.stringify(data),
        };
      } catch (err) {
        lastErr = err instanceof Error ? err.message : String(err);
      }
    }
    throw new Error(`Ollama unreachable (${lastErr}); checked ${candidates.join(", ")}`);
  }
  const openaiBaseUrl = (
    options.openaiBaseUrl ||
    process.env.OPENAI_BASE_URL ||
    "http://localhost:1234/v1"
  ).replace(/\/$/, "");
  const apiKey = options.apiKey || process.env.OPENAI_API_KEY || process.env.GOOGLE_API_KEY || "";
  const defaultModel = options.defaultModel || process.env.BRIDGE_DEFAULT_MODEL || "llama3.1";
  const workspaceRoot = options.workspaceRoot || process.env.MCP_WORKSPACE_ROOT || process.cwd();
  const stateDir =
    options.stateDir ||
    process.env.FORGE_HOME ||
    process.env.CODE_ASSISTANT_HOME ||
    path.join(os.homedir(), ".forge");
  const discoveryFile = path.join(stateDir, "server.json");
  const authToken =
    options.authToken ||
    process.env.BRIDGE_AUTH_TOKEN ||
    crypto.randomBytes(24).toString("hex");
  const requireAuthToken =
    options.requireAuthToken !== false &&
    process.env.BRIDGE_ALLOW_UNAUTHENTICATED !== "1";

  const isAuthorized = (req) => {
    if (!requireAuthToken) return true;
    const provided = typeof req.headers["x-forge-token"] === "string" ? req.headers["x-forge-token"] : "";
    return provided === authToken;
  };

  const mcpHost = new McpHost({ workspaceRoot, stateDir });

  const server = http.createServer(async (req, res) => {
    const origin = typeof req.headers.origin === "string" ? req.headers.origin : "";
    if (origin && !isAllowedOrigin(origin)) {
      sendJson(res, 403, { error: "Origin not allowed." });
      return;
    }
    setCorsHeaders(res, origin);
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const reqUrl = new URL(req.url || "/", `http://${host}:${port}`);

    if (req.method === "GET" && reqUrl.pathname === "/health") {
      const addr = server.address();
      sendJson(res, 200, {
        status: "ok",
        provider,
        port: typeof addr === "object" && addr ? addr.port : port,
      });
      return;
    }

    if (req.method === "GET" && reqUrl.pathname === "/api/ollama/discover") {
      try {
        const rawOverride = typeof req.headers["x-ollama-url"] === "string" ? req.headers["x-ollama-url"] : "";
        const override = rawOverride && (!isAuthorized(req) && !isLoopbackOllamaUrl(rawOverride)) ? "" : rawOverride;
        const found = await discoverOllama(override);
        sendJson(res, 200, {
          ok: true,
          ollamaUrl: found.ollamaUrl,
          models: found.models ?? [],
        });
      } catch (err) {
        sendJson(res, 502, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (req.method === "GET" && reqUrl.pathname === "/api/tags") {
      try {
        const rawOverride = typeof req.headers["x-ollama-url"] === "string" ? req.headers["x-ollama-url"] : "";
        const override = rawOverride && (!isAuthorized(req) && !isLoopbackOllamaUrl(rawOverride)) ? "" : rawOverride;
        const found = await discoverOllama(override);
        if (found.raw) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(found.raw);
          return;
        }
        const upstream = await fetch(`${found.ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(4000) });
        const text = await upstream.text();
        res.writeHead(upstream.status, { "Content-Type": "application/json" });
        res.end(text);
      } catch (err) {
        cachedOllamaUrl = "";
        sendJson(res, 502, { error: err instanceof Error ? err.message : "Ollama unreachable" });
      }
      return;
    }

    if (req.method === "POST" && reqUrl.pathname === "/api/chat") {
      if (!isAuthorized(req)) {
        sendJson(res, 401, { error: "Unauthorized: missing or invalid X-Forge-Token." });
        return;
      }
      const abortController = new AbortController();
      const onClose = () => abortController.abort();
      res.on("close", onClose);
      try {
        const body = await readJsonBody(req);
        const override = typeof req.headers["x-ollama-url"] === "string" ? req.headers["x-ollama-url"] : "";
        const { ollamaUrl } = await discoverOllama(override);
        const upstream = await fetch(`${ollamaUrl}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: abortController.signal,
        });
        res.writeHead(upstream.status, {
          "Content-Type": upstream.headers.get("content-type") || "application/x-ndjson",
        });
        if (!upstream.body) {
          res.end();
          return;
        }
        for await (const chunk of upstream.body) {
          if (abortController.signal.aborted) break;
          res.write(chunk);
        }
        res.end();
      } catch (err) {
        if (!abortController.signal.aborted && !res.headersSent) {
          sendJson(res, 502, { error: err instanceof Error ? err.message : String(err) });
        } else if (!res.writableEnded) {
          res.end();
        }
      } finally {
        res.off("close", onClose);
      }
      return;
    }

    // Workspace management & lazy file sync endpoints
    if (req.method === "GET" && reqUrl.pathname === "/workspace/root") {
      sendJson(res, 200, { root: mcpHost.workspaceRoot });
      return;
    }

    if (req.method === "POST" && reqUrl.pathname === "/workspace/root") {
      if (!isAuthorized(req)) {
        sendJson(res, 401, { error: "Unauthorized: missing or invalid X-Forge-Token." });
        return;
      }
      try {
        const body = await readJsonBody(req);
        const newRoot = await mcpHost.setWorkspaceRoot(String(body.path || ""), {
          createIfMissing: Boolean(body.createIfMissing),
        });
        sendJson(res, 200, { root: newRoot, servers: mcpHost.getServersStatus() });
      } catch (err) {
        if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
          sendJson(res, 404, { error: "File not found." });
        } else {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
      }
      return;
    }

    if (req.method === "GET" && reqUrl.pathname === "/workspace/files") {
      if (!isAuthorized(req)) {
        sendJson(res, 401, { error: "Unauthorized: missing or invalid X-Forge-Token." });
        return;
      }
      try {
        const files = await listWorkspaceFilesMetadata(mcpHost.workspaceRoot, { limit: 200 });
        sendJson(res, 200, { root: mcpHost.workspaceRoot, files });
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (req.method === "GET" && reqUrl.pathname === "/workspace/file") {
      if (!isAuthorized(req)) {
        sendJson(res, 401, { error: "Unauthorized: missing or invalid X-Forge-Token." });
        return;
      }
      try {
        const relPath = reqUrl.searchParams.get("path") || "";
        if (!relPath.trim()) {
          sendJson(res, 400, { error: "Query parameter 'path' is required." });
          return;
        }
        const filePath = await resolveSafePath(mcpHost.workspaceRoot, relPath);
        const stat = await fs.promises.stat(filePath);
        if (!stat.isFile()) {
          sendJson(res, 400, { error: "Target path is not a file." });
          return;
        }
        const content = await fs.promises.readFile(filePath, "utf-8");
        sendJson(res, 200, {
          path: relPath,
          size: stat.size,
          content: content.slice(0, 512 * 1024),
        });
      } catch (err) {
        if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
          sendJson(res, 404, { error: "File not found." });
        } else {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
      }
      return;
    }

    // Standard MCP JSON-RPC 2.0 endpoint
    if (req.method === "POST" && reqUrl.pathname === "/mcp") {
      if (!isAuthorized(req)) {
        sendJson(res, 401, { error: "Unauthorized: missing or invalid X-Forge-Token." });
        return;
      }
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendJsonRpcError(res, null, -32700, err instanceof Error ? err.message : "Parse error");
        return;
      }

      const { id, method, params } = body || {};
      if (typeof method !== "string") {
        sendJsonRpcError(res, id, -32600, "Invalid Request: missing method");
        return;
      }

      if (method === "notifications/initialized") {
        res.writeHead(202);
        res.end();
        return;
      }

      if (method === "initialize") {
        sendJsonRpcResult(res, id, {
          protocolVersion: "2024-11-05",
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "forge-bridge", version: "1.0.0" },
        });
        return;
      }

      if (method === "ping") {
        sendJsonRpcResult(res, id, {});
        return;
      }

      if (method === "tools/list") {
        sendJsonRpcResult(res, id, { tools: mcpHost.listAllTools() });
        return;
      }

      if (method === "tools/call") {
        const toolName = String(params?.name || "").trim();
        if (!toolName) {
          sendJsonRpcError(res, id, -32602, "Invalid params: missing tool name");
          return;
        }
        const abortController = new AbortController();
        const onClose = () => abortController.abort();
        res.on("close", onClose);
        try {
          const text = await mcpHost.callTool(toolName, params?.arguments || {}, abortController.signal);
          if (!res.writableEnded) {
            sendJsonRpcResult(res, id, {
              content: [{ type: "text", text: String(text) }],
              isError: false,
            });
          }
        } catch (err) {
          if (!res.writableEnded) {
            sendJsonRpcResult(res, id, {
              content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
              isError: true,
            });
          }
        } finally {
          res.off("close", onClose);
        }
        return;
      }

      sendJsonRpcError(res, id, -32601, `Method not found: ${method}`);
      return;
    }

    // MCP server registry management endpoints
    if (req.method === "GET" && reqUrl.pathname === "/mcp/servers") {
      sendJson(res, 200, { servers: mcpHost.getServersStatus() });
      return;
    }

    if (req.method === "POST" && reqUrl.pathname === "/mcp/servers/reload") {
      if (!isAuthorized(req)) {
        sendJson(res, 401, { error: "Unauthorized: missing or invalid X-Forge-Token." });
        return;
      }
      await mcpHost.loadAndConnect();
      sendJson(res, 200, { servers: mcpHost.getServersStatus() });
      return;
    }

    if (req.method === "POST" && reqUrl.pathname === "/mcp/servers/toggle") {
      if (!isAuthorized(req)) {
        sendJson(res, 401, { error: "Unauthorized: missing or invalid X-Forge-Token." });
        return;
      }
      try {
        const body = await readJsonBody(req);
        await mcpHost.toggleServer(String(body.name || ""), Boolean(body.disabled));
        sendJson(res, 200, { servers: mcpHost.getServersStatus() });
      } catch (err) {
        if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
          sendJson(res, 404, { error: "File not found." });
        } else {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
      }
      return;
    }

    if (req.method === "POST" && reqUrl.pathname === "/mcp/servers/add") {
      if (!isAuthorized(req)) {
        sendJson(res, 401, { error: "Unauthorized: missing or invalid X-Forge-Token." });
        return;
      }
      try {
        const body = await readJsonBody(req);
        const name = String(body.name || "").trim();
        if (!name) throw new Error("Server name is required.");
        if (!body.config || typeof body.config !== "object") {
          throw new Error("Server config object is required.");
        }
        await mcpHost.saveServerConfig(
          name,
          body.config,
          body.scope === "global" ? "global" : "workspace",
        );
        sendJson(res, 200, { servers: mcpHost.getServersStatus() });
      } catch (err) {
        if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
          sendJson(res, 404, { error: "File not found." });
        } else {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
      }
      return;
    }

    // Legacy REST MCP endpoints (kept for backwards compatibility)
    if (req.method === "GET" && reqUrl.pathname === "/mcp/tools") {
      sendJson(res, 200, { tools: mcpHost.listAllTools() });
      return;
    }

    if (req.method === "POST" && reqUrl.pathname === "/mcp/call") {
      if (!isAuthorized(req)) {
        sendJson(res, 401, { error: "Unauthorized: missing or invalid X-Forge-Token." });
        return;
      }
      const abortController = new AbortController();
      const onClose = () => abortController.abort();
      res.on("close", onClose);
      try {
        const body = await readJsonBody(req);
        const content = await mcpHost.callTool(
          String(body.name || ""),
          body.arguments || {},
          abortController.signal,
        );
        if (!res.writableEnded) {
          sendJson(res, 200, { content });
        }
      } catch (err) {
        if (!res.writableEnded) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
      } finally {
        res.off("close", onClose);
      }
      return;
    }

    if (req.method === "POST" && reqUrl.pathname === "/generate") {
      if (!isAuthorized(req)) {
        sendJson(res, 401, { error: "Unauthorized: missing or invalid X-Forge-Token." });
        return;
      }
      const abortController = new AbortController();
      const onClose = () => abortController.abort();
      res.on("close", onClose);

      try {
        const body = await readJsonBody(req);
        const instruction = String(body.instruction || "").trim();
        const fileContext = String(body.fileContext || "");
        const language = String(body.language || "source");
        const mode = body.mode === "explain" ? "explain" : "edit";
        const model = String(body.model || defaultModel);
        const temperature = typeof body.temperature === "number" ? body.temperature : 0.2;

        const systemPrompt =
          mode === "edit"
            ? `You are a versatile code editing assistant for ${language} files. Output ONLY the replacement/inserted code without markdown code fences or prose.`
            : `You are an expert technical assistant. Analyze the provided ${language} context and answer clearly in Markdown.`;

        const messages = [
          { role: "system", content: `${systemPrompt}\n\nContext:\n${fileContext}` },
          { role: "user", content: instruction },
        ];

        let upstreamUrl = "";
        const headers = { "Content-Type": "application/json" };
        let upstreamBody;

        if (provider === "openai-compatible") {
          upstreamUrl = `${openaiBaseUrl}/chat/completions`;
          if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;
          upstreamBody = { model, messages, stream: true, temperature };
        } else if (provider === "gemini") {
          upstreamUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;
          upstreamBody = {
            systemInstruction: { parts: [{ text: messages[0].content }] },
            contents: [{ role: "user", parts: [{ text: instruction }] }],
            generationConfig: { temperature },
          };
        } else {
          const override = typeof req.headers["x-ollama-url"] === "string" ? req.headers["x-ollama-url"] : "";
          const { ollamaUrl } = await discoverOllama(override);
          upstreamUrl = `${ollamaUrl}/api/chat`;
          upstreamBody = { model, messages, stream: true, options: { temperature } };
        }

        const upstream = await fetch(upstreamUrl, {
          method: "POST",
          headers,
          body: JSON.stringify(upstreamBody),
          signal: abortController.signal,
        });

        if (!upstream.ok || !upstream.body) {
          sendJson(res, upstream.status || 502, { error: `Upstream HTTP ${upstream.status}` });
          return;
        }

        res.writeHead(200, { "Content-Type": "application/x-ndjson" });
        const decoder = new TextDecoder("utf-8");
        let buffer = "";

        for await (const rawChunk of upstream.body) {
          if (abortController.signal.aborted) break;
          buffer += decoder.decode(rawChunk, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";
          for (const line of lines) {
            const parsed = parseStreamLine(line);
            if (parsed?.error) {
              res.write(JSON.stringify({ error: parsed.error }) + "\n");
            } else if (parsed?.chunk) {
              res.write(JSON.stringify({ chunk: parsed.chunk }) + "\n");
            }
          }
        }
        buffer += decoder.decode();
        if (buffer.trim() && !abortController.signal.aborted) {
          const finalParsed = parseStreamLine(buffer);
          if (finalParsed?.error) res.write(JSON.stringify({ error: finalParsed.error }) + "\n");
          else if (finalParsed?.chunk) res.write(JSON.stringify({ chunk: finalParsed.chunk }) + "\n");
        }
        res.end();
      } catch (err) {
        if (abortController.signal.aborted) {
          if (!res.writableEnded) res.end();
          return;
        }
        if (!res.headersSent) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
        } else {
          res.write(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }) + "\n");
          res.end();
        }
      } finally {
        res.off("close", onClose);
      }
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  });

  const listenOnPort = (targetPort) =>
    new Promise((resolve, reject) => {
      const onError = (err) => {
        server.off("listening", onListening);
        reject(err);
      };
      const onListening = () => {
        server.off("error", onError);
        resolve();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(targetPort, host);
    });

  return {
    server,
    mcpHost,
    async start() {
      await mcpHost.loadAndConnect();
      try {
        await listenOnPort(port);
      } catch (err) {
        if (err && typeof err === "object" && err.code === "EADDRINUSE" && port !== 0) {
          await listenOnPort(0);
        } else {
          throw err;
        }
      }
      const addr = server.address();
      const boundPort = typeof addr === "object" && addr ? addr.port : port;
      await fs.promises.mkdir(stateDir, { recursive: true });
      await fs.promises.writeFile(
        discoveryFile,
        JSON.stringify({ port: boundPort, host, pid: process.pid, provider, token: authToken }, null, 2),
        "utf-8",
      );
      return { port: boundPort, host, discoveryFile, token: authToken };
    },
    async stop() {
      await mcpHost.closeAll();
      try {
        await fs.promises.unlink(discoveryFile);
      } catch {
        // Ignore if already removed
      }
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

const isBunMain =
  Boolean(process.versions?.bun) &&
  (Boolean(import.meta.main) || String(process.argv[1] || "").includes("$bunfs"));
const isNodeMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) ===
    path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const isMain = isBunMain || isNodeMain || process.env.FORGE_BRIDGE_AUTOSTART === "1";
if (isMain) {
  const bridge = createBridgeServer();
  bridge.start().then(({ port, host }) => {
    console.log(`[Bridge] Listening on http://${host}:${port} (MCP JSON-RPC + Ollama Proxy + /generate)`);
  });
  const shutdown = () => {
    void bridge.stop().then(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
