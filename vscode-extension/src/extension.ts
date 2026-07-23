import * as vscode from 'vscode';

let previewIdCounter = 0;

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
    const previewProvider = new PreviewProvider();
    context.subscriptions.push(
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

    // Global state for generation
    let isGenerating = false;
    let abortController: AbortController | null = null;
    let statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    statusBarItem.command = 'assistant.cancel';
    context.subscriptions.push(statusBarItem);

    const cleanupGeneration = () => {
        isGenerating = false;
        abortController = null;
        statusBarItem.hide();
        vscode.commands.executeCommand('setContext', 'assistant.isGenerating', false);
    };

    let cancelDisposable = vscode.commands.registerCommand('assistant.cancel', () => {
        if (isGenerating && abortController) {
            abortController.abort();
            vscode.window.showInformationMessage("Assistant generation cancelled.");
            cleanupGeneration();
        }
    });

    let generateDisposable = vscode.commands.registerCommand('assistant.generate', async () => {
        if (isGenerating) {
            vscode.window.showWarningMessage("Already generating — press Escape or click the status bar to cancel first.");
            return;
        }

        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showInformationMessage("Open a file first to use the Assistant.");
            return;
        }

        const instruction = await vscode.window.showInputBox({
            prompt: 'Enter instruction for the Assistant',
            placeHolder: 'e.g. Write a function that...'
        });

        if (instruction === undefined) {
            return;
        }
        
        const trimmedInstruction = instruction.trim();
        if (!trimmedInstruction) {
            return;
        }

        const originalDocument = editor.document;
        const originalUri = originalDocument.uri;
        const language = originalDocument.languageId;
        const selection = editor.selection;
        
        let fileContext = '';
        let targetSelection: vscode.Selection | vscode.Position = selection;

        if (selection.isEmpty) {
            fileContext = originalDocument.getText();
            targetSelection = selection.active;
        } else {
            fileContext = originalDocument.getText(selection);
            targetSelection = selection;
        }

        isGenerating = true;
        abortController = new AbortController();
        statusBarItem.text = "$(loading~spin) Assistant: Generating... (Click to Cancel)";
        statusBarItem.show();
        await vscode.commands.executeCommand('setContext', 'assistant.isGenerating', true);

        try {
            const config = vscode.workspace.getConfiguration('assistant');
            const port = config.get<number>('serverPort', 4571);

            const res = await fetch(`http://localhost:${port}/generate`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    instruction: trimmedInstruction,
                    fileContext: fileContext,
                    language: language
                }),
                signal: abortController.signal
            });

            if (!res.ok) {
                throw new Error(`HTTP error! status: ${res.status}`);
            }

            if (!res.body) {
                throw new Error("No response body");
            }

            let fullResponse = '';
            
            // For Node 18+ native fetch, res.body can be consumed as an async iterable or using a web streams reader.
            // Some environments use Node-fetch which differs slightly. We use the most robust Web Streams approach if available.
            let reader;
            if (typeof (res.body as any).getReader === 'function') {
                reader = (res.body as any).getReader();
            }

            const decoder = new TextDecoder('utf-8');
            let buffer = '';

            if (reader) {
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    
                    buffer += decoder.decode(value, { stream: true });
                    const lines = buffer.split('\n');
                    buffer = lines.pop() || ''; // Keep the last partial line in the buffer
                    
                    for (const line of lines) {
                        if (!line.trim()) continue;
                        try {
                            const data = JSON.parse(line);
                            if (data.error) {
                                throw new Error(data.error);
                            }
                            if (data.chunk) {
                                fullResponse += data.chunk;
                            }
                        } catch (e) {
                            console.warn("Failed to parse NDJSON line:", line);
                            // Do not abort stream on a single malformed line
                        }
                    }
                }
            } else {
                // Fallback for some Node environments where res.body is an async iterable directly
                for await (const chunk of (res.body as any)) {
                    buffer += decoder.decode(chunk, { stream: true });
                    const lines = buffer.split('\n');
                    buffer = lines.pop() || '';
                    
                    for (const line of lines) {
                        if (!line.trim()) continue;
                        try {
                            const data = JSON.parse(line);
                            if (data.error) {
                                throw new Error(data.error);
                            }
                            if (data.chunk) {
                                fullResponse += data.chunk;
                            }
                        } catch (e) {
                            console.warn("Failed to parse NDJSON line:", line);
                        }
                    }
                }
            }

            // Flush any remaining buffer
            if (buffer.trim()) {
                try {
                    const data = JSON.parse(buffer);
                    if (data.error) throw new Error(data.error);
                    if (data.chunk) fullResponse += data.chunk;
                } catch (e) {
                    console.warn("Failed to parse final NDJSON line:", buffer);
                }
            }

            if (!fullResponse) {
                vscode.window.showErrorMessage("Assistant returned an empty response.");
                return;
            }

            const originalFullText = originalDocument.getText();
            let newFullText = '';

            if (targetSelection instanceof vscode.Selection && !targetSelection.isEmpty) {
                const startIndex = originalDocument.offsetAt(targetSelection.start);
                const endIndex = originalDocument.offsetAt(targetSelection.end);
                newFullText = originalFullText.substring(0, startIndex) + 
                              fullResponse + 
                              originalFullText.substring(endIndex);
            } else {
                const insertIndex = originalDocument.offsetAt(targetSelection as vscode.Position);
                newFullText = originalFullText.substring(0, insertIndex) + 
                              fullResponse + 
                              originalFullText.substring(insertIndex);
            }

            previewIdCounter++;
            const previewUri = vscode.Uri.parse(`${PreviewProvider.scheme}://preview/Assistant_Proposed_Change_${previewIdCounter}.${originalUri.path.split('.').pop() || 'txt'}`);
            
            previewProvider.setContent(previewUri, newFullText);
            activePreviews.add(previewUri.toString());

            await vscode.commands.executeCommand(
                'vscode.diff',
                originalUri,
                previewUri,
                `Proposed Edit: ${originalUri.path.split('/').pop()} (Accept or Reject)`
            );

            const userChoice = await vscode.window.showInformationMessage(
                "Accept Assistant Edit?",
                "Accept",
                "Reject"
            );

            const cleanupDiff = async () => {
                if (activePreviews.has(previewUri.toString())) {
                    previewProvider.deleteContent(previewUri);
                    activePreviews.delete(previewUri.toString());

                    const tabGroups = vscode.window.tabGroups;
                    for (const group of tabGroups.all) {
                        for (const tab of group.tabs) {
                            if (tab.input instanceof vscode.TabInputTextDiff) {
                                if (tab.input.modified.toString() === previewUri.toString()) {
                                    await tabGroups.close(tab);
                                }
                            }
                        }
                    }
                }
            };

            if (userChoice === "Accept") {
                if (!activePreviews.has(previewUri.toString())) {
                    vscode.window.showErrorMessage("Diff was already closed. Cannot apply edit.");
                    return;
                }
                
                // Fix 1a: Check if document was modified while the diff was open
                const currentFullText = originalDocument.getText();
                if (currentFullText !== originalFullText) {
                    const overrideChoice = await vscode.window.showWarningMessage(
                        "The file changed while this suggestion was open — apply anyway may overwrite your edits, or re-generate against the current file?",
                        "Apply Anyway",
                        "Cancel"
                    );
                    
                    if (overrideChoice !== "Apply Anyway") {
                        await cleanupDiff();
                        return;
                    }
                }

                await cleanupDiff();

                const editWorkspace = new vscode.WorkspaceEdit();
                if (targetSelection instanceof vscode.Selection && !targetSelection.isEmpty) {
                    editWorkspace.replace(originalUri, targetSelection, fullResponse);
                } else {
                    editWorkspace.insert(originalUri, targetSelection as vscode.Position, fullResponse);
                }
                await vscode.workspace.applyEdit(editWorkspace);

            } else if (userChoice === "Reject") {
                await cleanupDiff();
            }

        } catch (err: any) {
            if (err.name === 'AbortError') {
                // Silent catch for intentional aborts
            } else if (err.cause && (err.cause.code === 'ECONNREFUSED' || err.cause.code === 'UND_ERR_CONNECT_TIMEOUT')) {
                vscode.window.showErrorMessage("Assistant desktop app isn't running — open it from the tray.");
            } else if (err.message && err.message.includes('fetch failed')) {
                vscode.window.showErrorMessage("Assistant desktop app isn't running — open it from the tray.");
            } else {
                console.error(err);
                vscode.window.showErrorMessage(`Assistant Error: ${err.message || 'Unknown error occurred.'}`);
            }
        } finally {
            // Guaranteed cleanup
            cleanupGeneration();
        }
    });

    context.subscriptions.push(generateDisposable, cancelDisposable);
}

export function deactivate() {}
