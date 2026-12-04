import type { WorkspaceFile } from "../types/forge";

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema?: {
    type: string;
    properties?: Record<string, { type?: string; description?: string }>;
    required?: string[];
  };
  parameters?: Record<string, string>;
}

export interface McpServerStatusItem {
  name: string;
  transport: "builtin" | "stdio" | "http" | "in-browser";
  status: "connected" | "connecting" | "error" | "disabled" | "disconnected" | "in-browser";
  toolsCount: number;
  tools: Array<McpToolDefinition & { namespacedName?: string }>;
  error: string | null;
  stderrTail?: string[];
}

export interface ParsedToolCall {
  id?: string;
  name: string;
  arguments: Record<string, unknown>;
}

export const WORKSPACE_FS_TOOLS: McpToolDefinition[] = [
  {
    name: "workspace_list_files",
    description: "List all files loaded in the browser workspace.",
    inputSchema: { type: "object", properties: {} },
    parameters: {},
  },
  {
    name: "workspace_read_file",
    description: "Read the content of a file in the browser workspace by exact path.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string", description: "Exact file path in workspace" } },
      required: ["path"],
    },
    parameters: { path: "string" },
  },
  {
    name: "workspace_search_files",
    description: "Search loaded workspace files for a substring query (case-insensitive).",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string", description: "Substring to search for" } },
      required: ["query"],
    },
    parameters: { query: "string" },
  },
];

export function executeWorkspaceTool(
  name: string,
  args: Record<string, unknown>,
  files: WorkspaceFile[],
): string {
  if (name === "workspace_list_files") {
    if (files.length === 0) return "(no files loaded in workspace)";
    return files.map((f) => `${f.path} (${f.size} bytes)`).join("\n");
  }
  if (name === "workspace_read_file") {
    const targetPath = String(args.path || "").trim();
    const file = files.find((f) => f.path === targetPath);
    if (!file) return `File not found in loaded workspace: ${targetPath}`;
    return file.content.slice(0, 16000);
  }
  if (name === "workspace_search_files") {
    const query = String(args.query || "")
      .trim()
      .toLowerCase();
    if (!query) return "Missing search query.";
    const hits: string[] = [];
    for (const f of files) {
      const lines = f.content.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(query)) {
          hits.push(`${f.path}:${i + 1}: ${lines[i].trim()}`);
          if (hits.length >= 40) break;
        }
      }
      if (hits.length >= 40) break;
    }
    return hits.length > 0 ? hits.join("\n") : `No matches for "${query}".`;
  }
  throw new Error(`Unknown workspace tool: ${name}`);
}

let rpcSeq = 1;

function bridgeHeaders(bridgeToken?: string): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (bridgeToken && bridgeToken.trim()) {
    headers["X-Forge-Token"] = bridgeToken.trim();
  }
  return headers;
}

export async function mcpRpcCall<T = unknown>(
  proxyUrl: string,
  method: string,
  params: Record<string, unknown> = {},
  signal?: AbortSignal,
  bridgeToken?: string,
): Promise<T> {
  const cleanUrl = proxyUrl.trim().replace(/\/$/, "");
  if (!cleanUrl) throw new Error("MCP bridge URL is not configured.");
  const res = await fetch(`${cleanUrl}/mcp`, {
    method: "POST",
    headers: bridgeHeaders(bridgeToken),
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcSeq++, method, params }),
    signal,
  });
  if (!res.ok) {
    throw new Error(`MCP JSON-RPC HTTP ${res.status}`);
  }
  const data = (await res.json()) as { result?: T; error?: { code?: number; message?: string } };
  if (data.error) {
    throw new Error(data.error.message || `JSON-RPC error ${data.error.code ?? ""}`);
  }
  return data.result as T;
}

