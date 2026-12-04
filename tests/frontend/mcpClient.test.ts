import { describe, expect, test } from "bun:test";
import {
  WORKSPACE_FS_TOOLS,
  executeWorkspaceTool,
  formatToolsPrompt,
  parseToolCall,
} from "../../frontend/app/src/lib/mcpClient";
import type { WorkspaceFile } from "../../frontend/app/src/types/forge";

const SAMPLE_FILES: WorkspaceFile[] = [
  { path: "src/index.ts", name: "index.ts", content: "export const hello = 'world';\n", size: 30 },
  { path: "README.md", name: "README.md", content: "# FORGE\nLine two\n", size: 17 },
];

describe("mcpClient workspace tools", () => {
  test("executeWorkspaceTool lists, reads, and searches files", () => {
    const listed = executeWorkspaceTool("workspace_list_files", {}, SAMPLE_FILES);
    expect(listed).toContain("src/index.ts");
    expect(listed).toContain("README.md");

    const read = executeWorkspaceTool("workspace_read_file", { path: "src/index.ts" }, SAMPLE_FILES);
    expect(read).toContain("hello = 'world'");

    const search = executeWorkspaceTool("workspace_search_files", { query: "FORGE" }, SAMPLE_FILES);
    expect(search).toContain("README.md:1: # FORGE");
  });

  test("parseToolCall extracts valid tool_call blocks", () => {
    const raw = '<tool_call>{"name":"workspace_read_file","arguments":{"path":"README.md"}}</tool_call>';
    expect(parseToolCall(raw)).toEqual({
      name: "workspace_read_file",
      arguments: { path: "README.md" },
    });
    expect(parseToolCall("regular markdown reply")).toBeNull();
    expect(formatToolsPrompt(WORKSPACE_FS_TOOLS)).toContain("workspace_search_files");
  });
});

import http from "node:http";
import {
  addMcpServer,
  callMcpTool,
  fetchBridgeWorkspaceFile,
  fetchBridgeWorkspaceFiles,
  fetchBridgeWorkspaceRoot,
  fetchMcpServers,
  fetchMcpTools,
  reloadMcpServers,
  setBridgeWorkspaceRoot,
  toggleMcpServer,
} from "../../frontend/app/src/lib/mcpClient";

describe("mcpClient workspace tools edge cases", () => {
  test("handles empty workspace, missing files, empty/unmatched search, and unknown tools", () => {
    expect(executeWorkspaceTool("workspace_list_files", {}, [])).toBe(
      "(no files loaded in workspace)",
    );
    expect(
      executeWorkspaceTool("workspace_read_file", { path: "missing.ts" }, SAMPLE_FILES),
    ).toContain("File not found");
    expect(executeWorkspaceTool("workspace_search_files", { query: "   " }, SAMPLE_FILES)).toBe(
      "Missing search query.",
    );
    expect(
      executeWorkspaceTool("workspace_search_files", { query: "zzznomatch" }, SAMPLE_FILES),
    ).toContain("No matches");
    expect(() => executeWorkspaceTool("unknown_tool", {}, SAMPLE_FILES)).toThrow(
      "Unknown workspace tool",
    );
  });

  test("formatToolsPrompt supports empty, native-only, and XML-instruction modes", () => {
    expect(formatToolsPrompt([])).toBe("");
    const nativeOnly = formatToolsPrompt(WORKSPACE_FS_TOOLS, false);
    expect(nativeOnly).toContain("Available Tools:");
    expect(nativeOnly).not.toContain("<tool_call>");
    const withXml = formatToolsPrompt(WORKSPACE_FS_TOOLS, true);
    expect(withXml).toContain("<tool_call>");
  });
});

describe("mcpClient JSON-RPC 2.0 & Bridge REST endpoints", () => {
  test("fetchMcpTools, callMcpTool, workspace endpoints, and server management", async () => {
    const seenTokens: Array<string | undefined> = [];
    const server = http.createServer(async (req, res) => {
      seenTokens.push(req.headers["x-forge-token"] as string | undefined);
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const raw = Buffer.concat(chunks).toString("utf-8");
      const body = raw ? JSON.parse(raw) : {};

      if (url.pathname === "/mcp" && req.method === "POST") {
        res.writeHead(200, { "Content-Type": "application/json" });
        if (body.method === "tools/list") {
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: { tools: [{ name: "ping", description: "Ping tool" }] },
            }),
          );
          return;
        }
        if (body.method === "tools/call") {
          if (body.params.name === "fail_tool") {
            res.end(
              JSON.stringify({
                jsonrpc: "2.0",
                id: body.id,
                result: { content: [{ type: "text", text: "boom" }], isError: true },
              }),
            );
            return;
          }
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: { content: [{ type: "text", text: `pong:${body.params.name}` }], isError: false },
            }),
          );
          return;
        }
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            error: { code: -32601, message: "Not found" },
          }),
        );
        return;
      }

      if (url.pathname === "/workspace/root" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ root: "/tmp/demo" }));
        return;
      }
      if (url.pathname === "/workspace/root" && req.method === "POST") {
        if (body.path === "/") {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Refusing filesystem root." }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ root: body.path, servers: [] }));
        return;
      }
      if (url.pathname === "/workspace/files" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ root: "/tmp/demo", files: [{ path: "a.ts", size: 10, mtimeMs: 1 }] }));
        return;
      }
      if (url.pathname === "/workspace/file" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ path: url.searchParams.get("path"), size: 10, content: "const x = 1;" }));
        return;
      }
      if (url.pathname === "/mcp/servers" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ servers: [{ name: "forge-workspace", transport: "builtin", status: "connected", toolsCount: 8, tools: [], error: null }] }));
        return;
      }
      if (
        (url.pathname === "/mcp/servers/reload" ||
          url.pathname === "/mcp/servers/toggle" ||
          url.pathname === "/mcp/servers/add") &&
        req.method === "POST"
      ) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ servers: [{ name: body.name || "forge-workspace", transport: "builtin", status: body.disabled ? "disabled" : "connected", toolsCount: 1, tools: [], error: null }] }));
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    const url = `http://127.0.0.1:${port}`;

    try {
      const tools = await fetchMcpTools(url);
      expect(tools.map((t) => t.name)).toEqual(["ping"]);
      const out = await callMcpTool(url, "ping", {}, undefined, "tok-123");
      expect(out).toBe("pong:ping");
      expect(seenTokens).toContain("tok-123");
      await expect(callMcpTool(url, "fail_tool", {})).rejects.toThrow("boom");

      expect(await fetchBridgeWorkspaceRoot(url)).toBe("/tmp/demo");
      const switched = await setBridgeWorkspaceRoot(url, "/tmp/next", true, "tok-123");
      expect(switched.root).toBe("/tmp/next");
      await expect(setBridgeWorkspaceRoot(url, "/")).rejects.toThrow("Refusing filesystem root");

      const files = await fetchBridgeWorkspaceFiles(url);
      expect(files.files[0].path).toBe("a.ts");
      const file = await fetchBridgeWorkspaceFile(url, "a.ts");
      expect(file.content).toBe("const x = 1;");

      expect((await fetchMcpServers(url))[0].name).toBe("forge-workspace");
      expect((await reloadMcpServers(url)).length).toBe(1);
      expect((await toggleMcpServer(url, "custom", true))[0].status).toBe("disabled");
      expect((await addMcpServer(url, "added", { url: "http://127.0.0.1:9999" }))[0].name).toBe("added");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
