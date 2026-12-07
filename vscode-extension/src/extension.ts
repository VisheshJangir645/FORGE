import * as vscode from 'vscode';
import { readFileSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import {
    buildBoundedContext,
    consumeTextStream,
    stripOuterCodeFence,
} from './streamParser';

type ProviderMode = 'auto' | 'bridge' | 'ollama' | 'openai-compatible';
type TaskMode = 'edit' | 'explain';

interface CustomPromptPreset {
    label: string;
    instruction: string;
    mode: TaskMode;
}

let previewIdCounter = 0;

interface BridgeConfig {
    url: string;
    token: string;
}

function resolveBridgeConfig(config: vscode.WorkspaceConfiguration): BridgeConfig {
    const host = config.get<string>('bridgeHost', 'http://127.0.0.1').replace(/\/$/, '');
    const inspected = config.inspect<number>('serverPort');
    const hasExplicitSetting = inspected?.globalValue !== undefined || inspected?.workspaceValue !== undefined;

    for (const dirName of ['.forge', '.code-assistant']) {
        try {
            const discoveryPath = join(homedir(), dirName, 'server.json');
            const data = JSON.parse(readFileSync(discoveryPath, 'utf-8'));
            const token = typeof data.token === 'string' ? data.token : '';
            if (hasExplicitSetting) {
                return { url: `${host}:${config.get<number>('serverPort', 4571)}`, token };
            }
            if (typeof data.port === 'number' && data.port > 0) {
                return { url: `${host}:${data.port}`, token };
            }
        } catch {
            // Try next discovery location or fall back to configured default port
        }
    }
    return { url: `${host}:${config.get<number>('serverPort', 4571)}`, token: '' };
}

async function resolveOllamaModel(baseUrl: string, configuredModel: string): Promise<string> {
    if (configuredModel.trim()) return configuredModel.trim();
    try {
        const res = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(3000) });
        if (res.ok) {
            const data: any = await res.json();
            if (Array.isArray(data.models) && data.models[0]?.name) {
                return data.models[0].name;
            }
        }
    } catch {
        // Fall back if tags endpoint is unavailable
    }
    return 'llama3.1';
}

async function extractHttpError(res: Response, fallbackPrefix: string): Promise<string> {
    let msg = `${fallbackPrefix} HTTP ${res.status}`;
    try {
        const data: any = await res.json();
        if (typeof data?.error === 'string' && data.error) {
            msg = data.error;
        } else if (typeof data?.error?.message === 'string' && data.error.message) {
            msg = data.error.message;
        }
    } catch {
        // Keep HTTP status fallback
    }
    return msg;
}

class PreviewProvider implements vscode.TextDocumentContentProvider {
    static scheme = 'assistant-preview';
    private contents = new Map<string, string>();
    private onDidChangeEmitter = new vscode.EventEmitter<vscode.Uri>();
    onDidChange = this.onDidChangeEmitter.event;

    setContent(uri: vscode.Uri, content: string) {
        this.contents.set(uri.toString(), content);
        this.onDidChangeEmitter.fire(uri);
    }

    deleteContent(uri: vscode.Uri) {
        this.contents.delete(uri.toString());
        this.onDidChangeEmitter.fire(uri);
    }

    provideTextDocumentContent(uri: vscode.Uri): string {
        return this.contents.get(uri.toString()) || '';
    }
}