export async function fetchMcpTools(
  proxyUrl: string,
  signal?: AbortSignal,
  bridgeToken?: string,
): Promise<McpToolDefinition[]> {
  const cleanUrl = proxyUrl.trim().replace(/\/$/, "");
  if (!cleanUrl) return [];
  const result = await mcpRpcCall<{ tools?: McpToolDefinition[] }>(
    cleanUrl,
    "tools/list",
    {},
    signal,
    bridgeToken,
  );
  return Array.isArray(result?.tools) ? result.tools : [];
}

export async function callMcpTool(
  proxyUrl: string,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
  bridgeToken?: string,
): Promise<string> {
  const result = await mcpRpcCall<{
    content?: Array<{ type?: string; text?: string }>;
    isError?: boolean;
  }>(proxyUrl, "tools/call", { name, arguments: args }, signal, bridgeToken);
  const text = Array.isArray(result?.content)
    ? result.content.map((c) => c.text ?? "").join("\n")
    : "";
  if (result?.isError) {
    throw new Error(text || `Tool "${name}" failed.`);
  }
  return text;
}

export interface BridgeFileMetadata {
  path: string;
  size: number;
  mtimeMs: number;
}

export async function fetchBridgeWorkspaceRoot(
  proxyUrl: string,
  signal?: AbortSignal,
): Promise<string> {
  const cleanUrl = proxyUrl.trim().replace(/\/$/, "");
  if (!cleanUrl) throw new Error("Bridge URL is not configured.");
  const res = await fetch(`${cleanUrl}/workspace/root`, { signal });
  if (!res.ok) throw new Error(`Workspace root HTTP ${res.status}`);
  const data = (await res.json()) as { root?: string };
  return data.root || "";
}

export async function setBridgeWorkspaceRoot(
  proxyUrl: string,
  targetPath: string,
  createIfMissing = false,
  bridgeToken?: string,
  signal?: AbortSignal,
): Promise<{ root: string; servers?: McpServerStatusItem[] }> {
  const cleanUrl = proxyUrl.trim().replace(/\/$/, "");
  if (!cleanUrl) throw new Error("Bridge URL is not configured.");
  const res = await fetch(`${cleanUrl}/workspace/root`, {
    method: "POST",
    headers: bridgeHeaders(bridgeToken),
    body: JSON.stringify({ path: targetPath, createIfMissing }),
    signal,
  });
  const data = (await res.json()) as {
    root?: string;
    servers?: McpServerStatusItem[];
    error?: string;
  };
  if (!res.ok || data.error) {
    throw new Error(data.error || `Set workspace failed HTTP ${res.status}`);
  }
  return { root: data.root || targetPath, servers: data.servers };
}

export async function fetchBridgeWorkspaceFiles(
  proxyUrl: string,
  signal?: AbortSignal,
): Promise<{ root: string; files: BridgeFileMetadata[] }> {
  const cleanUrl = proxyUrl.trim().replace(/\/$/, "");
  if (!cleanUrl) return { root: "", files: [] };
  const res = await fetch(`${cleanUrl}/workspace/files`, { signal });
  if (!res.ok) throw new Error(`Workspace files HTTP ${res.status}`);
  const data = (await res.json()) as { root?: string; files?: BridgeFileMetadata[] };
  return {
    root: data.root || "",
    files: Array.isArray(data.files) ? data.files : [],
  };
}

export async function fetchBridgeWorkspaceFile(
  proxyUrl: string,
  relPath: string,
  signal?: AbortSignal,
): Promise<{ path: string; size: number; content: string }> {
  const cleanUrl = proxyUrl.trim().replace(/\/$/, "");
  if (!cleanUrl) throw new Error("Bridge URL is not configured.");
  const res = await fetch(`${cleanUrl}/workspace/file?path=${encodeURIComponent(relPath)}`, {
    signal,
  });
  const data = (await res.json()) as {
    path?: string;
    size?: number;
    content?: string;
    error?: string;
  };
  if (!res.ok || data.error) {
    throw new Error(data.error || `Read workspace file HTTP ${res.status}`);
  }
  return {
    path: data.path || relPath,
    size: data.size ?? 0,
    content: data.content ?? "",
  };
}

