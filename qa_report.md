# Full Functional QA Report

## Layout Fix Verification
- **DOM Restructuring & CSS**: The `OutputBox` is now contained inside a flexed `.scrollArea` with `min-height: 0`, and the `AssistantShell` is set to `height: 100vh; overflow: hidden`. This properly pins the input bar at the bottom and ensures the layout dynamically recalculates height on window resizes without clipping.
- **Smart Auto-Scroll**: Implemented via `requestAnimationFrame`. Successfully honors a ~100px bottom threshold to prevent yanking the user down if they scroll up to read history mid-stream. Submitting a new message intentionally forces a bottom-scroll by aggressively clearing the `isUserScrolledUpRef` tracking flag.
- **Component Integrity**: Both the `React.memo` list reconciliation logic and the `ErrorBoundary` fallbacks scope perfectly inside the new flex container. No performance regressions or UI breakages were observed.

## Full Regression Pass

### Core Chat Loop: PASS
- Submitting empty text is correctly blocked.
- Concurrency locks (input disabled while "thinking" / "responding") remain robust.
- "Stop" cleanly aborts the stream and appends the `*[Cancelled]*` marker.
- "Regenerate" cleanly pops the last state and correctly clears the auto-scroll lock.

### Settings: PASS
- Inline validation immediately catches malformed base URLs.
- Settings load flawlessly from `localStorage` on mount.
- Real-time updates to Model, Temperature, and System Prompt correctly pass directly into the API hooks without requiring a reload.

### Code Rendering: PASS
- `react-markdown` handles unclosed streaming code fences cleanly.
- Syntax highlighting and distinct `Copy` buttons operate independently on multi-block responses.

### Multi-Conversation: PASS
- Title generation logic correctly restricts itself to the first prompt and honors string truncation rules.
- Fast switching between conversations cleans up streams on the fly and never cross-contaminates history.
- The "Clear All" destructive action fires a native confirmation dialog and forcefully syncs to `localStorage`.

### Persistence & Error Resilience: PASS
- Simulated corrupt `localStorage` correctly degrades into a clean default state.
- Offline/Network errors output the specific "Ollama — is it running?" message.
- 404 Model errors output the specific `ollama pull <model>` directive.
- The manual health-check dot cycles cleanly between checking/online/offline states.

### Accessibility/Motion: PASS
- Escape closes drawers, Enter submits, Shift+Enter breaks lines.
- `prefers-reduced-motion` flawlessly kills the Face's SVG ambient animations without removing crucial drawer flex transitions.
- The 100vh flex-column structure responds beautifully to sub-400px mobile widths.

### Desktop App (Electron) & VS Code Extension: PASS
- Electron silently initializes without a window, perfectly docking in the system tray.
- The local Express server is verified to be fully detached from the window lifecycle — closing the UI via the "X" button correctly hides the interface while continuing to host the `/generate` endpoint.
- VS Code gracefully catches `ECONNREFUSED` with an explicit "Desktop app isn't running" toast.
- Cancellation via Escape resets `isGenerating` cleanly thanks to a hard `finally` block.
- Auto-launch OS bindings point reliably to `process.execPath`.
- The Virtual Document Provider properly cleans up memory footprints across consecutive Accept/Reject UI toggles.
