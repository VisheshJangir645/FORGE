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

const MAX_EXEC_OUTPUT_BYTES = 16 * 1024;
const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "dist-desktop",
  "target",
  "__pycache__",
  ".next",
  ".turbo",
  ".venv",
  "venv",
]);

function capTailUtf8(text, maxBytes = MAX_EXEC_OUTPUT_BYTES) {
  const buf = Buffer.from(text, "utf-8");
  if (buf.length <= maxBytes) return text;
  return `...[truncated ${buf.length - maxBytes} bytes]...\n` + buf.subarray(buf.length - maxBytes).toString("utf-8");
}

function isSystemOrRootDir(resolvedPath) {
  const parsed = path.parse(resolvedPath);
  if (parsed.root === resolvedPath) return true;
  if (process.platform === "win32") {
    const lower = resolvedPath.toLowerCase().replace(/\\+$/, "");
    const sysRoots = [
      process.env.WINDIR,
      process.env.SystemRoot,
      process.env.ProgramFiles,
      process.env["ProgramFiles(x86)"],
      "c:\\windows",
      "c:\\program files",
      "c:\\program files (x86)",
    ]
      .filter(Boolean)
      .map((p) => path.resolve(p).toLowerCase().replace(/\\+$/, ""));
    return sysRoots.includes(lower);
  }
  const posixBlocked = new Set(["/", "/bin", "/sbin", "/usr", "/etc", "/var", "/sys", "/proc", "/dev", "/System", "/Library"]);
  return posixBlocked.has(resolvedPath.replace(/\/+$/, "") || "/");
}

export function validateWorkspaceRootPath(dirPath) {
  const raw = String(dirPath || "").trim();
  if (!raw) throw new Error("Workspace path is required.");
  const resolved = path.resolve(raw);
  if (isSystemOrRootDir(resolved)) {
    throw new Error(`Refusing to use filesystem root or system directory as workspace: ${resolved}`);
  }
  return resolved;
}

export async function resolveSafePath(rootDir, relPath) {
  const resolvedRoot = path.resolve(rootDir);
  const realRoot = await fs.promises.realpath(resolvedRoot).catch(() => resolvedRoot);
  const candidate = path.resolve(realRoot, relPath || ".");

  const normRoot = process.platform === "win32" ? realRoot.toLowerCase() : realRoot;
  const normCandidate = process.platform === "win32" ? candidate.toLowerCase() : candidate;
  if (normCandidate !== normRoot && !normCandidate.startsWith(normRoot + path.sep)) {
    throw new Error("Path escapes workspace root.");
  }

  // Verify realpath of the target or nearest existing ancestor to block symlink/junction escapes
  let probe = candidate;
  while (true) {
    try {
      const realProbe = await fs.promises.realpath(probe);
      const normProbe = process.platform === "win32" ? realProbe.toLowerCase() : realProbe;
      if (normProbe !== normRoot && !normProbe.startsWith(normRoot + path.sep)) {
        throw new Error("Path escapes workspace root via symlink.");
      }
      break;
    } catch (err) {
      if (err && typeof err === "object" && err.code === "ENOENT") {
        const parent = path.dirname(probe);
        if (parent === probe) break;
        probe = parent;
        continue;
      }
      throw err;
    }
  }
  return candidate;
}

function globToRegex(globPattern) {
  const escaped = globPattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "___GLOBSTAR___")
    .replace(/\*/g, "[^/]*")
    .replace(/___GLOBSTAR___/g, ".*")
    .replace(/\?/g, "[^/]");
  return new RegExp(`^${escaped}$`, "i");
}

export async function listWorkspaceFilesMetadata(workspaceRoot, { limit = 200 } = {}) {
  const realRoot = await fs.promises.realpath(path.resolve(workspaceRoot));
  const results = [];

  async function walk(currentDir) {
    if (results.length >= limit) return;
    let entries;
    try {
      entries = await fs.promises.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (results.length >= limit) break;
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        await walk(path.join(currentDir, entry.name));
      } else if (entry.isFile()) {
        const fullPath = path.join(currentDir, entry.name);
        try {
          const stat = await fs.promises.stat(fullPath);
          const rel = path.relative(realRoot, fullPath).split(path.sep).join("/");
          results.push({ path: rel, size: stat.size, mtimeMs: stat.mtimeMs });
        } catch {
          // Skip unreadable files
        }
      }
    }
  }

  await walk(realRoot);
  return results;
}

function killProcessTree(child) {
  if (!child || !child.pid) return;
  try {
    if (process.platform === "win32") {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
    } else {
      process.kill(-child.pid, "SIGKILL");
    }
  } catch {
    try {
      child.kill("SIGKILL");
    } catch {
      // Already exited
    }
  }
}

