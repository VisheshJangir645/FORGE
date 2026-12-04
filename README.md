# FORGE

A modular, local-first, multi-provider AI coding assistant workspace featuring an autonomous builder loop, Model Context Protocol (MCP) host, desktop app, VS Code extension, and Python/Streamlit interface.

## Components

1. **FORGE Web UI (`frontend/app/`)**: TanStack Start + React 19 + Tailwind CSS v4 + Cloudflare Workers app supporting Ollama, OpenAI-compatible APIs, and Google Gemini. Includes:
   - **Autonomous Builder & Approval Modes**: `ask`, `auto-edits`, and `autonomous` modes with inline diff/command `ApprovalCard`, loop detection, and tool history compaction (`useAutonomousRunner`).
   - **Workspace & Context**: Local browser workspace (`showDirectoryPicker`), bridge-backed on-disk workspace, file tree viewer, `@` file mentions (`MentionMenu`), and token/character-budgeted context inspector.
   - **Developer UX**: `ModelPicker`, `ToolTimeline`, `CommandPalette` (`Ctrl/Cmd+K`), `FileViewerModal` with line diff preview, `ToastStack`, and streaming Markdown/code-card rendering.
2. **Local Bridge & MCP Host (`bridge/`)**: Node.js HTTP server (`bridge/server.mjs`) and MCP host (`bridge/mcpHost.mjs`) providing:
   - Built-in workspace tools (`git_status`, `read_workspace_file`, `list_workspace_dir`, `search_workspace_files`, `write_workspace_file`, `edit_workspace_file`, `delete_workspace_file`, `run_workspace_command`).
   - External stdio & HTTP MCP server management via `.mcp.json` / `~/.code-assistant/mcp.json` and JSON-RPC 2.0 `/mcp`.
   - Dynamic Ollama discovery/proxy (`/api/ollama/discover`, `/api/tags`, `/api/chat`) and `/generate` streaming endpoint.
3. **Desktop App (`src-tauri/`)**: Tauri v2 Windows desktop shell bundling the FORGE UI and compiled `bridge` sidecar.
4. **VS Code Extension (`vscode-extension/`)**: Native editor extension supporting `auto` (bridge + Ollama fallback), `bridge`, `ollama`, and `openai-compatible` providers, with live-streaming Diff Preview, `Explain`, `Refactor`, `Fix Diagnostics`, and custom prompt presets.
5. **Python / Streamlit Backend (`app.py`, `core/`)**: Configurable LangChain + Gemini Streamlit chat interface with dynamic model/temperature/preset controls and character-budgeted history trimming.
6. **Unified Test Suite (`tests/`)**:
   - `tests/frontend/` — Bun unit tests for streaming, autonomous runner, workspace context, conversations, presets, and UI helpers.
   - `tests/integration/` — Cross-component cohesion, concurrency, UTF-8 chunking, and autonomous builder end-to-end tests.
   - `tests/bridge/` — Node built-in tests (`node --test`) for bridge endpoints, MCP JSON-RPC 2.0, CORS, auth token, and workspace tools.
   - `tests/extension/` — Node built-in tests (`node --test`) for VS Code extension NDJSON/SSE parsing, fence stripping, bounded cursor context, and HTTP streaming.
   - `tests/python/` — Python `unittest` suite for `core/memory.py` and `core/agent.py`.
   - `tests/mocks/` — Dynamic mock LLM & stdio MCP servers (`tests/mocks/mock-ollama.js`, `tests/mocks/mock-mcp-stdio.mjs`).

## Quick Commands

```bash
# Clone the repository
git clone https://github.com/VisheshJangir645/FORGE.git
cd FORGE

# Run all JS/TS tests (frontend, integration, VS Code extension, bridge)
bun run test

# Run Python unit tests
bun run test:python

# Start the local bridge & MCP host
bun run bridge

# Run FORGE frontend dev server
cd frontend/app && bun run dev

# Run FORGE Tauri desktop app in dev mode
bun run desktop:dev

# Compile VS Code extension
cd vscode-extension && npm run compile

# Run Python Streamlit UI
streamlit run app.py
```
