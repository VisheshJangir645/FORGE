import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CapabilitiesPanel } from "../components/forge/CapabilitiesPanel";
import { CommandPalette } from "../components/forge/CommandPalette";
import { ContextInspector } from "../components/forge/ContextInspector";
import { ForgeIcon } from "../components/forge/ForgeIcon";
import { MessageContent } from "../components/forge/MessageContent";
import { SettingsModal } from "../components/forge/SettingsModal";
import { useForgeConversations, deriveTitle, makeId } from "../hooks/useForgeConversations";
import { useForgeSettings } from "../hooks/useForgeSettings";
import { buildWorkspaceContext, useForgeWorkspace } from "../hooks/useForgeWorkspace";
import { AGENT_PRESETS, DEFAULT_MCP_SERVERS } from "../lib/agentPresets";
import { fetchAvailableModels, streamCompletion, type LlmMessage } from "../lib/llmStream";
import type { ChatMessage, NavSection } from "../types/forge";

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

function ForgeHome() {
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

  const [streaming, setStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [healthStatus, setHealthStatus] = useState<"checking" | "online" | "offline">("checking");
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const rafRef = useRef<number | null>(null);
  const pendingTextRef = useRef("");
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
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

  const refreshModelsAndHealth = useCallback(async () => {
    setHealthStatus("checking");
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 4000);
    try {
      const models = await fetchAvailableModels(settings, controller.signal);
      setAvailableModels(models);
      if (models.length > 0 && !models.includes(settings.model)) {
        updateSetting("model", models[0]);
      }
      setHealthStatus("online");
    } catch {
      setHealthStatus("offline");
    } finally {
      window.clearTimeout(timeout);
    }
  }, [settings, updateSetting]);

  useEffect(() => {
    if (!settingsHydrated) return;
    void refreshModelsAndHealth();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsHydrated, settings.provider, settings.baseUrl]);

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

      const payload: LlmMessage[] = [];
      if (systemParts.length > 0) {
        payload.push({ role: "system", content: systemParts.join("\n\n") });
      }
      for (const m of baseMessages) {
        if (!m.error) {
          payload.push({ role: m.role, content: m.text });
        }
      }

      let fullResponse = "";

      const flushUi = () => {
        rafRef.current = null;
        if (targetConvId === activeIdRef.current) {
          setStreamingText(pendingTextRef.current);
        }
      };

      await streamCompletion(
        payload,
        settings,
        {
          onChunk: (chunk) => {
            fullResponse += chunk;
            pendingTextRef.current = fullResponse;
            if (targetConvId === activeIdRef.current && rafRef.current === null) {
              rafRef.current = requestAnimationFrame(flushUi);
            }
          },
          onComplete: () => {
            if (rafRef.current !== null) {
              cancelAnimationFrame(rafRef.current);
              rafRef.current = null;
            }
            const assistantMsg: ChatMessage = {
              id: makeId(),
              role: "assistant",
              text: fullResponse || "(empty response)",
              timestamp: Date.now(),
              durationMs: Date.now() - startedAt,
              model: settings.model,
              agent: activeAgent.name,
            };
            updateMessages(targetConvId, [...baseMessages, assistantMsg]);
            if (targetConvId === activeIdRef.current) {
              setStreamingText("");
              setStreaming(false);
            }
          },
          onError: (err) => {
            if (rafRef.current !== null) {
              cancelAnimationFrame(rafRef.current);
              rafRef.current = null;
            }
            const errMsg: ChatMessage = {
              id: makeId(),
              role: "assistant",
              text: `**Request failed:** ${err.message}`,
              timestamp: Date.now(),
              model: settings.model,
              error: true,
            };
            updateMessages(targetConvId, [...baseMessages, errMsg]);
            if (targetConvId === activeIdRef.current) {
              setStreamingText("");
              setStreaming(false);
            }
          },
          onAbort: () => {
            if (rafRef.current !== null) {
              cancelAnimationFrame(rafRef.current);
              rafRef.current = null;
            }
            const abortedMsg: ChatMessage = {
              id: makeId(),
              role: "assistant",
              text: `${fullResponse}\n\n*[Stopped]*`.trim(),
              timestamp: Date.now(),
              model: settings.model,
              agent: activeAgent.name,
            };
            updateMessages(targetConvId, [...baseMessages, abortedMsg]);
            if (targetConvId === activeIdRef.current) {
              setStreamingText("");
              setStreaming(false);
            }
          },
        },
        controller.signal,
      );
    },
    [
      settings,
      activeAgent,
      workspace.files,
      workspace.includedPaths,
      workspace.selectedPath,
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

  const handleApplyCode = async (code: string) => {
    if (!workspace.selectedPath) return;
    try {
      await workspace.applyCodeToFile(workspace.selectedPath, code);
      setStatusNotice(`Applied code to ${workspace.selectedPath}`);
    } catch (err: unknown) {
      setStatusNotice(err instanceof Error ? err.message : "Failed to apply code.");
    }
  };

  const mcpServers = useMemo(() => {
    return DEFAULT_MCP_SERVERS.map((s) => {
      if (s.name === "workspace-fs") {
        return {
          ...s,
          toolsCount: workspace.files.length > 0 ? 3 : 0,
          status: (workspace.files.length > 0 ? "in-browser" : "disconnected") as
            "in-browser" | "disconnected",
        };
      }
      return {
        ...s,
        status: (settings.mcpProxyUrl.trim() ? "connected" : "disconnected") as
          "connected" | "disconnected",
      };
    });
  }, [workspace.files.length, settings.mcpProxyUrl]);

  if (!settingsHydrated || !convsHydrated) {
    return <main className="forge-shell" />;
  }

  return (
    <main className="forge-shell">
      <header className="topbar">
        <div className="brand">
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

      <div className="workspace">
        <aside className="sidebar">
          <button type="button" className="new-chat" onClick={handleNewChat}>
            <ForgeIcon name="plus" /> New chat <kbd>⌘ N</kbd>
          </button>

          <nav>
            {NAV_ITEMS.map((item) => (
              <button
                type="button"
                key={item.label}
                className={activeNav === item.label ? "nav-item active" : "nav-item"}
                onClick={() => setActiveNav(item.label)}
              >
                <ForgeIcon name={item.icon} /> {item.label}
              </button>
            ))}
          </nav>

          <div className="sidebar-label">WORKSPACE</div>
          <button type="button" className="project-card" onClick={handleOpenDirectory}>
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
              <div className="model-picker">
                <span className={`tiny-dot ${healthStatus}`} />
                <select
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
                <h3>MCP Servers</h3>
                <button type="button" className="scope-btn" onClick={() => setSettingsOpen(true)}>
                  Configure Proxy
                </button>
              </div>
              <div className="mcp-list">
                {mcpServers.map((m) => (
                  <div className="mcp-card" key={m.name}>
                    <div className="mcp-icon">◈</div>
                    <div className="mcp-copy">
                      <strong>{m.name}</strong>
                      <p>{m.desc}</p>
                    </div>
                    <span className="mcp-tools">{m.toolsCount} tools</span>
                    <span className="mcp-status">● {m.status}</span>
                  </div>
                ))}
              </div>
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
          isOpen={contextOpen}
          workspaceName={workspace.workspaceName}
          files={workspace.files}
          selectedPath={workspace.selectedPath}
          includedPaths={workspace.includedPaths}
          stats={workspace.stats}
          settings={settings}
          isLoading={workspace.isLoading}
          onSelectFile={(path) => workspace.setSelectedPath(path)}
          onToggleIncluded={workspace.toggleIncluded}
          onOpenDirectory={handleOpenDirectory}
          onAddFiles={(list) => void workspace.addFileList(list)}
          onClose={() => setContextOpen(false)}
        />
      </div>

      {!contextOpen && (
        <button type="button" className="reopen" onClick={() => setContextOpen(true)}>
          Context <span>›</span>
        </button>
      )}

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
    </main>
  );
}
