import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CapabilitiesPanel } from "../components/forge/CapabilitiesPanel";
import { CommandPalette } from "../components/forge/CommandPalette";
import { ContextInspector } from "../components/forge/ContextInspector";
import { FileViewerModal } from "../components/forge/FileViewerModal";
import { ForgeIcon } from "../components/forge/ForgeIcon";
import { MessageContent } from "../components/forge/MessageContent";
import { SettingsModal } from "../components/forge/SettingsModal";
import { computeLineDiff } from "../lib/lineDiff";
import { useForgeConversations, deriveTitle, makeId } from "../hooks/useForgeConversations";
import { useForgeSettings } from "../hooks/useForgeSettings";
import { buildWorkspaceContext, useForgeWorkspace } from "../hooks/useForgeWorkspace";
import { AGENT_PRESETS, DEFAULT_MCP_SERVERS } from "../lib/agentPresets";
import {
  fetchAvailableModels,
  probeOllamaWithFallbacks,
  streamCompletion,
  type LlmMessage,
  type ToolCallRequest,
} from "../lib/llmStream";
import {
  WORKSPACE_FS_TOOLS,
  addMcpServer,
  callMcpTool,
  executeWorkspaceTool,
  fetchMcpServers,
  fetchMcpTools,
  formatToolsPrompt,
  parseToolCall,
  reloadMcpServers,
  toggleMcpServer,
  type McpServerStatusItem,
  type McpToolDefinition,
} from "../lib/mcpClient";
import type { ChatMessage, NavSection, ToolTraceEntry, WorkspaceFile } from "../types/forge";

export const Route = createFileRoute("/")({ component: ForgeHome });

const NAV_ITEMS: { label: NavSection; icon: string }[] = [
  { label: "Chat", icon: "chat" },
  { label: "Sub-agents", icon: "agent" },
  { label: "MCP Servers", icon: "server" },
  { label: "Projects", icon: "folder" },
  { label: "Models", icon: "code" },
  { label: "History", icon: "search" },
];

const EMPTY_MESSAGES: ChatMessage[] = [];

