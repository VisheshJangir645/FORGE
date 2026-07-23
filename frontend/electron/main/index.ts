import { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, dialog } from 'electron';
import { join } from 'path';
import express from 'express';
import cors from 'cors';
import AutoLaunch from 'auto-launch';

// Note: We intentionally import the renderer's API module into the main process.
// This is a shared, environment-agnostic module that works in both contexts since
// Node 18+ provides native fetch and TextDecoder.
import { streamFromOllama } from '../../src/api/ollamaStream';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let expressServer: any = null;
let isQuitting = false;

// Server-side settings synced from the renderer via IPC
let serverSettings = {
  baseUrl: 'http://localhost:11434',
  model: 'llama3.1',
  temperature: 0.7
};

const autoLauncher = new AutoLaunch({
  name: 'CodeAssistant',
  path: process.execPath,
  isHidden: true
});

// A simple 16x16 red square PNG as a placeholder tray icon
const iconBase64 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAAXNSR0IArs4c6QAAADNJREFUOE9j/P///38GIgATjJowaoBwwYyMDAz//v8nQjM2jWwgGA2E0UAkOBqIIE8L+QQADjQ9+b+w40IAAAAASUVORK5CYII=";

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 900,
    height: 700,
    show: false, // Hidden on launch
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL']);
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
  }

  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
}

function createTray() {
  const icon = nativeImage.createFromDataURL(iconBase64);
  tray = new Tray(icon);
  
  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Open Assistant',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      }
    },
    {
      label: 'Quit',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);
  
  tray.setToolTip('Code Assistant');
  tray.setContextMenu(contextMenu);
}

