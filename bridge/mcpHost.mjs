import fs from "node:fs";
import path from "node:path";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const PROTOCOL_VERSION = "2024-11-05";

function interpolateEnv(value) {
  if (typeof value === "string") {
    return value.replace(/\$\{([A-Za-z0-9_]+)\}/g, (_, key) => process.env[key] ?? "");
  }
  if (Array.isArray(value)) {
    return value.map(interpolateEnv);
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = interpolateEnv(v);
    }
    return out;
  }
  return value;
}

function resolveSafePath(rootDir, relPath) {
  const resolvedRoot = path.resolve(rootDir);
  const target = path.resolve(resolvedRoot, relPath || ".");
  const normRoot = process.platform === "win32" ? resolvedRoot.toLowerCase() : resolvedRoot;
  const normTarget = process.platform === "win32" ? target.toLowerCase() : target;
  if (normTarget !== normRoot && !normTarget.startsWith(normRoot + path.sep)) {
    throw new Error("Path escapes workspace root.");
  }
  return target;
}

export const BUILTIN_WORKSPACE_TOOLS = [
  {
    name: "git_status",
    description: "Show short git status for the local workspace.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "read_workspace_file",
    description: "Read a UTF-8 file from the local workspace by relative path.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative file path inside the workspace." },
      },
      required: ["path"],
    },
  },
  {
    name: "list_workspace_dir",
    description: "List entries in a workspace directory.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative directory path (defaults to workspace root)." },
      },
    },
  },
];

async function executeBuiltinTool(workspaceRoot, name, args = {}) {
  if (name === "git_status") {
    try {
      const { stdout, stderr } = await execFileAsync("git", ["status", "--short"], {
        cwd: workspaceRoot,
        timeout: 5000,
      });
      return (stdout || stderr || "(clean working tree)").trim();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("not a git repository")) {
        return "(not a git repository)";
      }
      throw err;
    }
  }
  if (name === "read_workspace_file") {
    const filePath = resolveSafePath(workspaceRoot, String(args.path || ""));
    const content = await fs.promises.readFile(filePath, "utf-8");
    return content.slice(0, 24000);
  }
  if (name === "list_workspace_dir") {
    const dirPath = resolveSafePath(workspaceRoot, String(args.path || "."));
    const entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    return entries
      .slice(0, 200)
      .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
      .join("\n");
  }
  throw new Error(`Unknown built-in tool: ${name}`);
}

function normalizeMcpContent(result) {
  if (!result || typeof result !== "object") return "";
  if (Array.isArray(result.content)) {
    return result.content
      .map((block) => {
        if (!block || typeof block !== "object") return String(block ?? "");
        if (block.type === "text" && typeof block.text === "string") return block.text;
        if (block.type === "resource" && block.resource?.text) return String(block.resource.text);
        return JSON.stringify(block);
      })
      .join("\n");
  }
  if (typeof result.content === "string") return result.content;
  return JSON.stringify(result);
}

class StdioMcpConnection {
  constructor(name, config, workspaceRoot) {
    this.name = name;
    this.config = config;
    this.workspaceRoot = workspaceRoot;
    this.transport = "stdio";
    this.status = "connecting";
    this.error = null;
    this.tools = [];
    this.stderrTail = [];
    this.child = null;
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = "";
  }