export async function fetchMcpServers(
  proxyUrl: string,
  signal?: AbortSignal,
): Promise<McpServerStatusItem[]> {
  const cleanUrl = proxyUrl.trim().replace(/\/$/, "");
  if (!cleanUrl) return [];
  const res = await fetch(`${cleanUrl}/mcp/servers`, { signal });
  if (!res.ok) throw new Error(`MCP servers HTTP ${res.status}`);
  const data = (await res.json()) as { servers?: McpServerStatusItem[] };
  return Array.isArray(data.servers) ? data.servers : [];
}

export async function reloadMcpServers(proxyUrl: string): Promise<McpServerStatusItem[]> {
  const cleanUrl = proxyUrl.trim().replace(/\/$/, "");
  const res = await fetch(`${cleanUrl}/mcp/servers/reload`, { method: "POST" });
  if (!res.ok) throw new Error(`Reload failed HTTP ${res.status}`);
  const data = (await res.json()) as { servers?: McpServerStatusItem[] };
  return Array.isArray(data.servers) ? data.servers : [];
}

export async function toggleMcpServer(
  proxyUrl: string,
  name: string,
  disabled: boolean,
): Promise<McpServerStatusItem[]> {
  const cleanUrl = proxyUrl.trim().replace(/\/$/, "");
  const res = await fetch(`${cleanUrl}/mcp/servers/toggle`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, disabled }),
  });
  const data = (await res.json()) as { servers?: McpServerStatusItem[]; error?: string };
  if (!res.ok || data.error) throw new Error(data.error || `Toggle failed HTTP ${res.status}`);
  return Array.isArray(data.servers) ? data.servers : [];
}

export async function addMcpServer(
  proxyUrl: string,
  name: string,
  config: Record<string, unknown>,
  scope: "workspace" | "global" = "workspace",
): Promise<McpServerStatusItem[]> {
  const cleanUrl = proxyUrl.trim().replace(/\/$/, "");
  const res = await fetch(`${cleanUrl}/mcp/servers/add`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, config, scope }),
  });
  const data = (await res.json()) as { servers?: McpServerStatusItem[]; error?: string };
  if (!res.ok || data.error) throw new Error(data.error || `Add server failed HTTP ${res.status}`);
  return Array.isArray(data.servers) ? data.servers : [];
}

export function formatToolsPrompt(
  tools: McpToolDefinition[],
  includeXmlInstructions = true,
): string {
  if (tools.length === 0) return "";
  if (!includeXmlInstructions) {
    const names = tools.map((t) => `${t.name}: ${t.description}`).join("\n");
    return `Available Tools:\n${names}`;
  }
  const list = tools
    .map(
      (t) =>
        `- ${t.name}(${JSON.stringify(t.inputSchema?.properties ?? t.parameters ?? {})}): ${t.description}`,
    )
    .join("\n");
  return (
    `Available Tools (only emit a tool call if you need information not already in context):\n${list}\n` +
    `To call a tool, respond ONLY with:\n<tool_call>{"name":"tool_name","arguments":{...}}</tool_call>`
  );
}

export function parseToolCalls(text: string): ParsedToolCall[] {
  const results: ParsedToolCall[] = [];
  const regex = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    try {
      const parsed = JSON.parse(match[1]) as { name?: unknown; arguments?: unknown };
      if (typeof parsed.name === "string" && parsed.name.trim()) {
        results.push({
          name: parsed.name.trim(),
          arguments:
            parsed.arguments && typeof parsed.arguments === "object"
              ? (parsed.arguments as Record<string, unknown>)
              : {},
        });
      }
    } catch {
      // Skip malformed block
    }
  }
  return results;
}

export function parseToolCall(text: string): ParsedToolCall | null {
  return parseToolCalls(text)[0] ?? null;
}