function startServer() {
  const serverApp = express();
  
  // Restrict CORS to localhost origins only (VS Code extension, local browser)
  serverApp.use(cors({
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
      // Allow requests with no origin (e.g., same-origin, curl, Electron)
      if (!origin) return callback(null, true);
      // Allow only localhost origins
      if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
        return callback(null, true);
      }
      callback(new Error('CORS not allowed from this origin'));
    }
  }));
  serverApp.use(express.json());

  serverApp.post('/generate', async (req, res) => {
    const reqId = Date.now().toString(36);
    console.log(`[/generate:${reqId}] === NEW REQUEST ===`);
    console.log(`[/generate:${reqId}] Body:`, JSON.stringify(req.body).substring(0, 300));
    
    const { instruction, fileContext } = req.body;
    
    // Create history simulating the instruction + context
    const history = [];
    if (fileContext) {
      history.push({
        role: 'system',
        content: `File context:\n${fileContext}`
      });
    }
    history.push({
      role: 'user',
      content: instruction
    });

    // Use settings synced from the renderer UI via IPC
    const config = { ...serverSettings };

    let fullResponse = '';
    let completed = false;
    let chunkCount = 0;

    // Support client disconnect via AbortController
    const controller = new AbortController();
    
    // Log the signal state periodically
    console.log(`[/generate:${reqId}] AbortSignal.aborted at start: ${controller.signal.aborted}`);
    
    req.on('aborted', () => {
      console.log(`[/generate:${reqId}] req.on('aborted') FIRED! completed=${completed}, chunkCount=${chunkCount}`);
      if (!completed) {
        controller.abort();
      }
    });

    req.socket?.on('close', () => {
      console.log(`[/generate:${reqId}] req.socket.on('close') FIRED! completed=${completed}, chunkCount=${chunkCount}`);
    });

    try {
      // Send HTTP headers for chunked streaming
      res.setHeader('Content-Type', 'application/x-ndjson');
      res.setHeader('Transfer-Encoding', 'chunked');
      console.log(`[/generate:${reqId}] Headers sent, starting streamFromOllama...`);

      await streamFromOllama(
        history as any,
        config,
        {
          onChunk: (chunk) => {
            chunkCount++;
            fullResponse += chunk;
            if (chunkCount <= 3 || chunkCount % 20 === 0) {
              console.log(`[/generate:${reqId}] onChunk #${chunkCount}: "${chunk}" (signal.aborted=${controller.signal.aborted})`);
            }
            // Write NDJSON chunk
            res.write(JSON.stringify({ chunk }) + '\n');
          },
          onComplete: () => {
            console.log(`[/generate:${reqId}] onComplete! chunkCount=${chunkCount}, fullResponse.length=${fullResponse.length}, signal.aborted=${controller.signal.aborted}`);
            completed = true;
            res.end();
          },
          onError: (err) => {
            console.error(`[/generate:${reqId}] onError! err=${err.message}, chunkCount=${chunkCount}, signal.aborted=${controller.signal.aborted}`);
            completed = true;
            res.write(JSON.stringify({ error: err.message }) + '\n');
            res.end();
          },
          onAbort: () => {
            console.log(`[/generate:${reqId}] onAbort! chunkCount=${chunkCount}, fullResponse.length=${fullResponse.length}`);
            completed = true;
            res.end();
          }
        },
        controller.signal
      );
      console.log(`[/generate:${reqId}] streamFromOllama returned. completed=${completed}, chunkCount=${chunkCount}, fullResponse.length=${fullResponse.length}`);
    } catch (e: any) {
      console.error(`[/generate:${reqId}] CATCH! err=${e.message}, completed=${completed}, chunkCount=${chunkCount}`);
      completed = true;
      if (!res.headersSent) {
         res.status(500).json({ error: e.message });
      } else {
         res.write(JSON.stringify({ error: e.message }) + '\n');
         res.end();
      }
    }
  });
  const instanceId = Math.random().toString(36).substring(7);
  serverApp.get('/api/health-instance', (req, res) => {
    res.json({ instanceId });
  });

  // Endpoint for VS Code extension to query current Ollama settings
  serverApp.get('/api/settings', (req, res) => {
    res.json(serverSettings);
  });

  const PORT = 4571;

  // Before binding, try to kill any zombie process holding the port
  const tryKillZombie = async () => {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/api/health-instance`, { signal: AbortSignal.timeout(2000) });
      // Something is already listening — it's a zombie from a previous run
      console.log(`[startServer] Port ${PORT} is occupied by a previous instance, attempting to find and kill it...`);
      const { execSync } = require('child_process');
      try {
        const netstatOutput = execSync(`netstat -aon | findstr "LISTENING" | findstr ":${PORT}"`, { encoding: 'utf-8' });
        const match = netstatOutput.match(/LISTENING\s+(\d+)/);
        if (match) {
          const pid = match[1];
          console.log(`[startServer] Found zombie PID ${pid} on port ${PORT}, killing...`);
          execSync(`taskkill /F /PID ${pid}`);
          // Wait for the port to be released
          await new Promise(r => setTimeout(r, 1000));
          console.log(`[startServer] Zombie killed, proceeding.`);
        }
      } catch (killErr) {
        console.warn(`[startServer] Could not kill zombie:`, killErr);
      }
    } catch {
      // Nothing on the port — good
    }
  };

  tryKillZombie().then(() => {
    expressServer = serverApp.listen(PORT, '127.0.0.1', () => {
      console.log(`Server listening on 127.0.0.1:${PORT}`);
      
      // Self-verify the port is actually ours
      fetch(`http://127.0.0.1:${PORT}/api/health-instance`)
        .then(res => res.json())
        .then(data => {
          if (data.instanceId !== instanceId) {
            throw new Error('Instance ID mismatch');
          }
          console.log(`[startServer] Port ownership verified successfully.`);
        })
        .catch((err) => {
          console.error("Failed to self-verify port ownership:", err);
          dialog.showErrorBox(
            'Port In Use',
            `Port ${PORT} is already in use by another application. Please close it or change the port.`
          );
          isQuitting = true;
          app.quit();
        });

    }).on('error', (err: any) => {
      if (err.code === 'EADDRINUSE') {
        dialog.showErrorBox(
          'Port In Use',
          `Port ${PORT} is already in use. Please close any existing instances of CodeAssistant.`
        );
        isQuitting = true;
        app.quit();
      } else {
        console.error('Express server error:', err);
      }
    });
  });
}

app.whenReady().then(() => {
  createWindow();
  createTray();
  startServer();
  
  // IPC for auto launch
  ipcMain.handle('get-auto-launch-state', async () => {
    try {
      return await autoLauncher.isEnabled();
    } catch (err) {
      console.error("Could not read auto-launch state", err);
      return false;
    }
  });

  ipcMain.handle('toggle-auto-launch', async (_, enabled: boolean) => {
    try {
      if (enabled) {
        await autoLauncher.enable();
      } else {
        await autoLauncher.disable();
      }
      return await autoLauncher.isEnabled();
    } catch (err) {
      console.error("Could not toggle auto-launch", err);
      throw err;
    }
  });

  // IPC for syncing settings from renderer to main process
  ipcMain.handle('sync-settings', async (_, newSettings: { baseUrl: string; model: string; temperature: number }) => {
    serverSettings = {
      baseUrl: newSettings.baseUrl || serverSettings.baseUrl,
      model: newSettings.model || serverSettings.model,
      temperature: typeof newSettings.temperature === 'number' ? newSettings.temperature : serverSettings.temperature
    };
    console.log('[IPC] Settings synced:', serverSettings);
    return serverSettings;
  });
});

app.on('will-quit', () => {
  if (expressServer) {
    expressServer.close();
  }
});

app.on('window-all-closed', () => {
  // On macOS it is common for applications and their menu bar
  // to stay active until the user quits explicitly with Cmd + Q
  if (process.platform !== 'darwin') {
    // Normally we don't quit here because we are a tray app.
    // However, if we're actually quitting, we let it pass.
  }
});