export function activate(context: vscode.ExtensionContext) {
    const outputChannel = vscode.window.createOutputChannel('FORGE');
    const previewProvider = new PreviewProvider();
    context.subscriptions.push(
        outputChannel,
        vscode.workspace.registerTextDocumentContentProvider(PreviewProvider.scheme, previewProvider)
    );

    const activePreviews = new Set<string>();
    context.subscriptions.push(
        vscode.workspace.onDidCloseTextDocument((doc) => {
            if (doc.uri.scheme === PreviewProvider.scheme) {
                previewProvider.deleteContent(doc.uri);
                activePreviews.delete(doc.uri.toString());
            }
        })
    );

    let isGenerating = false;
    let abortController: AbortController | null = null;
    const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    statusBarItem.command = 'assistant.cancel';
    context.subscriptions.push(statusBarItem);

    const cleanupGeneration = () => {
        isGenerating = false;
        abortController = null;
        statusBarItem.hide();
        vscode.commands.executeCommand('setContext', 'assistant.isGenerating', false);
    };

    const streamCompletion = async (
        instruction: string,
        fileContext: string,
        language: string,
        mode: TaskMode,
        signal: AbortSignal,
        onChunk: (chunk: string) => void
    ): Promise<void> => {
        const config = vscode.workspace.getConfiguration('assistant');
        const provider = config.get<ProviderMode>('provider', 'auto');
        const bridge = resolveBridgeConfig(config);
        const ollamaUrl = config.get<string>('ollamaBaseUrl', 'http://localhost:11434').replace(/\/$/, '');
        const apiBaseUrl = config.get<string>('apiBaseUrl', '').replace(/\/$/, '');
        const apiKey = config.get<string>('apiKey', '');
        const configuredModel = config.get<string>('model', '');
        const temperature = config.get<number>('temperature', 0.2);

        const systemPrompt = mode === 'edit'
            ? `You are a versatile code editing assistant for ${language || 'source'} files. Output ONLY the replacement/inserted code without markdown code fences or prose.`
            : `You are an expert technical assistant. Analyze the provided ${language || 'source'} context and answer clearly in Markdown.`;

        const tryBridge = async () => {
            outputChannel.appendLine(`[Bridge] POST ${bridge.url}/generate`);
            const headers: Record<string, string> = { 'Content-Type': 'application/json' };
            if (bridge.token) {
                headers['X-Forge-Token'] = bridge.token;
            }
            const res = await fetch(`${bridge.url}/generate`, {
                method: 'POST',
                headers,
                body: JSON.stringify({ instruction, fileContext, language, mode, model: configuredModel || undefined, temperature }),
                signal,
            });
            if (!res.ok) throw new Error(await extractHttpError(res, 'Bridge'));
            if (!res.body) throw new Error('No response body from bridge');
            await consumeTextStream(res.body, onChunk);
        };

        const tryOllama = async () => {
            const model = await resolveOllamaModel(ollamaUrl, configuredModel);
            outputChannel.appendLine(`[Ollama] POST ${ollamaUrl}/api/chat (model=${model})`);
            const res = await fetch(`${ollamaUrl}/api/chat`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    model,
                    stream: true,
                    options: { temperature },
                    messages: [
                        { role: 'system', content: `${systemPrompt}\n\nContext:\n${fileContext}` },
                        { role: 'user', content: instruction },
                    ],
                }),
                signal,
            });
            if (!res.ok) throw new Error(await extractHttpError(res, 'Ollama'));
            if (!res.body) throw new Error('No response body from Ollama');
            await consumeTextStream(res.body, onChunk);
        };

        const tryOpenAiCompatible = async () => {
            if (!apiBaseUrl) {
                throw new Error('assistant.apiBaseUrl is empty. Configure it in VS Code settings.');
            }
            const model = configuredModel.trim() || 'gpt-4o-mini';
            outputChannel.appendLine(`[OpenAI-Compatible] POST ${apiBaseUrl}/chat/completions (model=${model})`);
            const headers: Record<string, string> = { 'Content-Type': 'application/json' };
            if (apiKey.trim()) headers['Authorization'] = `Bearer ${apiKey.trim()}`;

            const res = await fetch(`${apiBaseUrl}/chat/completions`, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    model,
                    stream: true,
                    temperature,
                    messages: [
                        { role: 'system', content: `${systemPrompt}\n\nContext:\n${fileContext}` },
                        { role: 'user', content: instruction },
                    ],
                }),
                signal,
            });
            if (!res.ok) throw new Error(await extractHttpError(res, 'API'));
            if (!res.body) throw new Error('No response body from API');
            await consumeTextStream(res.body, onChunk);
        };

        if (provider === 'bridge') {
            await tryBridge();
        } else if (provider === 'ollama') {
            await tryOllama();
        } else if (provider === 'openai-compatible') {
            await tryOpenAiCompatible();
        } else {
            try {
                await tryBridge();
            } catch (bridgeErr: any) {
                if (bridgeErr.name === 'AbortError') throw bridgeErr;
                outputChannel.appendLine(`[Auto] Bridge unavailable (${bridgeErr.message}), falling back to direct Ollama...`);
                await tryOllama();
            }
        }
    };

    const runWorkflow = async (instruction: string, mode: TaskMode) => {
        if (isGenerating) {
            vscode.window.showWarningMessage('Already generating — press Escape or click the status bar to cancel first.');
            return;
        }

        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showInformationMessage('Open a file first to use the Assistant.');
            return;
        }

        const config = vscode.workspace.getConfiguration('assistant');
        const charBudget = config.get<number>('contextCharBudget', 12000);
        const originalDocument = editor.document;
        const originalUri = originalDocument.uri;
        const language = originalDocument.languageId;
        const selection = editor.selection;
        const originalFullText = originalDocument.getText();
        const startOffset = originalDocument.offsetAt(selection.start);
        const endOffset = originalDocument.offsetAt(selection.end);

        const fileContext = buildBoundedContext(
            originalFullText,
            startOffset,
            endOffset,
            selection.isEmpty,
            charBudget
        );

        isGenerating = true;
        abortController = new AbortController();
        statusBarItem.text = '$(loading~spin) Assistant: Generating... (Click to Cancel)';
        statusBarItem.show();
        await vscode.commands.executeCommand('setContext', 'assistant.isGenerating', true);

        previewIdCounter++;
        const ext = mode === 'explain' ? 'md' : (originalUri.path.split('.').pop() || 'txt');
        const previewUri = vscode.Uri.parse(
            `${PreviewProvider.scheme}://preview/Assistant_${mode}_${previewIdCounter}.${ext}`
        );

        const cleanupPreview = async () => {
            if (!activePreviews.has(previewUri.toString())) return;
            previewProvider.deleteContent(previewUri);
            activePreviews.delete(previewUri.toString());

            for (const group of vscode.window.tabGroups.all) {
                for (const tab of group.tabs) {
                    if (tab.input instanceof vscode.TabInputTextDiff && tab.input.modified.toString() === previewUri.toString()) {
                        await vscode.window.tabGroups.close(tab);
                    } else if (tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === previewUri.toString()) {
                        await vscode.window.tabGroups.close(tab);
                    }
                }
            }
        };

        const buildEditPreview = (rawText: string) => {
            const cleaned = stripOuterCodeFence(rawText);
            if (!selection.isEmpty) {
                return originalFullText.slice(0, startOffset) + cleaned + originalFullText.slice(endOffset);
            }
            return originalFullText.slice(0, startOffset) + cleaned + originalFullText.slice(startOffset);
        };

        let fullResponse = '';
        let previewOpened = false;
        let lastFlush = 0;
        let previewQueue: Promise<void> = Promise.resolve();

        const updateLivePreview = (force = false): Promise<void> => {
            const now = Date.now();
            if (!force && now - lastFlush < 120) return previewQueue;
            lastFlush = now;

            previewQueue = previewQueue.then(async () => {
                const content = mode === 'edit' ? buildEditPreview(fullResponse) : fullResponse;
                previewProvider.setContent(previewUri, content);

                if (!previewOpened) {
                    previewOpened = true;
                    activePreviews.add(previewUri.toString());
                    if (mode === 'edit') {
                        await vscode.commands.executeCommand(
                            'vscode.diff',
                            originalUri,
                            previewUri,
                            `Proposed Edit: ${originalUri.path.split('/').pop()}`
                        );
                    } else {
                        const doc = await vscode.workspace.openTextDocument(previewUri);
                        await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: true });
                    }
                }
            });
            return previewQueue;
        };

        try {
            await streamCompletion(
                instruction,
                fileContext,
                language,
                mode,
                abortController.signal,
                (chunk) => {
                    fullResponse += chunk;
                    void updateLivePreview(false);
                }
            );
            await updateLivePreview(true);
        } catch (err: any) {
            await previewQueue.catch(() => undefined);
            if (err.name === 'AbortError') {
                await cleanupPreview();
            } else {
                outputChannel.appendLine(`[Error] ${err.message || err}`);
                vscode.window.showErrorMessage(`Assistant Error: ${err.message || 'Check Assistant output channel.'}`);
                await cleanupPreview();
            }
            return;
        } finally {
            cleanupGeneration();
        }

        if (mode === 'explain') {
            return;
        }

        const cleanedResponse = stripOuterCodeFence(fullResponse);
        if (!cleanedResponse.trim()) {
            vscode.window.showErrorMessage('Assistant returned an empty response.');
            await cleanupPreview();
            return;
        }

        const userChoice = await vscode.window.showInformationMessage(
            'Accept Assistant Edit?',
            'Accept',
            'Reject'
        );

        if (userChoice === 'Accept') {
            if (!activePreviews.has(previewUri.toString())) {
                vscode.window.showErrorMessage('Diff was already closed. Cannot apply edit.');
                return;
            }

            if (originalDocument.getText() !== originalFullText) {
                const overrideChoice = await vscode.window.showWarningMessage(
                    'The file changed while this suggestion was open — apply anyway?',
                    'Apply Anyway',
                    'Cancel'
                );
                if (overrideChoice !== 'Apply Anyway') {
                    await cleanupPreview();
                    return;
                }
            }

            await cleanupPreview();
            const editWorkspace = new vscode.WorkspaceEdit();
            if (!selection.isEmpty) {
                editWorkspace.replace(originalUri, selection, cleanedResponse);
            } else {
                editWorkspace.insert(originalUri, selection.active, cleanedResponse);
            }
            await vscode.workspace.applyEdit(editWorkspace);
        } else {
            await cleanupPreview();
        }
    };

    context.subscriptions.push(
        vscode.commands.registerCommand('assistant.cancel', () => {
            if (isGenerating && abortController) {
                abortController.abort();
                vscode.window.showInformationMessage('Assistant generation cancelled.');
                cleanupGeneration();
            }
        }),
        vscode.commands.registerCommand('assistant.generate', async () => {
            const instruction = await vscode.window.showInputBox({
                prompt: 'Enter any instruction for the Assistant',
                placeHolder: 'e.g. Implement rate limiting, convert to async, fix edge cases...'
            });
            if (instruction?.trim()) {
                await runWorkflow(instruction.trim(), 'edit');
            }
        }),
        vscode.commands.registerCommand('assistant.explain', async () => {
            await runWorkflow('Explain what this code does, its key logic, and any potential edge cases.', 'explain');
        }),
        vscode.commands.registerCommand('assistant.refactor', async () => {
            await runWorkflow('Refactor this code to improve clarity, modularity, and performance while preserving behavior.', 'edit');
        }),
        vscode.commands.registerCommand('assistant.fixDiagnostics', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('Open a file first to fix diagnostics.');
                return;
            }
            const diagnostics = vscode.languages.getDiagnostics(editor.document.uri)
                .filter(d => editor.selection.isEmpty || editor.selection.intersection(d.range));
            if (diagnostics.length === 0) {
                vscode.window.showInformationMessage('No diagnostics/errors found in the target scope.');
                return;
            }
            const summary = diagnostics
                .slice(0, 15)
                .map(d => `Line ${d.range.start.line + 1}: [${vscode.DiagnosticSeverity[d.severity]}] ${d.message}`)
                .join('\n');
            await runWorkflow(`Fix the following diagnostics:\n${summary}`, 'edit');
        }),
        vscode.commands.registerCommand('assistant.runPreset', async () => {
            const config = vscode.workspace.getConfiguration('assistant');
            const presets = config.get<CustomPromptPreset[]>('customPrompts', []);
            if (presets.length === 0) {
                vscode.window.showInformationMessage('No custom prompts configured in assistant.customPrompts.');
                return;
            }
            const picked = await vscode.window.showQuickPick(
                presets.map(p => ({ label: p.label, description: p.mode, preset: p })),
                { placeHolder: 'Select a custom Assistant workflow' }
            );
            if (picked) {
                await runWorkflow(picked.preset.instruction, picked.preset.mode);
            }
        })
    );
}

export function deactivate() {}
