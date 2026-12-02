# FORGE

A modular, multi-provider AI coding assistant workspace featuring:

1. **FORGE Web UI (`frontend/app/`)**: TanStack Start + React 19 + Tailwind CSS v4 + Cloudflare Workers app supporting Ollama, OpenAI-compatible APIs, and Google Gemini, with local workspace loading (`showDirectoryPicker`), Markdown/code-card rendering, sub-agent presets, and `Ctrl/Cmd+K` command palette.
2. **VS Code Extension (`vscode-extension/`)**: Native editor extension supporting `auto` (bridge + Ollama fallback), `bridge`, `ollama`, and `openai-compatible` providers, with live-streaming Diff Preview, `Explain`, `Refactor`, `Fix Diagnostics`, and custom prompt workflows.
3. **Python / Streamlit Backend (`app.py`, `core/`)**: Configurable LangChain + Gemini Streamlit chat interface with dynamic model/temperature/preset controls and character-budgeted history trimming.
4. **Unified Test Suite (`tests/`)**:
   - `tests/frontend/` — Bun unit & HTTP integration tests for FORGE streaming, workspace context budgeting, conversation helpers, and agent presets.
   - `tests/extension/` — Node built-in test runner (`node --test`) for VS Code extension NDJSON/SSE parsing, fence stripping, bounded cursor context, and HTTP streaming.
   - `tests/python/` — Python `unittest` suite for `core/memory.py` and `core/agent.py`.
   - `tests/mocks/` — Dynamic mock LLM server (`PORT=11434 node tests/mocks/mock-ollama.js`).

## Quick Commands

```bash
# Run all JS/TS tests (frontend + VS Code extension)
bun run test

# Run frontend dev server
cd frontend/app && bun run dev

# Compile VS Code extension
cd vscode-extension && npm run compile

# Run Python Streamlit UI
streamlit run app.py
```
