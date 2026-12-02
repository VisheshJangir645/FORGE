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
import { callMcpTool, fetchMcpTools } from "../../frontend/app/src/lib/mcpClient";

describe("mcpClient JSON-RPC 2.0", () => {
  test("fetchMcpTools and callMcpTool speak JSON-RPC 2.0 /mcp", async () => {
    const server = http.createServer(async (req, res) => {
      if (req.url !== "/mcp" || req.method !== "POST") {
        res.writeHead(404);
        res.end();
        return;
      }
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf-8"));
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
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: { content: [{ type: "text", text: `pong:${body.params.name}` }], isError: false },
          }),
        );
        return;
      }
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "Not found" } }));
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    const url = `http://127.0.0.1:${port}`;

    try {
      const tools = await fetchMcpTools(url);
      expect(tools.map((t) => t.name)).toEqual(["ping"]);
      const out = await callMcpTool(url, "ping", {});
      expect(out).toBe("pong:ping");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
