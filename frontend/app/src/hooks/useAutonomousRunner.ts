import { useCallback, useRef, useState } from "react";
import { makeId } from "./useForgeConversations";
import { streamCompletion, type LlmMessage, type ToolCallRequest } from "../lib/llmStream";
import {
  WORKSPACE_FS_TOOLS,
  callMcpTool,
  executeWorkspaceTool,
  fetchBridgeWorkspaceFile,
  formatToolsPrompt,
  parseToolCalls,
  type McpToolDefinition,
} from "../lib/mcpClient";
import type {
  ApprovalMode,
  ChatMessage,
  ForgeSettings,
  PendingApprovalRequest,
  ToolRisk,
  ToolTraceEntry,
  WorkspaceFile,
  WorkspaceMode,
} from "../types/forge";

const READ_TOOLS = new Set([
  "git_status",
  "read_workspace_file",
  "list_workspace_dir",
  "search_workspace_files",
  "workspace_list_files",
  "workspace_read_file",
  "workspace_search_files",
]);

const WRITE_TOOLS = new Set([
  "write_workspace_file",
  "edit_workspace_file",
  "delete_workspace_file",
]);

export function normalizeWorkspacePath(raw: string): string {
  return raw.trim().replace(/\\/g, "/").replace(/^\.\//, "");
}

export function hasKnownWorkspacePath(filePath: string, knownFilePaths?: string[]): boolean {
  if (!knownFilePaths) return true;
  const target = normalizeWorkspacePath(filePath);
  if (!target) return false;
  return knownFilePaths.some((p) => normalizeWorkspacePath(p) === target);
}

export function getToolRisk(toolName: string): ToolRisk {
  if (READ_TOOLS.has(toolName)) return "read";
  if (WRITE_TOOLS.has(toolName)) return "write";
  return "exec";
}

export function hasShellMetacharacters(command: string): boolean {
  return /(&&|\|\||[;|><`\r\n]|\$\()/.test(command);
}

export function extractCommandPrefix(command: string): string {
  const trimmed = command.trim();
  if (!trimmed || hasShellMetacharacters(trimmed)) return "";
  const tokens = trimmed.split(/\s+/);
  if (tokens.length === 1) return tokens[0];
  return `${tokens[0]} ${tokens[1]}`;
}

export function shouldRequireApproval(
  toolName: string,
  args: Record<string, unknown>,
  approvalMode: ApprovalMode,
  approvedTools: Set<string>,
  approvedCommandPrefixes: Set<string>,
): boolean {
  const risk = getToolRisk(toolName);
  if (risk === "read") return false;
  if (approvalMode === "autonomous") return false;
  if (approvalMode === "auto-edits" && risk === "write") return false;
  if (risk === "write" && approvedTools.has(toolName)) return false;
  if (toolName === "run_workspace_command") {
    const cmd = String(args.command || "").trim();
    if (cmd && !hasShellMetacharacters(cmd)) {
      for (const prefix of approvedCommandPrefixes) {
        if (cmd === prefix || cmd.startsWith(`${prefix} `)) {
          return false;
        }
      }
    }
    return true;
  }
  return !approvedTools.has(toolName);
}

function summarizeCompactedTool(toolName: string, content: string): string {
  const trimmed = content.trim();
  if (toolName === "run_workspace_command") {
    try {
      const parsed = JSON.parse(trimmed) as { exitCode?: number; timedOut?: boolean };
      const status = parsed.timedOut ? "timed out" : `exit ${parsed.exitCode ?? "?"}`;
      return `[compacted: run_workspace_command -> ${status}]`;
    } catch {
      return `[compacted: run_workspace_command -> ${trimmed.slice(0, 80)}]`;
    }
  }
  if (toolName === "write_workspace_file" || toolName === "edit_workspace_file") {
    try {
      const parsed = JSON.parse(trimmed) as { path?: string; bytes?: number; ok?: boolean };
      return `[compacted: ${toolName}("${parsed.path ?? ""}") -> ${parsed.ok ? "ok" : "done"}, ${parsed.bytes ?? 0} bytes]`;
    } catch {
      return `[compacted: ${toolName} -> ${trimmed.slice(0, 80)}]`;
    }
  }
  return `[compacted: ${toolName || "tool"} -> ${content.length} chars]`;
}

export function compactToolHistory(messages: LlmMessage[], keepRecentRounds = 4): LlmMessage[] {
  const roundIndices: number[] = [];
  for (let i = 0; i < messages.length; i++) {
    if (
      messages[i].role === "assistant" &&
      messages[i].toolCalls &&
      messages[i].toolCalls!.length > 0
    ) {
      roundIndices.push(i);
    }
  }
  if (roundIndices.length <= keepRecentRounds) return messages;

  const cutoffIndex = roundIndices[roundIndices.length - keepRecentRounds];
  return messages.map((m, idx) => {
    if (idx < cutoffIndex && m.role === "tool") {
      return {
        ...m,
        content: summarizeCompactedTool(m.toolName || "tool", m.content),
      };
    }
    return m;
  });
}

export function detectLoopViolation(
  recentCalls: Array<{ key: string; isError: boolean }>,
): string | null {
  const window = recentCalls.slice(-8);
  const counts = new Map<string, number>();
  for (const item of window) {
    const next = (counts.get(item.key) ?? 0) + 1;
    if (next >= 3) {
      return "Stopped: repeated identical tool call 3 times in the last 8 steps.";
    }
    counts.set(item.key, next);
  }

  const lastFour = recentCalls.slice(-4);
  if (lastFour.length === 4 && lastFour.every((c) => c.isError)) {
    return "Stopped: 4 consecutive tool errors.";
  }
  return null;
}

export type ApprovalDecision = "approve" | "session" | "reject";

interface UseAutonomousRunnerOptions {
  settings: ForgeSettings;
  effectiveSettings: ForgeSettings;
  activeBridgeUrl: string;
  activeAgentName: string;
  activeSystemPrompt: string;
  workspaceContext: string;
  workspaceMode: WorkspaceMode;
  workspaceFiles: WorkspaceFile[];
  knownFilePaths?: string[];
  mcpProxyConnected: boolean;
  externalMcpTools: McpToolDefinition[];
  activeIdRef: React.MutableRefObject<string>;
  updateMessages: (convId: string, messages: ChatMessage[]) => void;
  onWorkspaceMutated?: () => void;
}

export function useAutonomousRunner({
  settings,
  effectiveSettings,
  activeBridgeUrl,
  activeAgentName,
  activeSystemPrompt,
  workspaceContext,
  workspaceMode,
  workspaceFiles,
  knownFilePaths,
  mcpProxyConnected,
  externalMcpTools,
  activeIdRef,
  updateMessages,
  onWorkspaceMutated,
}: UseAutonomousRunnerOptions) {
  const [streaming, setStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [liveToolTraces, setLiveToolTraces] = useState<ToolTraceEntry[]>([]);
  const [pendingApproval, setPendingApproval] = useState<PendingApprovalRequest | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const rafRef = useRef<number | null>(null);
  const pendingTextRef = useRef("");
  const approvedToolsRef = useRef<Set<string>>(new Set());
  const approvedCommandPrefixesRef = useRef<Set<string>>(new Set());
  const approvalResolverRef = useRef<((decision: ApprovalDecision) => void) | null>(null);

  const resolveApproval = useCallback((decision: ApprovalDecision) => {
    const resolver = approvalResolverRef.current;
    approvalResolverRef.current = null;
    setPendingApproval(null);
    setStatusNotice(null);
    resolver?.(decision);
  }, []);

  const stopGeneration = useCallback(() => {
    if (approvalResolverRef.current) {
      resolveApproval("reject");
    }
    abortRef.current?.abort();
  }, [resolveApproval]);

  const waitForApproval = useCallback(
    (req: PendingApprovalRequest, signal: AbortSignal): Promise<ApprovalDecision> => {
      return new Promise((resolve) => {
        if (signal.aborted) {
          resolve("reject");
          return;
        }
        const onAbort = () => {
          approvalResolverRef.current = null;
          setPendingApproval(null);
          resolve("reject");
        };
        signal.addEventListener("abort", onAbort, { once: true });
        approvalResolverRef.current = (decision) => {
          signal.removeEventListener("abort", onAbort);
          resolve(decision);
        };
        setPendingApproval(req);
      });
    },
    [],
  );

  const executePrompt = useCallback(
    async (baseMessages: ChatMessage[], targetConvId: string) => {
      const startedAt = Date.now();
      setStreaming(true);
      setStreamingText("");
      setLiveToolTraces([]);
      pendingTextRef.current = "";
      setStatusNotice(null);

      const controller = new AbortController();
      abortRef.current = controller;

      const systemParts: string[] = [];
      if (activeSystemPrompt) systemParts.push(activeSystemPrompt);
      if (workspaceContext) systemParts.push(`Workspace Context:\n${workspaceContext}`);

      const includeBrowserTools = workspaceMode === "browser" && workspaceFiles.length > 0;
      const availableTools: McpToolDefinition[] = [
        ...(includeBrowserTools ? WORKSPACE_FS_TOOLS : []),
        ...(mcpProxyConnected ? externalMcpTools : []),
      ];
      const toolsPrompt = formatToolsPrompt(availableTools, false);
      if (toolsPrompt) {
        systemParts.push(toolsPrompt);
      }

      const payload: LlmMessage[] = [];
      if (systemParts.length > 0) {
        payload.push({ role: "system", content: systemParts.join("\n\n") });
      }
      for (const m of baseMessages) {
        if (!m.error) {
          payload.push({ role: m.role, content: m.text });
        }
      }

      const flushUi = () => {
        rafRef.current = null;
        if (targetConvId === activeIdRef.current) {
          setStreamingText(pendingTextRef.current);
        }
      };

      const toolTraces: ToolTraceEntry[] = [];
      const recentCalls: Array<{ key: string; isError: boolean }> = [];
      const maxRounds = Math.max(5, Math.min(50, settings.maxToolRounds || 25));

      const finishUi = () => {
        if (targetConvId === activeIdRef.current) {
          setStatusNotice(null);
          setStreamingText("");
          setLiveToolTraces([]);
          setStreaming(false);
        }
      };

      const runRound = async (roundPayload: LlmMessage[], round: number): Promise<void> => {
        let fullResponse = "";
        let nativeToolCalls: ToolCallRequest[] = [];
        const outcome: { status: "complete" | "error" | "abort"; error: Error | null } = {
          status: "complete",
          error: null,
        };

        const compactedPayload = compactToolHistory(roundPayload, 4);

        await streamCompletion(
          compactedPayload,
          effectiveSettings,
          {
            onChunk: (chunk) => {
              fullResponse += chunk;
              const display = fullResponse
                .replace(/<tool_call>[\s\S]*?(<\/tool_call>|$)/gi, "")
                .trim();
              pendingTextRef.current = display;
              if (targetConvId === activeIdRef.current && rafRef.current === null) {
                rafRef.current = requestAnimationFrame(flushUi);
              }
            },
            onToolCalls: (calls) => {
              nativeToolCalls = calls;
            },
            onComplete: () => {
              outcome.status = "complete";
            },
            onError: (err) => {
              outcome.status = "error";
              outcome.error = err;
            },
            onAbort: () => {
              outcome.status = "abort";
            },
          },
          controller.signal,
          availableTools,
        );

        if (rafRef.current !== null) {
          cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }

        if (outcome.status === "error") {
          const errMsg: ChatMessage = {
            id: makeId(),
            role: "assistant",
            text: `**Request failed:** ${outcome.error?.message || "Unknown error"}`,
            timestamp: Date.now(),
            model: settings.model,
            agent: activeAgentName,
            error: true,
            toolCalls: toolTraces.length > 0 ? [...toolTraces] : undefined,
          };
          updateMessages(targetConvId, [...baseMessages, errMsg]);
          finishUi();
          return;
        }

        if (outcome.status === "abort") {
          const abortedMsg: ChatMessage = {
            id: makeId(),
            role: "assistant",
            text: `${fullResponse}\n\n*[Stopped]*`.trim(),
            timestamp: Date.now(),
            model: settings.model,
            agent: activeAgentName,
            toolCalls: toolTraces.length > 0 ? [...toolTraces] : undefined,
          };
          updateMessages(targetConvId, [...baseMessages, abortedMsg]);
          finishUi();
          return;
        }

        const fallbackCalls = nativeToolCalls.length === 0 ? parseToolCalls(fullResponse) : [];
        const requestedCalls: ToolCallRequest[] =
          nativeToolCalls.length > 0
            ? nativeToolCalls
            : fallbackCalls.map((fc) => ({
                id: makeId(),
                name: fc.name,
                arguments: fc.arguments,
              }));

        const validCalls =
          round < maxRounds
            ? requestedCalls.filter((c) => availableTools.some((t) => t.name === c.name))
            : [];

        if (validCalls.length > 0) {
          const toolMessages: LlmMessage[] = [];
          let mutatedWorkspace = false;

          for (const call of validCalls) {
            const risk = getToolRisk(call.name);
            const traceId = makeId();
            const runningEntry: ToolTraceEntry = {
              id: traceId,
              name: call.name,
              args: call.arguments,
              status: "running",
              summary: "Running...",
            };
            toolTraces.push(runningEntry);
            if (targetConvId === activeIdRef.current) {
              setLiveToolTraces([...toolTraces]);
              setStatusNotice(`Running tool ${call.name}...`);
            }

            let approved = true;
            if (
              shouldRequireApproval(
                call.name,
                call.arguments,
                settings.approvalMode,
                approvedToolsRef.current,
                approvedCommandPrefixesRef.current,
              )
            ) {
              if (targetConvId === activeIdRef.current) {
                setStatusNotice(`Awaiting approval for ${call.name}...`);
              }
              let beforeContent: string | undefined;
              let afterContent: string | undefined;
              const filePath =
                typeof call.arguments.path === "string" ? call.arguments.path : undefined;

              if (call.name === "edit_workspace_file" && filePath) {
                try {
                  const previewRaw = await callMcpTool(
                    activeBridgeUrl,
                    "edit_workspace_file",
                    { ...call.arguments, preview: true },
                    controller.signal,
                    settings.bridgeToken,
                  );
                  const preview = JSON.parse(previewRaw) as { before?: string; after?: string };
                  beforeContent = preview.before;
                  afterContent = preview.after;
                } catch {
                  // Fallback to showing args if preview fails
                }
              } else if (call.name === "write_workspace_file" && filePath) {
                afterContent = String(call.arguments.content ?? "");
                if (workspaceMode === "browser") {
                  const normalizedTarget = normalizeWorkspacePath(filePath);
                  const existingLocal = workspaceFiles.find(
                    (f) => normalizeWorkspacePath(f.path) === normalizedTarget,
                  );
                  beforeContent = existingLocal?.content ?? "";
                } else if (!hasKnownWorkspacePath(filePath, knownFilePaths)) {
                  beforeContent = "";
                } else {
                  try {
                    const existing = await fetchBridgeWorkspaceFile(
                      activeBridgeUrl,
                      filePath,
                      controller.signal,
                    );
                    beforeContent = existing.content;
                  } catch {
                    beforeContent = "";
                  }
                }
              }

              const command =
                call.name === "run_workspace_command"
                  ? String(call.arguments.command || "")
                  : undefined;
              const sessionPrefixCandidate = command ? extractCommandPrefix(command) : undefined;

              const decision = await waitForApproval(
                {
                  id: traceId,
                  toolName: call.name,
                  risk,
                  args: call.arguments,
                  cwd: typeof call.arguments.cwd === "string" ? call.arguments.cwd : ".",
                  command,
                  filePath,
                  beforeContent,
                  afterContent,
                  sessionPrefixCandidate: sessionPrefixCandidate || undefined,
                },
                controller.signal,
              );

              if (decision === "session") {
                if (call.name === "run_workspace_command" && sessionPrefixCandidate) {
                  approvedCommandPrefixesRef.current.add(sessionPrefixCandidate);
                } else {
                  approvedToolsRef.current.add(call.name);
                }
              } else if (decision === "reject") {
                approved = false;
              }
            }

            let toolResult = "";
            let toolStatus: ToolTraceEntry["status"] = "ok";

            if (!approved) {
              toolStatus = "rejected";
              toolResult = "User rejected tool execution.";
            } else {
              try {
                if (includeBrowserTools && WORKSPACE_FS_TOOLS.some((t) => t.name === call.name)) {
                  toolResult = executeWorkspaceTool(call.name, call.arguments, workspaceFiles);
                } else {
                  toolResult = await callMcpTool(
                    activeBridgeUrl,
                    call.name,
                    call.arguments,
                    controller.signal,
                    settings.bridgeToken,
                  );
                }
                if (risk === "write" || risk === "exec") {
                  mutatedWorkspace = true;
                }
              } catch (err: unknown) {
                toolStatus = "error";
                toolResult = `Tool error: ${err instanceof Error ? err.message : String(err)}`;
              }
            }

            const idx = toolTraces.findIndex((t) => t.id === traceId);
            if (idx !== -1) {
              toolTraces[idx] = {
                ...toolTraces[idx],
                status: toolStatus,
                summary: toolResult.length > 180 ? `${toolResult.slice(0, 180)}...` : toolResult,
              };
            }
            if (targetConvId === activeIdRef.current) {
              setLiveToolTraces([...toolTraces]);
            }

            recentCalls.push({
              key: `${call.name}:${JSON.stringify(call.arguments)}`,
              isError: toolStatus === "error",
            });

            toolMessages.push({
              role: "tool",
              toolCallId: call.id,
              toolName: call.name,
              content: toolResult,
            });
          }

          if (mutatedWorkspace) {
            onWorkspaceMutated?.();
          }

          const loopViolation = detectLoopViolation(recentCalls);
          if (loopViolation) {
            const stoppedMsg: ChatMessage = {
              id: makeId(),
              role: "assistant",
              text: `${fullResponse ? `${fullResponse}\n\n` : ""}**${loopViolation}**`,
              timestamp: Date.now(),
              durationMs: Date.now() - startedAt,
              model: settings.model,
              agent: activeAgentName,
              error: true,
              toolCalls: [...toolTraces],
            };
            updateMessages(targetConvId, [...baseMessages, stoppedMsg]);
            finishUi();
            return;
          }

          pendingTextRef.current = "";
          if (targetConvId === activeIdRef.current) {
            setStreamingText("");
          }

          await runRound(
            [
              ...roundPayload,
              {
                role: "assistant",
                content: fullResponse,
                toolCalls: validCalls,
              },
              ...toolMessages,
            ],
            round + 1,
          );
          return;
        }

        const assistantMsg: ChatMessage = {
          id: makeId(),
          role: "assistant",
          text:
            fullResponse ||
            (round >= maxRounds ? `Reached max tool rounds (${maxRounds}).` : "(empty response)"),
          timestamp: Date.now(),
          durationMs: Date.now() - startedAt,
          model: settings.model,
          agent: activeAgentName,
          toolCalls: toolTraces.length > 0 ? [...toolTraces] : undefined,
        };
        updateMessages(targetConvId, [...baseMessages, assistantMsg]);
        finishUi();
      };

      await runRound(payload, 0);
    },
    [
      activeAgentName,
      activeBridgeUrl,
      activeIdRef,
      activeSystemPrompt,
      effectiveSettings,
      externalMcpTools,
      mcpProxyConnected,
      onWorkspaceMutated,
      settings.approvalMode,
      settings.bridgeToken,
      settings.maxToolRounds,
      settings.model,
      updateMessages,
      waitForApproval,
      workspaceContext,
      workspaceFiles,
      knownFilePaths,
      workspaceMode,
    ],
  );

  return {
    streaming,
    streamingText,
    statusNotice,
    liveToolTraces,
    pendingApproval,
    resolveApproval,
    stopGeneration,
    executePrompt,
  };
}
