import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { parseStreamLine } from "../shared/streamParser.mjs";
import { McpHost } from "./mcpHost.mjs";

function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Mcp-Session-Id");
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
  const ollamaBaseUrl = (
    options.ollamaBaseUrl ||
    process.env.OLLAMA_BASE_URL ||
    "http://localhost:11434"
  ).replace(/\/$/, "");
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
    process.env.CODE_ASSISTANT_HOME ||
    path.join(os.homedir(), ".code-assistant");
  const discoveryFile = path.join(stateDir, "server.json");

  const mcpHost = new McpHost({ workspaceRoot, stateDir });

  const server = http.createServer(async (req, res) => {
    setCorsHeaders(res);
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

    if (req.method === "GET" && reqUrl.pathname === "/api/tags") {
      const candidates = [ollamaBaseUrl];
      if (ollamaBaseUrl.includes("://localhost")) {
        candidates.push(ollamaBaseUrl.replace("://localhost", "://127.0.0.1"));
      }
      let lastErr = "Ollama unreachable";
      for (const base of candidates) {
        try {
          const upstream = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(4000) });
          const text = await upstream.text();
          res.writeHead(upstream.status, { "Content-Type": "application/json" });
          res.end(text);
          return;
        } catch (err) {
          lastErr = err instanceof Error ? err.message : String(err);
        }
      }
      sendJson(res, 502, { error: `Ollama unreachable: ${lastErr}` });
      return;
    }

    if (req.method === "POST" && reqUrl.pathname === "/api/chat") {
      const abortController = new AbortController();
      const onClose = () => abortController.abort();
      res.on("close", onClose);
      try {
        const body = await readJsonBody(req);
        const upstream = await fetch(`${ollamaBaseUrl}/api/chat`, {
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

    // Standard MCP JSON-RPC 2.0 endpoint
    if (req.method === "POST" && reqUrl.pathname === "/mcp") {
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
        try {
          const text = await mcpHost.callTool(toolName, params?.arguments || {});
          sendJsonRpcResult(res, id, {
            content: [{ type: "text", text: String(text) }],
            isError: false,
          });
        } catch (err) {
          sendJsonRpcResult(res, id, {
            content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
            isError: true,
          });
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
      await mcpHost.loadAndConnect();
      sendJson(res, 200, { servers: mcpHost.getServersStatus() });
      return;
    }

    if (req.method === "POST" && reqUrl.pathname === "/mcp/servers/toggle") {
      try {
        const body = await readJsonBody(req);
        await mcpHost.toggleServer(String(body.name || ""), Boolean(body.disabled));
        sendJson(res, 200, { servers: mcpHost.getServersStatus() });
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (req.method === "POST" && reqUrl.pathname === "/mcp/servers/add") {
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
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    // Legacy REST MCP endpoints (kept for backwards compatibility)
    if (req.method === "GET" && reqUrl.pathname === "/mcp/tools") {
      sendJson(res, 200, { tools: mcpHost.listAllTools() });
      return;
    }

    if (req.method === "POST" && reqUrl.pathname === "/mcp/call") {
      try {
        const body = await readJsonBody(req);
        const content = await mcpHost.callTool(String(body.name || ""), body.arguments || {});
        sendJson(res, 200, { content });
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (req.method === "POST" && reqUrl.pathname === "/generate") {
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
          upstreamUrl = `${ollamaBaseUrl}/api/chat`;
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
        JSON.stringify({ port: boundPort, host, pid: process.pid, provider }, null, 2),
        "utf-8",
      );
      return { port: boundPort, host, discoveryFile };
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

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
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
