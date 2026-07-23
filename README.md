# Code Assistant

A seamless, local-first AI coding assistant featuring an Electron desktop app and a companion VS Code extension, powered by Ollama.

## Architecture

The system consists of two independent but connected components:
1. **Desktop Background App (`frontend/`)**: An Electron app running in your system tray that hosts a local HTTP streaming server on port `4571`. It connects to Ollama and handles all generation requests.
2. **VS Code Extension (`vscode-extension/`)**: A native editor extension that gathers your active file context and selection, requests generation from the desktop app, and presents a clean Diff Preview workflow before applying changes.

## Startup Order

For the system to function correctly, please start the components in this order:
1. **Ollama**: Ensure Ollama is running locally on your machine (listening on `localhost:11434` by default).
2. **Desktop App**: Launch the packaged Code Assistant desktop app. It will start silently in the background and place an icon in your system tray. This starts the bridge server.
3. **VS Code**: Open VS Code with the Code Assistant extension installed and use the `Assistant: Generate Code` command (or `Ctrl+Shift+G`).

## Installation

### 1. Desktop App
To package the desktop app for your OS (e.g., Windows):
```bash
cd frontend
npm install
npm run package:win
```
Run the resulting executable located in `frontend/dist/win-unpacked/Code Assistant.exe`. 
You can enable "Launch on Login" from the settings menu by clicking "Open Assistant" in the tray icon.

### 2. VS Code Extension
To package the VS Code extension into a `.vsix` distributable:
```bash
cd vscode-extension
npm install
npx @vscode/vsce package
```
Install the generated `code-assistant-1.0.0.vsix` file in VS Code via the Command Palette: **"Extensions: Install from VSIX..."**.

## Configuration & Port Conflicts

The desktop app currently hardcodes its internal server to listen on port `4571`.

**Important Note**: If you encounter a port conflict, the VS Code extension supports a dynamic port configuration via its settings: `assistant.serverPort`. 
However, **if you change the `assistant.serverPort` setting in VS Code, you must currently also manually update the hardcoded port in `frontend/electron/main/index.ts` and rebuild the desktop app.**

## Features

- **VS Code Exclusives**: The extension uniquely provides a live, non-modal **Diff Preview** and a **Status Bar** workflow with graceful cancellation (using the `Escape` key or by clicking the status bar). 
- **Standalone Chat UI**: The desktop app includes its own React-based chat interface (accessible via the tray). Note that the VS Code extension and the standalone chat UI maintain completely independent conversation histories and do not interfere with each other.

### Version Compatibility
Since the desktop backend and the VS Code extension are two independently versioned projects, ensure they are kept in sync manually. If the `/generate` endpoint's response shape is ever updated, both codebases must be updated simultaneously.