export function ForgeHome() {
  const { settings, updateSetting, setProvider, hydrated: settingsHydrated } = useForgeSettings();
  const [activeAgent, setActiveAgent] = useState(AGENT_PRESETS[0]);
  const {
    conversations,
    activeId,
    setActiveId,
    startNewChat,
    updateMessages,
    deleteConversation,
    clearAllConversations,
    hydrated: convsHydrated,
  } = useForgeConversations(settings.model, activeAgent.name);

  const workspace = useForgeWorkspace();

  const [activeNav, setActiveNav] = useState<NavSection>("Chat");
  const [input, setInput] = useState("");
  const [contextOpen, setContextOpen] = useState(true);
  const [agentOpen, setAgentOpen] = useState(false);
  const [mcpOpen, setMcpOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const [isNarrowInspector, setIsNarrowInspector] = useState(false);
  const [isMobileNav, setIsMobileNav] = useState(false);
  const [pendingApply, setPendingApply] = useState<{ path: string; code: string } | null>(null);
  const [applyViewMode, setApplyViewMode] = useState<"diff" | "full">("diff");
  const [viewedFile, setViewedFile] = useState<WorkspaceFile | null>(null);

  const [streaming, setStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [healthStatus, setHealthStatus] = useState<"checking" | "online" | "offline">("checking");
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [externalMcpTools, setExternalMcpTools] = useState<McpToolDefinition[]>([]);
  const [mcpServerItems, setMcpServerItems] = useState<McpServerStatusItem[]>([]);
  const [mcpProxyConnected, setMcpProxyConnected] = useState(false);
  const [resolvedOllamaUrl, setResolvedOllamaUrl] = useState<string | null>(null);
  const [newMcpName, setNewMcpName] = useState("");
  const [newMcpTarget, setNewMcpTarget] = useState("");

  const abortRef = useRef<AbortController | null>(null);
  const rafRef = useRef<number | null>(null);
  const pendingTextRef = useRef("");
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const healthSeqRef = useRef(0);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const activeConversation = conversations[activeId];
  const messages = activeConversation ? activeConversation.messages : EMPTY_MESSAGES;

  const sortedConversations = useMemo(
    () => Object.values(conversations).sort((a, b) => b.updatedAt - a.updatedAt),
    [conversations],
  );

  const modelOptions = useMemo(() => {
    const set = new Set<string>(availableModels);
    if (settings.model) set.add(settings.model);
    return Array.from(set);
  }, [availableModels, settings.model]);

  const effectiveSettings = useMemo(() => {
    if (settings.provider === "ollama" && resolvedOllamaUrl) {
      return { ...settings, baseUrl: resolvedOllamaUrl };
    }
    return settings;
  }, [settings, resolvedOllamaUrl]);

  const refreshModelsAndHealth = useCallback(async () => {
    const seq = ++healthSeqRef.current;
    setHealthStatus("checking");
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 4500);
    try {
      let models: string[];
      if (settings.provider === "ollama") {
        const probe = await probeOllamaWithFallbacks(
          settings.baseUrl,
          settings.mcpProxyUrl,
          controller.signal,
        );
        if (seq !== healthSeqRef.current) return;
        models = probe.models;
        setResolvedOllamaUrl(probe.resolvedBaseUrl);
        if (probe.viaBridge) {
          setStatusNotice(`Ollama connected via local bridge (${probe.resolvedBaseUrl})`);
        } else {
          setStatusNotice(null);
        }
      } else {
        const fetched = await fetchAvailableModels(settings, controller.signal);
        if (seq !== healthSeqRef.current) return;
        setResolvedOllamaUrl(null);
        setStatusNotice(null);
        models = fetched;
      }
      setAvailableModels(models);
      if (models.length > 0 && !settings.model.trim()) {
        updateSetting("model", models[0]);
      }
      setHealthStatus("online");
    } catch (err: unknown) {
      if (seq !== healthSeqRef.current) return;
      setResolvedOllamaUrl(null);
      setHealthStatus("offline");
      if (settings.provider === "ollama") {
        const msg = err instanceof Error ? err.message : "Ollama not detected.";
        setStatusNotice(`Ollama offline: ${msg}`);
      }
    } finally {
      window.clearTimeout(timeout);
    }
  }, [settings, updateSetting]);

  useEffect(() => {
    if (!settingsHydrated) return;
    void refreshModelsAndHealth();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsHydrated, settings.provider, settings.baseUrl]);

  const activeBridgeUrl = useMemo(
    () => settings.mcpProxyUrl.trim().replace(/\/$/, "") || "http://127.0.0.1:4571",
    [settings.mcpProxyUrl],
  );

  const refreshMcpState = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const [tools, servers] = await Promise.all([
          fetchMcpTools(activeBridgeUrl, signal),
          fetchMcpServers(activeBridgeUrl, signal),
        ]);
        setExternalMcpTools(tools);
        setMcpServerItems(servers);
        setMcpProxyConnected(true);
      } catch {
        setExternalMcpTools([]);
        setMcpServerItems([]);
        setMcpProxyConnected(false);
      }
    },
    [activeBridgeUrl],
  );

  useEffect(() => {
    if (!settingsHydrated) return;
    const controller = new AbortController();
    void refreshMcpState(controller.signal);
    return () => controller.abort();
  }, [settingsHydrated, refreshMcpState]);

  useEffect(() => {
    const mqInspector = window.matchMedia("(max-width: 860px)");
    const mqNav = window.matchMedia("(max-width: 700px)");
    const sync = () => {
      setIsNarrowInspector(mqInspector.matches);
      setIsMobileNav(mqNav.matches);
      if (!mqInspector.matches) setMobileInspectorOpen(false);
      if (!mqNav.matches) setMobileNavOpen(false);
    };
    sync();
    mqInspector.addEventListener("change", sync);
    mqNav.addEventListener("change", sync);
    window.addEventListener("resize", sync);
    return () => {
      mqInspector.removeEventListener("change", sync);
      mqNav.removeEventListener("change", sync);
      window.removeEventListener("resize", sync);
    };
  }, []);

  const inspectorVisible = isNarrowInspector ? mobileInspectorOpen : contextOpen;

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "auto" });
  }, [messages.length, streamingText]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      abortRef.current?.abort();
    };
  }, []);

  const handleNewChat = useCallback(() => {
    abortRef.current?.abort();
    startNewChat(settings.model, activeAgent.name);
    setActiveNav("Chat");
    setStreamingText("");
    setStreaming(false);
  }, [startNewChat, settings.model, activeAgent.name]);

  // Global keyboard shortcuts: Cmd/Ctrl+K (palette), Cmd/Ctrl+N (new chat), Escape (stop stream)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        handleNewChat();
      } else if (e.key === "Escape" && streaming) {
        abortRef.current?.abort();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleNewChat, streaming]);

  const executePrompt = useCallback(
    async (baseMessages: ChatMessage[], targetConvId: string) => {
      const startedAt = Date.now();
      setStreaming(true);
      setStreamingText("");
      pendingTextRef.current = "";
      setStatusNotice(null);

      const controller = new AbortController();
      abortRef.current = controller;

      const systemParts: string[] = [];
      const customSystem = settings.systemPrompt.trim() || activeAgent.systemPrompt;
      if (customSystem) systemParts.push(customSystem);

      const workspaceContext = buildWorkspaceContext(
        workspace.files,
        workspace.includedPaths,
        workspace.selectedPath,
        settings.contextCharBudget,
      );
      if (workspaceContext) {
        systemParts.push(`Workspace Context:\n${workspaceContext}`);
      }

      const availableTools: McpToolDefinition[] = [
        ...(workspace.files.length > 0 ? WORKSPACE_FS_TOOLS : []),
        ...(mcpProxyConnected ? externalMcpTools : []),
      ];
      const toolsPrompt = formatToolsPrompt(availableTools);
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

      const runRound = async (roundPayload: LlmMessage[], round: number): Promise<void> => {
        let fullResponse = "";
        let nativeToolCalls: ToolCallRequest[] = [];
        const outcome: { status: "complete" | "error" | "abort"; error: Error | null } = {
          status: "complete",
          error: null,
        };

        await streamCompletion(
          roundPayload,
          effectiveSettings,
          {
            onChunk: (chunk) => {
              fullResponse += chunk;
              // Suppress raw <tool_call> XML from flashing in the chat stream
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
            error: true,
          };
          updateMessages(targetConvId, [...baseMessages, errMsg]);
          if (targetConvId === activeIdRef.current) {
            setStatusNotice(null);
            setStreamingText("");
            setStreaming(false);
          }
          return;
        }

        if (outcome.status === "abort") {
          const abortedMsg: ChatMessage = {
            id: makeId(),
            role: "assistant",
            text: `${fullResponse}\n\n*[Stopped]*`.trim(),
            timestamp: Date.now(),
            model: settings.model,
            agent: activeAgent.name,
            toolCalls: toolTraces.length > 0 ? toolTraces : undefined,
          };
          updateMessages(targetConvId, [...baseMessages, abortedMsg]);
          if (targetConvId === activeIdRef.current) {
            setStatusNotice(null);
            setStreamingText("");
            setStreaming(false);
          }
          return;
        }

        const fallbackCall = nativeToolCalls.length === 0 ? parseToolCall(fullResponse) : null;
        const requestedCalls: ToolCallRequest[] =
          nativeToolCalls.length > 0
            ? nativeToolCalls
            : fallbackCall
              ? [{ id: makeId(), name: fallbackCall.name, arguments: fallbackCall.arguments }]
              : [];

        const validCalls =
          round < 5
            ? requestedCalls.filter((c) => availableTools.some((t) => t.name === c.name))
            : [];

        if (validCalls.length > 0) {
          const toolMessages: LlmMessage[] = [];
          for (const call of validCalls) {
            if (targetConvId === activeIdRef.current) {
              setStatusNotice(`Running tool ${call.name}...`);
            }
            let toolResult = "";
            let toolStatus: "ok" | "error" = "ok";
            try {
              if (WORKSPACE_FS_TOOLS.some((t) => t.name === call.name)) {
                toolResult = executeWorkspaceTool(call.name, call.arguments, workspace.files);
              } else {
                toolResult = await callMcpTool(
                  activeBridgeUrl,
                  call.name,
                  call.arguments,
                  controller.signal,
                );
              }
            } catch (err: unknown) {
              toolStatus = "error";
              toolResult = `Tool error: ${err instanceof Error ? err.message : String(err)}`;
            }
            toolTraces.push({
              name: call.name,
              args: call.arguments,
              status: toolStatus,
              summary: toolResult.length > 160 ? `${toolResult.slice(0, 160)}...` : toolResult,
            });
            toolMessages.push({
              role: "tool",
              toolCallId: call.id,
              toolName: call.name,
              content: toolResult,
            });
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
          text: fullResponse || "(empty response)",
          timestamp: Date.now(),
          durationMs: Date.now() - startedAt,
          model: settings.model,
          agent: activeAgent.name,
          toolCalls: toolTraces.length > 0 ? toolTraces : undefined,
        };
        updateMessages(targetConvId, [...baseMessages, assistantMsg]);
        if (targetConvId === activeIdRef.current) {
          setStatusNotice(null);
          setStreamingText("");
          setStreaming(false);
        }
      };

      await runRound(payload, 0);
    },
    [
      settings,
      effectiveSettings,
      activeBridgeUrl,
      activeAgent,
      workspace.files,
      workspace.includedPaths,
      workspace.selectedPath,
      mcpProxyConnected,
      externalMcpTools,
      updateMessages,
    ],
  );

  const sendMessage = () => {
    const value = input.trim();
    if (!value || streaming || !activeId) return;

    const userMsg: ChatMessage = {
      id: makeId(),
      role: "user",
      text: value,
      timestamp: Date.now(),
    };
    const nextMessages = [...messages, userMsg];
    const nextTitle = messages.length === 0 ? deriveTitle(value) : undefined;
    updateMessages(activeId, nextMessages, nextTitle);
    setInput("");
    setActiveNav("Chat");
    void executePrompt(nextMessages, activeId);
  };

  const handleOpenDirectory = async () => {
    try {
      await workspace.openDirectory();
    } catch (err: unknown) {
      setStatusNotice(err instanceof Error ? err.message : "Could not open folder.");
    }
  };

  const pendingApplyDiff = useMemo(() => {
    if (!pendingApply) return [];
    const existing = workspace.files.find((f) => f.path === pendingApply.path)?.content ?? "";
    return computeLineDiff(existing, pendingApply.code);
  }, [pendingApply, workspace.files]);

  const handleApplyCode = (code: string) => {
    if (!workspace.selectedPath) return;
    setApplyViewMode("diff");
    setPendingApply({ path: workspace.selectedPath, code });
  };

  const confirmApplyCode = async () => {
    if (!pendingApply) return;
    const { path, code } = pendingApply;
    setPendingApply(null);
    try {
      const { persistedToDisk } = await workspace.applyCodeToFile(path, code);
      setStatusNotice(
        persistedToDisk
          ? `Applied code to ${path}`
          : `Updated in-memory copy of ${path} (upload mode)`,
      );
    } catch (err: unknown) {
      setStatusNotice(err instanceof Error ? err.message : "Failed to apply code.");
    }
  };

  const mcpServers = useMemo(() => {
    return DEFAULT_MCP_SERVERS.map((s) => {
      if (s.name === "workspace-fs") {
        return {
          ...s,
          toolsCount: workspace.files.length > 0 ? WORKSPACE_FS_TOOLS.length : 0,
          status: (workspace.files.length > 0 ? "in-browser" : "disconnected") as
            "in-browser" | "disconnected",
        };
      }
      return {
        ...s,
        toolsCount: mcpProxyConnected ? externalMcpTools.length : 0,
        status: (mcpProxyConnected ? "connected" : "disconnected") as "connected" | "disconnected",
      };
    });
  }, [workspace.files.length, mcpProxyConnected, externalMcpTools.length]);

  if (!settingsHydrated || !convsHydrated) {
    return <main className="forge-shell" />;
  }

  return (
    <main className="forge-shell">
      <header className="topbar">
        <div className="brand">
          <button
            type="button"
            className="icon-btn mobile-nav-btn"
            aria-label="Toggle navigation"
            onClick={() => setMobileNavOpen((v) => !v)}
          >
            <ForgeIcon name="menu" />
          </button>
          <span className="brand-mark">F</span>
          <span>FORGE</span>
          <small>DYNAMIC CODE INTELLIGENCE</small>
        </div>
        <button
          type="button"
          className="top-status"
          onClick={() => void refreshModelsAndHealth()}
          title="Click to re-check provider connection"
        >
          <span className={`status-dot ${healthStatus}`} />
          {settings.provider} <span className="slash">/</span>{" "}
          {healthStatus === "online"
            ? "Connected"
            : healthStatus === "checking"
              ? "Checking..."
              : "Offline"}
        </button>
        <div className="top-actions">
          <button
            type="button"
            className="icon-btn mobile-inspector-btn"
            aria-label="Toggle project scope"
            title="Project Scope"
            onClick={() => setMobileInspectorOpen((v) => !v)}
          >
            <ForgeIcon name="folder" />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Command Palette"
            title="Command Palette (Ctrl/Cmd + K)"
            onClick={() => setPaletteOpen(true)}
          >
            <ForgeIcon name="search" />
          </button>
          <button
            type="button"
            className="avatar"
            onClick={() => setSettingsOpen(true)}
            title="Settings"
          >
            {settings.userInitials || "ME"}
          </button>
        </div>
      </header>

      <div className={contextOpen ? "workspace" : "workspace inspector-collapsed"}>
        {((isMobileNav && mobileNavOpen) || (isNarrowInspector && mobileInspectorOpen)) && (
          <div
            className="drawer-backdrop"
            onClick={() => {
              setMobileNavOpen(false);
              setMobileInspectorOpen(false);
            }}
          />
        )}
        <aside className={mobileNavOpen ? "sidebar mobile-open" : "sidebar"}>
          <button type="button" className="new-chat" onClick={handleNewChat}>
            <ForgeIcon name="plus" /> New chat <kbd>⌘ N</kbd>
          </button>

          <nav>
            {NAV_ITEMS.map((item) => (
              <button
                type="button"
                key={item.label}
                className={activeNav === item.label ? "nav-item active" : "nav-item"}
                onClick={() => {
                  setActiveNav(item.label);
                  setMobileNavOpen(false);
                }}
              >
                <ForgeIcon name={item.icon} /> {item.label}
              </button>
            ))}
          </nav>

          <div className="sidebar-label">WORKSPACE</div>
          <button
            type="button"
            className="project-card"
            onClick={() => {
              if (isNarrowInspector) {
                setMobileInspectorOpen(true);
              } else {
                setContextOpen(true);
              }
              setActiveNav("Chat");
              setMobileNavOpen(false);
            }}
            title="Open Project Scope Inspector"
          >
            <div className="project-icon">⌘</div>
            <div>
              <strong>{workspace.workspaceName}</strong>
              <span>{workspace.files.length} files loaded</span>
            </div>
            <span className="chevron">›</span>
          </button>

          <div className="sidebar-label recent-label">RECENT</div>
          <div className="recent-list">
            {sortedConversations.slice(0, 6).map((c) => (
              <button
                type="button"
                key={c.id}
                className={c.id === activeId ? "recent active" : "recent"}
                onClick={() => {
                  setActiveId(c.id);
                  setActiveNav("Chat");
                }}
                title={c.title}
              >
                {c.title}
              </button>
            ))}
          </div>

          <div className="sidebar-bottom">
            <button type="button" className="nav-item" onClick={() => setSettingsOpen(true)}>
              <ForgeIcon name="settings" /> Settings
            </button>
            <div className="runtime-mini">
              <span className={`status-dot ${healthStatus}`} />
              <div>
                <strong>{settings.provider}</strong>
                <span>{settings.model}</span>
              </div>
            </div>
          </div>
        </aside>

        <section className="chat-panel">
          <div className="chat-head">
            <div>
              <span className="eyebrow">{activeNav.toUpperCase()}</span>
              <h1>{activeNav === "Chat" ? activeAgent.name : activeNav}</h1>
            </div>
            <div className="head-actions">
              <button
                type="button"
                className={agentOpen ? "cap-btn active" : "cap-btn"}
                onClick={() => {
                  setAgentOpen(!agentOpen);
                  setMcpOpen(false);
                }}
              >
                ✦ Sub-agents
              </button>
              <button
                type="button"
                className={mcpOpen ? "cap-btn active" : "cap-btn"}
                onClick={() => {
                  setMcpOpen(!mcpOpen);
                  setAgentOpen(false);
                }}
              >
                ◈ MCP
              </button>
              <button
                type="button"
                className={inspectorVisible ? "cap-btn active" : "cap-btn"}
                onClick={() => {
                  if (isNarrowInspector) {
                    setMobileInspectorOpen((v) => !v);
                  } else {
                    setContextOpen((v) => !v);
                  }
                }}
                title="Toggle Project Scope Inspector"
              >
                ◫ Context
              </button>
              <div className="model-picker">
                <span className={`tiny-dot ${healthStatus}`} />
                <select
                  aria-label="Select model"
                  value={settings.model}
                  onChange={(e) => updateSetting("model", e.target.value)}
                >
                  {modelOptions.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="cap-strip">
            <span>
              <b>{AGENT_PRESETS.length}</b> agents ready
            </span>
            <span>
              <b>{mcpServers.filter((m) => m.status !== "disconnected").length}</b> MCP active
            </span>
            {statusNotice && <span className="cap-notice">{statusNotice}</span>}
            <span className="cap-local">{settings.provider.toUpperCase()}</span>
          </div>

          <CapabilitiesPanel
            agentOpen={agentOpen}
            mcpOpen={mcpOpen}
            agents={AGENT_PRESETS}
            activeAgent={activeAgent}
            mcpServers={mcpServers}
            providerLabel={settings.provider}
            onSelectAgent={(a) => setActiveAgent(a)}
            onUseAgent={(a) => {
              setActiveAgent(a);
              setAgentOpen(false);
              setInput((prev) => prev || `Using ${a.name}: `);
            }}
            onClose={() => {
              setAgentOpen(false);
              setMcpOpen(false);
            }}
          />

          {activeNav === "History" ? (
            <div className="view-pane">
              <div className="view-header">
                <h3>Conversation History ({sortedConversations.length})</h3>
                <button type="button" className="scope-btn" onClick={clearAllConversations}>
                  Clear All
                </button>
              </div>
              <div className="history-list">
                {sortedConversations.map((c) => (
                  <div key={c.id} className="history-row">
                    <button
                      type="button"
                      className="history-open"
                      onClick={() => {
                        setActiveId(c.id);
                        setActiveNav("Chat");
                      }}
                    >
                      <strong>{c.title}</strong>
                      <span>
                        {c.messages.length} messages · {c.model}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => deleteConversation(c.id)}
                      title="Delete conversation"
                    >
                      <ForgeIcon name="trash" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : activeNav === "Models" ? (
            <div className="view-pane">
              <div className="view-header">
                <h3>Available Models ({modelOptions.length})</h3>
                <button
                  type="button"
                  className="scope-btn"
                  onClick={() => void refreshModelsAndHealth()}
                >
                  Refresh
                </button>
              </div>
              <div className="history-list">
                {modelOptions.map((m) => (
                  <button
                    type="button"
                    key={m}
                    className={settings.model === m ? "history-row active" : "history-row"}
                    onClick={() => {
                      updateSetting("model", m);
                      setActiveNav("Chat");
                    }}
                  >
                    <strong>{m}</strong>
                    <span>{settings.model === m ? "Active" : "Click to select"}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : activeNav === "Sub-agents" ? (
            <div className="view-pane">
              <div className="view-header">
                <h3>Sub-agents</h3>
              </div>
              <div className="agent-grid">
                {AGENT_PRESETS.map((a) => (
                  <button
                    type="button"
                    key={a.id}
                    className={activeAgent.id === a.id ? "agent-card active" : "agent-card"}
                    onClick={() => {
                      setActiveAgent(a);
                      setActiveNav("Chat");
                    }}
                  >
                    <span className="agent-icon">✦</span>
                    <div>
                      <strong>{a.name}</strong>
                      <p>{a.description}</p>
                    </div>
                    <span className="agent-status">
                      {activeAgent.id === a.id ? "ACTIVE" : "SELECT"}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : activeNav === "MCP Servers" ? (
            <div className="view-pane">
              <div className="view-header">
                <h3>MCP Servers ({mcpProxyConnected ? mcpServerItems.length + 1 : 1})</h3>
                <div style={{ display: "flex", gap: "8px" }}>
                  <button
                    type="button"
                    className="scope-btn"
                    onClick={() => {
                      void reloadMcpServers(activeBridgeUrl)
                        .then((servers) => {
                          setMcpServerItems(servers);
                          return refreshMcpState();
                        })
                        .catch((err: unknown) =>
                          setStatusNotice(
                            err instanceof Error ? err.message : "Could not reach MCP bridge.",
                          ),
                        );
                    }}
                  >
                    Reload
                  </button>
                  <button type="button" className="scope-btn" onClick={() => setSettingsOpen(true)}>
                    Bridge URL
                  </button>
                </div>
              </div>
              <div className="mcp-list">
                <div className="mcp-card">
                  <div className="mcp-icon">◈</div>
                  <div className="mcp-copy">
                    <strong>workspace-fs</strong>
                    <p>Read and search files loaded into the browser workspace</p>
                  </div>
                  <span className="mcp-tools">
                    {workspace.files.length > 0 ? WORKSPACE_FS_TOOLS.length : 0} tools
                  </span>
                  <span className="mcp-status">
                    ● {workspace.files.length > 0 ? "in-browser" : "disconnected"}
                  </span>
                </div>
                {mcpServerItems.map((srv) => (
                  <div className="mcp-card" key={srv.name}>
                    <div className="mcp-icon">◈</div>
                    <div className="mcp-copy">
                      <strong>
                        {srv.name} ({srv.transport})
                      </strong>
                      <p>
                        {srv.error
                          ? srv.error
                          : srv.tools.map((t) => t.name).join(", ") || "No tools exposed"}
                      </p>
                    </div>
                    <span className="mcp-tools">{srv.toolsCount} tools</span>
                    <span className="mcp-status">● {srv.status}</span>
                    {srv.transport !== "builtin" && (
                      <button
                        type="button"
                        className="scope-btn"
                        style={{ flex: "none" }}
                        onClick={() => {
                          void toggleMcpServer(activeBridgeUrl, srv.name, srv.status !== "disabled")
                            .then(() => refreshMcpState())
                            .catch((err: unknown) =>
                              setStatusNotice(
                                err instanceof Error ? err.message : "Toggle failed.",
                              ),
                            );
                        }}
                      >
                        {srv.status === "disabled" ? "Enable" : "Disable"}
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {mcpProxyConnected && (
                <form
                  className="mcp-add-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const name = newMcpName.trim();
                    const target = newMcpTarget.trim();
                    if (!name || !target) return;
                    const config =
                      target.startsWith("http://") || target.startsWith("https://")
                        ? { url: target }
                        : (() => {
                            const parts = target.split(/\s+/);
                            return { command: parts[0], args: parts.slice(1) };
                          })();
                    void addMcpServer(activeBridgeUrl, name, config, "workspace")
                      .then(() => {
                        setNewMcpName("");
                        setNewMcpTarget("");
                        return refreshMcpState();
                      })
                      .catch((err: unknown) =>
                        setStatusNotice(err instanceof Error ? err.message : "Add server failed."),
                      );
                  }}
                >
                  <input
                    type="text"
                    value={newMcpName}
                    onChange={(e) => setNewMcpName(e.target.value)}
                    placeholder="Server name (e.g. filesystem)"
                    aria-label="MCP server name"
                  />
                  <input
                    type="text"
                    value={newMcpTarget}
                    onChange={(e) => setNewMcpTarget(e.target.value)}
                    placeholder="Command + args or https://... URL"
                    aria-label="MCP command or URL"
                  />
                  <button type="submit" className="scope-btn" style={{ flex: "none" }}>
                    Add Server
                  </button>
                </form>
              )}
            </div>
          ) : activeNav === "Projects" ? (
            <div className="view-pane">
              <div className="view-header">
                <h3>Workspace: {workspace.workspaceName}</h3>
                <button type="button" className="scope-btn" onClick={handleOpenDirectory}>
                  Open Folder
                </button>
              </div>
              <p className="empty-files">
                Loaded {workspace.files.length} files ({workspace.stats.tokensLabel} est. tokens).
                Use the right inspector to pin files into context.
              </p>
            </div>
          ) : (
            <>
              <div className="messages">
                {messages.length === 0 && !streaming && (
                  <div className="empty-chat">
                    <strong>Ready for any task</strong>
                    <p>
                      Ask a question, paste an error, or load a local folder in the right panel to
                      work with your codebase. Press <kbd>⌘ K</kbd> for commands.
                    </p>
                  </div>
                )}

                {messages.map((m) => (
                  <div
                    className={m.role === "user" ? "message user" : "message assistant"}
                    key={m.id}
                  >
                    {m.role === "assistant" && <div className="assistant-mark">F</div>}
                    <div className="message-body">
                      <div className="message-meta">
                        {m.role === "user" ? "YOU" : m.agent || "FORGE"}
                        <span>
                          {m.role === "assistant" && m.durationMs
                            ? `${m.model || settings.model} / ${(m.durationMs / 1000).toFixed(1)}s`
                            : "SENT"}
                        </span>
                      </div>
                      {m.toolCalls && m.toolCalls.length > 0 && (
                        <details className="tool-trace">
                          <summary>
                            Used {m.toolCalls.length} tool{m.toolCalls.length > 1 ? "s" : ""}:{" "}
                            {m.toolCalls.map((t) => t.name).join(", ")}
                          </summary>
                          <div className="tool-trace-list">
                            {m.toolCalls.map((t, tIdx) => (
                              <div
                                key={tIdx}
                                className={
                                  t.status === "error" ? "tool-trace-item error" : "tool-trace-item"
                                }
                              >
                                <strong>{t.name}</strong>({JSON.stringify(t.args)}) → {t.summary}
                              </div>
                            ))}
                          </div>
                        </details>
                      )}
                      <MessageContent
                        text={m.text}
                        activeFilePath={workspace.selectedPath}
                        onApplyCode={workspace.selectedPath ? handleApplyCode : undefined}
                      />
                    </div>
                  </div>
                ))}

                {streaming && (
                  <div className="message assistant">
                    <div className="assistant-mark pulse">F</div>
                    <div className="message-body">
                      <div className="message-meta">
                        {activeAgent.name} <span>STREAMING ({settings.model})</span>
                      </div>
                      {streamingText ? (
                        <MessageContent
                          text={streamingText}
                          activeFilePath={workspace.selectedPath}
                        />
                      ) : (
                        <div className="typing">
                          <i />
                          <i />
                          <i />
                        </div>
                      )}
                    </div>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>

              <div className="composer-wrap">
                <div className="composer">
                  <textarea
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        sendMessage();
                      }
                    }}
                    placeholder={`Ask ${activeAgent.name} anything...`}
                    rows={2}
                    disabled={streaming}
                  />
                  <div className="composer-foot">
                    <div className="context-pills">
                      <span>@{activeAgent.id}</span>
                      <span>{workspace.selectedPath || "no file selected"}</span>
                    </div>
                    {streaming ? (
                      <button
                        type="button"
                        className="send stop"
                        onClick={() => abortRef.current?.abort()}
                        aria-label="Stop"
                        title="Stop generating (Escape)"
                      >
                        <ForgeIcon name="stop" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="send"
                        onClick={sendMessage}
                        aria-label="Send"
                      >
                        <ForgeIcon name="send" />
                      </button>
                    )}
                  </div>
                </div>
                <div className="composer-note">
                  Enter to send · Shift + Enter for newline · Ctrl/Cmd + K for commands
                </div>
              </div>
            </>
          )}
        </section>

        <ContextInspector
          isOpen={inspectorVisible}
          mobileOpen={mobileInspectorOpen}
          workspaceName={workspace.workspaceName}
          files={workspace.files}
          selectedPath={workspace.selectedPath}
          includedPaths={workspace.includedPaths}
          stats={workspace.stats}
          settings={effectiveSettings}
          isLoading={workspace.isLoading}
          onSelectFile={(path) => workspace.setSelectedPath(path)}
          onViewFile={(file) => setViewedFile(file)}
          onToggleIncluded={workspace.toggleIncluded}
          onRemoveFile={workspace.removeFile}
          onClearWorkspace={workspace.clearWorkspace}
          onOpenDirectory={handleOpenDirectory}
          onAddFiles={(list) => void workspace.addFileList(list)}
          onClose={() => {
            setContextOpen(false);
            setMobileInspectorOpen(false);
          }}
        />
      </div>

      <footer className="statusbar">
        <span>
          <span className={`status-dot ${healthStatus}`} /> {settings.provider}
        </span>
        <span>{settings.model}</span>
        <span>{activeAgent.name}</span>
        <span className="status-spacer" />
        <span>{workspace.files.length} workspace files</span>
        <span>FORGE</span>
      </footer>

      <SettingsModal
        isOpen={settingsOpen}
        settings={settings}
        availableModels={modelOptions}
        onUpdateSetting={updateSetting}
        onChangeProvider={setProvider}
        onRefreshModels={() => void refreshModelsAndHealth()}
        onClose={() => setSettingsOpen(false)}
      />

      <CommandPalette
        isOpen={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        models={modelOptions}
        agents={AGENT_PRESETS}
        conversations={sortedConversations}
        onNewChat={handleNewChat}
        onSelectModel={(m) => updateSetting("model", m)}
        onSelectAgent={(a) => setActiveAgent(a)}
        onSelectConversation={(id) => {
          setActiveId(id);
          setActiveNav("Chat");
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenFolder={handleOpenDirectory}
      />

      {pendingApply && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Preview code apply"
          onClick={() => setPendingApply(null)}
        >
          <div className="modal-card modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="panel-title">
              <div>
                <span className="eyebrow">CONFIRM FILE WRITE</span>
                <h3>Apply to {pendingApply.path}</h3>
              </div>
              <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                <button
                  type="button"
                  className={applyViewMode === "diff" ? "cap-btn active" : "cap-btn"}
                  onClick={() => setApplyViewMode("diff")}
                >
                  Diff
                </button>
                <button
                  type="button"
                  className={applyViewMode === "full" ? "cap-btn active" : "cap-btn"}
                  onClick={() => setApplyViewMode("full")}
                >
                  Full Proposed
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setPendingApply(null)}
                  aria-label="Close preview"
                >
                  <ForgeIcon name="close" />
                </button>
              </div>
            </div>
            <div className="modal-body">
              {applyViewMode === "diff" ? (
                <div className="file-viewer-scroll">
                  {pendingApplyDiff.map((line, idx) => (
                    <div className={`fv-line diff-${line.type}`} key={idx}>
                      <span className="fv-num">
                        {line.type === "remove" ? "-" : line.type === "add" ? "+" : " "}
                      </span>
                      <span className="fv-text">{line.text || " "}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <pre className="apply-diff-pre">
                  <code>{pendingApply.code}</code>
                </pre>
              )}
              <div className="modal-actions">
                <button
                  type="button"
                  className="scope-btn"
                  style={{ flex: "none" }}
                  onClick={() => setPendingApply(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="code-btn apply"
                  style={{ padding: "6px 14px", fontSize: "11px" }}
                  onClick={() => void confirmApplyCode()}
                >
                  Confirm &amp; Write
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      <FileViewerModal
        file={viewedFile}
        onClose={() => setViewedFile(null)}
        onAskAboutFile={(path) => {
          workspace.setSelectedPath(path);
          setActiveNav("Chat");
          setInput((prev) => prev || `Explain and review ${path}: `);
        }}
      />
    </main>
  );
}