export const BUILTIN_WORKSPACE_TOOLS = [
  {
    name: "git_status",
    risk: "read",
    description: "Show short git status for the local workspace.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "read_workspace_file",
    risk: "read",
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
    risk: "read",
    description: "List entries in a workspace directory.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative directory path (defaults to workspace root)." },
      },
    },
  },
  {
    name: "search_workspace_files",
    risk: "read",
    description: "Search UTF-8 workspace files for a substring query, optionally filtered by glob.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Case-insensitive substring to search for." },
        glob: { type: "string", description: "Optional glob filter (e.g. '*.ts' or 'src/**')." },
      },
      required: ["query"],
    },
  },
  {
    name: "write_workspace_file",
    risk: "write",
    description: "Create or overwrite a UTF-8 file in the workspace (creates parent directories automatically).",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative file path inside the workspace." },
        content: { type: "string", description: "Full UTF-8 file content to write." },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "edit_workspace_file",
    risk: "write",
    description: "Perform deterministic search-and-replace in an existing workspace file.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative file path inside the workspace." },
        target: { type: "string", description: "Exact existing text block to replace." },
        replacement: { type: "string", description: "Replacement text." },
        replaceAll: { type: "boolean", description: "Replace all occurrences instead of requiring a unique match." },
      },
      required: ["path", "target", "replacement"],
    },
  },
  {
    name: "delete_workspace_file",
    risk: "write",
    description: "Delete a file inside the workspace by relative path.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative file path inside the workspace." },
      },
      required: ["path"],
    },
  },
  {
    name: "run_workspace_command",
    risk: "exec",
    description: "Run a non-interactive build, install, lint, or test command inside the workspace.",
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", description: "Shell command to execute (must terminate; no blocking dev servers)." },
        cwd: { type: "string", description: "Optional relative working directory inside the workspace." },
        timeoutMs: { type: "number", description: "Timeout in milliseconds (default 60000, max 300000)." },
      },
      required: ["command"],
    },
  },
];

