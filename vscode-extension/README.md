# Code Assistant Extension

This is the companion VS Code extension for the Code Assistant desktop background app.

## Setup Instructions

This extension requires the **Code Assistant Desktop App** to be running on your machine to function. 
The system consists of two parts:
1. **Ollama**: Must be running locally (default: `localhost:11434`)
2. **Desktop App**: Must be running in your system tray (default port `4571`).
3. **VS Code Extension**: Connects to the desktop app to generate code.

## Configuration

If your desktop app is configured to use a different port (e.g. because of a conflict), update the port in your VS Code settings:

- `assistant.serverPort`: The port the desktop app is listening on (default: 4571)

## Usage

1. Open a file in VS Code.
2. Select text you want to replace, or place your cursor where you want to insert code.
3. Press `Ctrl+Shift+G` (or `Cmd+Shift+G` on Mac), or run "Assistant: Generate Code" from the Command Palette.
4. Enter your instruction.
5. Review the proposed changes in the diff view and click "Accept" or "Reject".