  async connect() {
    const rawCmd = String(this.config.command || "").trim();
    if (!rawCmd) throw new Error("Missing command for stdio MCP server.");
    const args = Array.isArray(this.config.args) ? this.config.args.map(String) : [];
    const env = { ...process.env, ...(this.config.env || {}) };
    const winCmdMap = new Set(["npx", "npm", "uvx", "bunx"]);
    const cmd =
      process.platform === "win32" && winCmdMap.has(rawCmd.toLowerCase()) ? `${rawCmd}.cmd` : rawCmd;

    this.child = spawn(cmd, args, {
      cwd: this.workspaceRoot,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    this.child.stdout.setEncoding("utf-8");
    this.child.stdout.on("data", (chunk) => this.#onStdout(chunk));

    this.child.stderr.setEncoding("utf-8");
    this.child.stderr.on("data", (chunk) => {
      for (const line of String(chunk).split(/\r?\n/)) {
        if (line.trim()) {
          this.stderrTail.push(line.trim());
          if (this.stderrTail.length > 50) this.stderrTail.shift();
        }
      }
    });

    this.child.on("error", (err) => {
      this.status = "error";
      this.error = err.message;
      this.#rejectAll(err);
    });

    this.child.on("exit", (code, signal) => {
      if (this.status !== "closed") {
        this.status = "error";
        this.error = `Exited with code ${code ?? signal ?? "unknown"}`;
      }
      this.#rejectAll(new Error(this.error || "MCP stdio process exited."));
    });

    await this.request(
      "initialize",
      {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "forge-bridge", version: "1.0.0" },
      },
      10_000,
    );
    this.notify("notifications/initialized", {});

    const collected = [];
    let cursor = undefined;
    do {
      const listRes = await this.request("tools/list", cursor ? { cursor } : {}, 10_000);
      if (Array.isArray(listRes?.tools)) {
        collected.push(...listRes.tools);
      }
      cursor = listRes?.nextCursor;
    } while (cursor);

    this.tools = collected;
    this.status = "connected";
    this.error = null;
  }

  #onStdout(chunk) {
    this.buffer += chunk;
    const lines = this.buffer.split(/\r?\n/);
    this.buffer = lines.pop() || "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (msg && msg.id !== undefined && this.pending.has(msg.id)) {
        const entry = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        } else {
          entry.resolve(msg.result);
        }
      }
    }
  }

  #rejectAll(err) {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.pending.delete(id);
    }
  }

  notify(method, params) {
    if (!this.child?.stdin?.writable) return;
    this.child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  }

  request(method, params, timeoutMs = 30_000) {
    if (!this.child?.stdin?.writable) {
      return Promise.reject(new Error(`MCP server "${this.name}" is not running.`));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP request "${method}" timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  async callTool(name, args) {
    const res = await this.request("tools/call", { name, arguments: args || {} });
    if (res?.isError) {
      throw new Error(normalizeMcpContent(res) || `Tool "${name}" returned an error.`);
    }
    return normalizeMcpContent(res);
  }

  close() {
    this.status = "closed";
    this.#rejectAll(new Error("Connection closed"));
    if (this.child && !this.child.killed) {
      this.child.kill();
    }
    this.child = null;
  }
}

class HttpMcpConnection {
  constructor(name, config) {
    this.name = name;
    this.config = config;
    this.transport = "http";
    this.status = "connecting";
    this.error = null;
    this.tools = [];
    this.stderrTail = [];
    this.sessionId = null;
    this.nextId = 1;
  }

  async connect() {
    const url = String(this.config.url || "").trim();
    if (!url) throw new Error("Missing url for HTTP MCP server.");
    await this.request(
      "initialize",
      {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "forge-bridge", version: "1.0.0" },
      },
      10_000,
    );
    await this.#postJson({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }, 5000).catch(
      () => undefined,
    );
    const listRes = await this.request("tools/list", {}, 10_000);
    this.tools = Array.isArray(listRes?.tools) ? listRes.tools : [];
    this.status = "connected";
    this.error = null;
  }

  async #postJson(payload, timeoutMs) {
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(this.config.headers || {}),
    };
    if (this.sessionId) headers["Mcp-Session-Id"] = this.sessionId;
    const res = await fetch(this.config.url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const sid = res.headers.get("mcp-session-id");
    if (sid) this.sessionId = sid;
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from MCP server "${this.name}"`);
    }
    const contentType = res.headers.get("content-type") || "";
    const text = await res.text();
    if (!text.trim()) return null;
    if (contentType.includes("text/event-stream")) {
      const dataLines = text
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .filter((l) => l && l !== "[DONE]");
      if (dataLines.length === 0) return null;
      return JSON.parse(dataLines[dataLines.length - 1]);
    }
    return JSON.parse(text);
  }

  async request(method, params, timeoutMs = 30_000) {
    const id = this.nextId++;
    const msg = await this.#postJson({ jsonrpc: "2.0", id, method, params }, timeoutMs);
    if (msg?.error) {
      throw new Error(msg.error.message || JSON.stringify(msg.error));
    }
    return msg?.result;
  }

  async callTool(name, args) {
    const res = await this.request("tools/call", { name, arguments: args || {} });
    if (res?.isError) {
      throw new Error(normalizeMcpContent(res) || `Tool "${name}" returned an error.`);
    }
    return normalizeMcpContent(res);
  }

  close() {
    this.status = "closed";
  }
}

export class McpHost {
  constructor({ workspaceRoot, stateDir }) {
    this.workspaceRoot = workspaceRoot;
    this.stateDir = stateDir;
    this.globalConfigPath = path.join(stateDir, "mcp.json");
    this.workspaceConfigPath = path.join(workspaceRoot, ".mcp.json");
    this.connections = new Map();
    this.serverConfigs = {};
  }

  async #readConfigFile(filePath) {
    try {
      const raw = await fs.promises.readFile(filePath, "utf-8");
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed.mcpServers === "object" ? parsed.mcpServers : {};
    } catch {
      return {};
    }
  }

  async loadAndConnect() {
    await this.closeAll();
    const globalServers = await this.#readConfigFile(this.globalConfigPath);
    const workspaceServers = await this.#readConfigFile(this.workspaceConfigPath);
    const merged = { ...globalServers, ...workspaceServers };
    this.serverConfigs = merged;

    const entries = Object.entries(merged);
    await Promise.all(
      entries.map(async ([name, rawCfg]) => {
        const cfg = interpolateEnv(rawCfg || {});
        if (cfg.disabled) {
          this.connections.set(name, {
            name,
            transport: cfg.url ? "http" : "stdio",
            status: "disabled",
            error: null,
            tools: [],
            stderrTail: [],
            close: () => {},
          });
          return;
        }
        const conn = cfg.url
          ? new HttpMcpConnection(name, cfg)
          : new StdioMcpConnection(name, cfg, this.workspaceRoot);
        this.connections.set(name, conn);
        try {
          await conn.connect();
        } catch (err) {
          conn.status = "error";
          conn.error = err instanceof Error ? err.message : String(err);
        }
      }),
    );
  }

  getServersStatus() {
    const list = [
      {
        name: "forge-workspace",
        transport: "builtin",
        status: "connected",
        toolsCount: BUILTIN_WORKSPACE_TOOLS.length,
        tools: BUILTIN_WORKSPACE_TOOLS,
        error: null,
        stderrTail: [],
      },
    ];
    for (const [name, conn] of this.connections.entries()) {
      list.push({
        name,
        transport: conn.transport,
        status: conn.status,
        toolsCount: conn.tools.length,
        tools: conn.tools.map((t) => ({
          ...t,
          namespacedName: `${name}__${t.name}`,
        })),
        error: conn.error,
        stderrTail: conn.stderrTail || [],
      });
    }
    return list;
  }

  listAllTools() {
    const tools = [...BUILTIN_WORKSPACE_TOOLS];
    for (const [serverName, conn] of this.connections.entries()) {
      if (conn.status !== "connected") continue;
      for (const t of conn.tools) {
        tools.push({
          name: `${serverName}__${t.name}`,
          description: `[${serverName}] ${t.description || t.name}`,
          inputSchema: t.inputSchema || { type: "object", properties: {} },
        });
      }
    }
    return tools;
  }

  async callTool(namespacedName, args = {}) {
    if (BUILTIN_WORKSPACE_TOOLS.some((t) => t.name === namespacedName)) {
      return executeBuiltinTool(this.workspaceRoot, namespacedName, args);
    }
    const sepIdx = namespacedName.indexOf("__");
    if (sepIdx > 0) {
      const serverName = namespacedName.slice(0, sepIdx);
      const toolName = namespacedName.slice(sepIdx + 2);
      const conn = this.connections.get(serverName);
      if (!conn) throw new Error(`MCP server "${serverName}" is not configured.`);
      if (conn.status !== "connected") {
        throw new Error(`MCP server "${serverName}" is ${conn.status}: ${conn.error || "unavailable"}`);
      }
      return conn.callTool(toolName, args);
    }
    // Fallback: match unqualified tool name if unique
    for (const conn of this.connections.values()) {
      if (conn.status === "connected" && conn.tools.some((t) => t.name === namespacedName)) {
        return conn.callTool(namespacedName, args);
      }
    }
    throw new Error(`Unknown MCP tool: ${namespacedName}`);
  }

  async saveServerConfig(name, serverConfig, scope = "workspace") {
    const targetPath = scope === "global" ? this.globalConfigPath : this.workspaceConfigPath;
    await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
    let doc = { mcpServers: {} };
    try {
      const existing = JSON.parse(await fs.promises.readFile(targetPath, "utf-8"));
      if (existing && typeof existing === "object") doc = existing;
      if (!doc.mcpServers || typeof doc.mcpServers !== "object") doc.mcpServers = {};
    } catch {
      // New config file
    }
    doc.mcpServers[name] = serverConfig;
    await fs.promises.writeFile(targetPath, JSON.stringify(doc, null, 2) + "\n", "utf-8");
    await this.loadAndConnect();
  }

  async toggleServer(name, disabled) {
    const targetPath =
      name in (await this.#readConfigFile(this.workspaceConfigPath))
        ? this.workspaceConfigPath
        : this.globalConfigPath;
    const servers = await this.#readConfigFile(targetPath);
    if (!servers[name]) throw new Error(`MCP server "${name}" not found in config.`);
    servers[name] = { ...servers[name], disabled: Boolean(disabled) };
    await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.promises.writeFile(
      targetPath,
      JSON.stringify({ mcpServers: servers }, null, 2) + "\n",
      "utf-8",
    );
    await this.loadAndConnect();
  }

  async closeAll() {
    for (const conn of this.connections.values()) {
      try {
        conn.close();
      } catch {
        // Ignore cleanup errors
      }
    }
    this.connections.clear();
  }
}
