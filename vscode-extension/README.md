# FORGE VS Code Extension

This is the companion VS Code extension for **FORGE**, supporting the local FORGE Bridge, Ollama, and OpenAI-compatible providers.

## Setup Instructions

By default (`assistant.provider: "auto"`), the extension tries the **FORGE Desktop / Bridge** server first (auto-discovered from `~/.forge/server.json`, default port `4571`) and falls back to **Ollama** (`localhost:11434`). You can also pin `assistant.provider` to `bridge`, `ollama`, or `openai-compatible`.

## Configuration

- `assistant.provider`: Provider mode (`auto`, `bridge`, `ollama`, `openai-compatible`)
- `assistant.serverPort`: Port number of the local bridge server (auto-discovered from `~/.forge/server.json` if unchanged, default `4571`)

## Usage

1. Open a file in VS Code.
2. Select text you want to replace, or place your cursor where you want to insert code.
3. Press `Ctrl+Shift+G` (or `Cmd+Shift+G` on Mac), or run **FORGE: Generate Code** from the Command Palette.
4. Enter your instruction.
5. Review the proposed changes in the diff view and click **Accept** or **Reject**.