async function executeBuiltinTool(workspaceRoot, name, args = {}, signal) {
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
    const filePath = await resolveSafePath(workspaceRoot, String(args.path || ""));
    const content = await fs.promises.readFile(filePath, "utf-8");
    return content.slice(0, 24000);
  }
  if (name === "list_workspace_dir") {
    const dirPath = await resolveSafePath(workspaceRoot, String(args.path || "."));
    const entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    return entries
      .slice(0, 200)
      .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
      .join("\n");
  }
  if (name === "search_workspace_files") {
    const query = String(args.query || "").trim().toLowerCase();
    if (!query) throw new Error("Search query is required.");
    const globStr = typeof args.glob === "string" ? args.glob.trim() : "";
    const globRegex = globStr ? globToRegex(globStr.includes("/") ? globStr : `**/${globStr}`) : null;
    const files = await listWorkspaceFilesMetadata(workspaceRoot, { limit: 500 });
    const hits = [];
    for (const f of files) {
      if (f.size > 1024 * 1024) continue;
      if (globRegex && !globRegex.test(f.path) && !globRegex.test(path.posix.basename(f.path))) {
        continue;
      }
      const fullPath = await resolveSafePath(workspaceRoot, f.path);
      let content;
      try {
        content = await fs.promises.readFile(fullPath, "utf-8");
      } catch {
        continue;
      }
      if (content.includes("\0")) continue;
      const lines = content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(query)) {
          hits.push(`${f.path}:${i + 1}: ${lines[i].trim()}`);
          if (hits.length >= 60) break;
        }
      }
      if (hits.length >= 60) break;
    }
    return hits.length > 0 ? hits.join("\n") : `No matches for "${query}".`;
  }
  if (name === "write_workspace_file") {
    const relPath = String(args.path || "").trim();
    if (!relPath) throw new Error("File path is required.");
    const content = typeof args.content === "string" ? args.content : String(args.content ?? "");
    const filePath = await resolveSafePath(workspaceRoot, relPath);
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    await fs.promises.writeFile(filePath, content, "utf-8");
    const bytes = Buffer.byteLength(content, "utf-8");
    const lines = content === "" ? 0 : content.split(/\r?\n/).length;
    return JSON.stringify({ ok: true, path: relPath, bytes, lines });
  }
  if (name === "edit_workspace_file") {
    const relPath = String(args.path || "").trim();
    if (!relPath) throw new Error("File path is required.");
    const target = typeof args.target === "string" ? args.target : "";
    const replacement = typeof args.replacement === "string" ? args.replacement : "";
    if (!target) throw new Error("Target string is required.");
    const replaceAll = Boolean(args.replaceAll);
    const previewOnly = Boolean(args.preview);

    const filePath = await resolveSafePath(workspaceRoot, relPath);
    const original = await fs.promises.readFile(filePath, "utf-8");

    let working = original;
    let normTarget = target;
    let normReplacement = replacement;
    let usedCrlfNormalization = false;

    if (!original.includes(target)) {
      const lfContent = original.replace(/\r\n/g, "\n");
      const lfTarget = target.replace(/\r\n/g, "\n");
      if (lfContent.includes(lfTarget)) {
        working = lfContent;
        normTarget = lfTarget;
        normReplacement = replacement.replace(/\r\n/g, "\n");
        usedCrlfNormalization = original.includes("\r\n");
      }
    }

    const occurrences = working.split(normTarget).length - 1;
    if (occurrences === 0) {
      throw new Error(`Target string not found in ${relPath}.`);
    }
    if (occurrences > 1 && !replaceAll) {
      throw new Error(
        `Target string matched ${occurrences} times in ${relPath}; provide more context or set replaceAll: true.`,
      );
    }

    let updated = replaceAll
      ? working.split(normTarget).join(normReplacement)
      : working.replace(normTarget, () => normReplacement);

    if (usedCrlfNormalization) {
      updated = updated.replace(/\n/g, "\r\n");
    }

    if (previewOnly) {
      return JSON.stringify({
        preview: true,
        path: relPath,
        before: original,
        after: updated,
        replacements: replaceAll ? occurrences : 1,
      });
    }

    await fs.promises.writeFile(filePath, updated, "utf-8");
    return JSON.stringify({
      ok: true,
      path: relPath,
      replacements: replaceAll ? occurrences : 1,
      bytes: Buffer.byteLength(updated, "utf-8"),
    });
  }
  if (name === "delete_workspace_file") {
    const relPath = String(args.path || "").trim();
    if (!relPath || relPath === ".") throw new Error("File path is required.");
    const filePath = await resolveSafePath(workspaceRoot, relPath);
    const realRoot = await fs.promises.realpath(path.resolve(workspaceRoot));
    if (path.resolve(filePath) === path.resolve(realRoot)) {
      throw new Error("Cannot delete workspace root.");
    }
    await fs.promises.unlink(filePath);
    return JSON.stringify({ ok: true, deleted: relPath });
  }
  if (name === "run_workspace_command") {
    const command = String(args.command || "").trim();
    if (!command) throw new Error("Command is required.");
    const resolvedCwd = await resolveSafePath(workspaceRoot, String(args.cwd || "."));
    const rawTimeout = typeof args.timeoutMs === "number" ? args.timeoutMs : 60_000;
    const timeoutMs = Math.max(1_000, Math.min(300_000, Math.floor(rawTimeout)));

    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error("Command aborted before execution."));
        return;
      }

      const child = spawn(command, {
        cwd: resolvedCwd,
        shell: true,
        detached: process.platform !== "win32",
        windowsHide: true,
        env: {
          ...process.env,
          CI: "true",
          GIT_TERMINAL_PROMPT: "0",
          PIP_NO_INPUT: "1",
          NPM_CONFIG_YES: "true",
          NO_COLOR: "1",
          FORCE_COLOR: "0",
        },
      });

      let stdout = "";
      let stderr = "";
      let timedOut = false;
      let aborted = false;
      let settled = false;

      child.stdout?.setEncoding("utf-8");
      child.stdout?.on("data", (chunk) => {
        stdout += chunk;
        if (stdout.length > MAX_EXEC_OUTPUT_BYTES * 4) {
          stdout = capTailUtf8(stdout);
        }
      });

      child.stderr?.setEncoding("utf-8");
      child.stderr?.on("data", (chunk) => {
        stderr += chunk;
        if (stderr.length > MAX_EXEC_OUTPUT_BYTES * 4) {
          stderr = capTailUtf8(stderr);
        }
      });

      const onAbort = () => {
        aborted = true;
        killProcessTree(child);
      };
      signal?.addEventListener("abort", onAbort, { once: true });

      const timer = setTimeout(() => {
        timedOut = true;
        killProcessTree(child);
      }, timeoutMs);

      const finish = (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        resolve(
          JSON.stringify({
            exitCode: code ?? (timedOut || aborted ? -1 : 0),
            timedOut,
            aborted,
            stdout: capTailUtf8(stdout),
            stderr: capTailUtf8(stderr),
          }),
        );
      };

      child.on("error", (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        reject(err);
      });
      child.on("close", (code) => finish(code));
    });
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
    this.workspaceRoot = path.resolve(workspaceRoot);
    this.stateDir = stateDir;
    this.globalConfigPath = path.join(stateDir, "mcp.json");
    this.workspaceConfigPath = path.join(this.workspaceRoot, ".mcp.json");
    this.connections = new Map();
    this.serverConfigs = {};
  }

  async setWorkspaceRoot(dirPath, { createIfMissing = false } = {}) {
    const resolved = validateWorkspaceRootPath(dirPath);
    if (createIfMissing) {
      await fs.promises.mkdir(resolved, { recursive: true });
    }
    const stat = await fs.promises.stat(resolved).catch(() => null);
    if (!stat || !stat.isDirectory()) {
      throw new Error(`Workspace directory does not exist: ${resolved}`);
    }
    const realRoot = await fs.promises.realpath(resolved);
    this.workspaceRoot = realRoot;
    this.workspaceConfigPath = path.join(realRoot, ".mcp.json");
    await this.loadAndConnect();
    return realRoot;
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
    const tools = BUILTIN_WORKSPACE_TOOLS.map(({ name, description, inputSchema }) => ({
      name,
      description,
      inputSchema,
    }));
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

  async callTool(namespacedName, args = {}, signal) {
    if (BUILTIN_WORKSPACE_TOOLS.some((t) => t.name === namespacedName)) {
      return executeBuiltinTool(this.workspaceRoot, namespacedName, args, signal);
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
