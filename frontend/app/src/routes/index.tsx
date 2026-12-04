import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApprovalCard } from "../components/forge/ApprovalCard";
import { CapabilitiesPanel } from "../components/forge/CapabilitiesPanel";
import { CommandPalette } from "../components/forge/CommandPalette";
import { ContextInspector } from "../components/forge/ContextInspector";
import { FileViewerModal } from "../components/forge/FileViewerModal";
import { ForgeIcon } from "../components/forge/ForgeIcon";
import { MentionMenu, type MentionCandidate } from "../components/forge/MentionMenu";
import { MessageContent } from "../components/forge/MessageContent";
import { ModelPicker } from "../components/forge/ModelPicker";
import { SettingsModal } from "../components/forge/SettingsModal";
import { ToastStack } from "../components/forge/ToastStack";
import { ToolTimeline } from "../components/forge/ToolTimeline";
import { computeLineDiff } from "../lib/lineDiff";
import { extractTargetPathFromCode } from "../lib/markdown";
import { parseActiveMention } from "../lib/mentions";
import { useAutonomousRunner } from "../hooks/useAutonomousRunner";
import { useForgeConversations, deriveTitle, makeId } from "../hooks/useForgeConversations";
import { useForgeSettings } from "../hooks/useForgeSettings";
import {
  buildWorkspaceContext,
  resolveDisplayedWorkspace,
  useForgeWorkspace,
} from "../hooks/useForgeWorkspace";
import { useToast } from "../hooks/useToast";
import { AGENT_PRESETS, DEFAULT_MCP_SERVERS } from "../lib/agentPresets";
import {
  buildBridgeCandidates,
  fetchAvailableModels,
  normalizeBaseUrl,
  probeBridgeUrl,
  probeOllamaWithFallbacks,
} from "../lib/llmStream";
import {
  WORKSPACE_FS_TOOLS,
  addMcpServer,
  callMcpTool,
  fetchBridgeWorkspaceFile,
  fetchBridgeWorkspaceFiles,
  fetchBridgeWorkspaceRoot,
  fetchMcpServers,
  fetchMcpTools,
  reloadMcpServers,
  setBridgeWorkspaceRoot,
  toggleMcpServer,
  type BridgeFileMetadata,
  type McpServerStatusItem,
  type McpToolDefinition,
} from "../lib/mcpClient";
import type { ChatMessage, NavSection, WorkspaceFile, WorkspaceMode } from "../types/forge";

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
    forkConversation,
    hydrated: convsHydrated,
  } = useForgeConversations(settings.model, activeAgent.name);

  const { toasts, pushToast, dismissToast } = useToast();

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
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);
  const [modKey, setModKey] = useState("Ctrl+");

  useEffect(() => {
    if (typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform)) {
      setModKey("⌘ ");
    }
  }, []);

  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [healthStatus, setHealthStatus] = useState<"checking" | "online" | "offline">("checking");
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [externalMcpTools, setExternalMcpTools] = useState<McpToolDefinition[]>([]);
  const [mcpServerItems, setMcpServerItems] = useState<McpServerStatusItem[]>([]);
  const [mcpProxyConnected, setMcpProxyConnected] = useState(false);
  const [bridgeRoot, setBridgeRoot] = useState("");
  const [recentBridgeRoots, setRecentBridgeRoots] = useState<string[]>([]);
  const [bridgeFilesMeta, setBridgeFilesMeta] = useState<BridgeFileMetadata[]>([]);
  const [resolvedOllamaUrl, setResolvedOllamaUrl] = useState<string | null>(null);
  const [detectedOllamaUrl, setDetectedOllamaUrl] = useState<string | null>(null);
  const [newMcpName, setNewMcpName] = useState("");
  const [newMcpTarget, setNewMcpTarget] = useState("");

  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const healthSeqRef = useRef(0);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [mentionIdx, setMentionIdx] = useState(0);
  const [cursorPos, setCursorPos] = useState(0);
  const messagesScrollRef = useRef<HTMLDivElement>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [queuedPrompt, setQueuedPrompt] = useState<{
    conversationId: string;
    text: string;
  } | null>(null);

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
      return {
        ...settings,
        baseUrl: resolvedOllamaUrl,
        ...(detectedOllamaUrl ? { ollamaTargetUrl: detectedOllamaUrl } : {}),
      };
    }
    return settings;
  }, [settings, resolvedOllamaUrl, detectedOllamaUrl]);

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
        setDetectedOllamaUrl(probe.viaBridge ? (probe.detectedOllamaUrl ?? null) : null);
        if (probe.viaBridge) {
          const targetSuffix = probe.detectedOllamaUrl ? ` -> ${probe.detectedOllamaUrl}` : "";
          setStatusNotice(
            `Ollama connected via local bridge (${probe.resolvedBaseUrl}${targetSuffix})`,
          );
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
        pushToast(`Ollama offline: ${msg}`, {
          severity: "warning",
          key: "ollama-offline",
          action: { label: "Settings", onClick: () => setSettingsOpen(true) },
        });
      }
    } finally {
      window.clearTimeout(timeout);
    }
  }, [settings, updateSetting, pushToast]);

  useEffect(() => {
    if (!settingsHydrated) return;
    const timer = window.setTimeout(() => {
      void refreshModelsAndHealth();
    }, 400);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsHydrated, settings.provider, settings.baseUrl]);

  const [discoveredBridgeUrl, setDiscoveredBridgeUrl] = useState<string | null>(null);

  const activeBridgeUrl = useMemo(
    () =>
      normalizeBaseUrl(settings.mcpProxyUrl) ||
      discoveredBridgeUrl ||
      buildBridgeCandidates(settings.mcpProxyUrl)[0] ||
      "",
    [settings.mcpProxyUrl, discoveredBridgeUrl],
  );

  const refreshBridgeWorkspace = useCallback(
    async (signal?: AbortSignal, bridgeUrlOverride?: string) => {
      const targetBridge = bridgeUrlOverride || activeBridgeUrl;
      if (!targetBridge) return;
      try {
        const [root, filesRes] = await Promise.all([
          fetchBridgeWorkspaceRoot(targetBridge, signal),
          fetchBridgeWorkspaceFiles(targetBridge, signal),
        ]);
        const resolvedRoot = root || filesRes.root;
        setBridgeRoot(resolvedRoot);
        setBridgeFilesMeta(filesRes.files);
        if (resolvedRoot) {
          setRecentBridgeRoots((prev) =>
            [resolvedRoot, ...prev.filter((r) => r !== resolvedRoot)].slice(0, 8),
          );
        }
      } catch {
        // Ignore if bridge workspace endpoints unavailable
      }
    },
    [activeBridgeUrl],
  );

  const refreshMcpState = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const probed = await probeBridgeUrl(settings.mcpProxyUrl, signal);
        const targetBridge = probed || activeBridgeUrl;
        if (probed) setDiscoveredBridgeUrl(probed);
        if (!targetBridge) throw new Error("No local bridge detected.");
        const [tools, servers] = await Promise.all([
          fetchMcpTools(targetBridge, signal, settings.bridgeToken),
          fetchMcpServers(targetBridge, signal),
        ]);
        setExternalMcpTools(tools);
        setMcpServerItems(servers);
        setMcpProxyConnected(true);
        void refreshBridgeWorkspace(signal, targetBridge);
      } catch {
        setExternalMcpTools([]);
        setMcpServerItems([]);
        setMcpProxyConnected(false);
      }
    },
    [activeBridgeUrl, settings.mcpProxyUrl, settings.bridgeToken, refreshBridgeWorkspace],
  );

  const handleSetBridgeRoot = useCallback(
    async (targetPath: string, createIfMissing: boolean) => {
      try {
        const res = await setBridgeWorkspaceRoot(
          activeBridgeUrl,
          targetPath,
          createIfMissing,
          settings.bridgeToken,
        );
        setBridgeRoot(res.root);
        if (res.servers) setMcpServerItems(res.servers);
        await refreshBridgeWorkspace();
        setStatusNotice(`Bridge workspace set to ${res.root}`);
      } catch (err: unknown) {
        setStatusNotice(err instanceof Error ? err.message : "Failed to switch bridge workspace.");
      }
    },
    [activeBridgeUrl, settings.bridgeToken, refreshBridgeWorkspace],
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

  const workspaceMode: WorkspaceMode = mcpProxyConnected ? "bridge" : "browser";
  const displayedWorkspace = useMemo(
    () =>
      resolveDisplayedWorkspace({
        workspaceMode,
        bridgeRoot,
        bridgeFilesMeta,
        browserWorkspaceName: workspace.workspaceName,
        browserFiles: workspace.files,
        browserStats: workspace.stats,
      }),
    [
      workspaceMode,
      bridgeRoot,
      bridgeFilesMeta,
      workspace.workspaceName,
      workspace.files,
      workspace.stats,
    ],
  );
  const activeSystemPrompt = settings.systemPrompt.trim() || activeAgent.systemPrompt;
  const workspaceContext = useMemo(
    () =>
      workspaceMode === "browser"
        ? buildWorkspaceContext(
            workspace.files,
            workspace.includedPaths,
            workspace.selectedPath,
            settings.contextCharBudget,
          )
        : bridgeRoot
          ? `Active Bridge Workspace Root: ${bridgeRoot}\nFiles (${bridgeFilesMeta.length}): ${bridgeFilesMeta
              .slice(0, 60)
              .map((f) => f.path)
              .join(", ")}`
          : "",
    [
      workspaceMode,
      workspace.files,
      workspace.includedPaths,
      workspace.selectedPath,
      settings.contextCharBudget,
      bridgeRoot,
      bridgeFilesMeta,
    ],
  );

  const {
    streaming,
    streamingText,
    statusNotice: runnerNotice,
    liveToolTraces,
    pendingApproval,
    resolveApproval,
    stopGeneration,
    executePrompt,
  } = useAutonomousRunner({
    settings,
    effectiveSettings,
    activeBridgeUrl,
    activeAgentName: activeAgent.name,
    activeSystemPrompt,
    workspaceContext,
    workspaceMode,
    workspaceFiles: workspace.files,
    knownFilePaths: displayedWorkspace.files.map((f) => f.path),
    mcpProxyConnected,
    externalMcpTools,
    activeIdRef,
    updateMessages,
    onWorkspaceMutated: () => {
      void refreshBridgeWorkspace();
    },
  });

  useEffect(() => {
    if (runnerNotice !== null) {
      setStatusNotice(runnerNotice);
      pushToast(runnerNotice, {
        severity: /error|fail|offline/i.test(runnerNotice) ? "error" : "info",
        key: "runner-notice",
      });
    }
  }, [runnerNotice, pushToast]);

  // Draft persistence per conversation (SSR-safe)
  useEffect(() => {
    if (!activeId || typeof window === "undefined") return;
    try {
      const saved = window.localStorage.getItem(`forge.draft.${activeId}`);
      setInput(saved ?? "");
    } catch {
      // Ignore storage errors
    }
  }, [activeId]);

  useEffect(() => {
    if (!activeId || typeof window === "undefined") return;
    try {
      if (input) {
        window.localStorage.setItem(`forge.draft.${activeId}`, input);
      } else {
        window.localStorage.removeItem(`forge.draft.${activeId}`);
      }
    } catch {
      // Ignore storage errors
    }
  }, [activeId, input]);

  // Smart auto-scroll: only scroll when user is already near the bottom
  useEffect(() => {
    if (isAtBottom) {
      messagesEndRef.current?.scrollIntoView({ behavior: "auto" });
    }
  }, [isAtBottom, messages.length, streamingText, liveToolTraces.length, pendingApproval]);

  const handleMessagesScroll = useCallback(() => {
    const el = messagesScrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    setIsAtBottom(nearBottom);
  }, []);

  const scrollToBottom = useCallback(() => {
    setIsAtBottom(true);
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, []);

  useEffect(() => {
    return () => {
      stopGeneration();
    };
  }, [stopGeneration]);

  const handleNewChat = useCallback(() => {
    stopGeneration();
    startNewChat(settings.model, activeAgent.name);
    setActiveNav("Chat");
  }, [stopGeneration, startNewChat, settings.model, activeAgent.name]);

  // Global keyboard shortcuts: Cmd/Ctrl+K (palette), Cmd/Ctrl+N (new chat), Escape (stop stream when no modal is open)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        handleNewChat();
      } else if (e.key === "Escape") {
        if (confirmDialog) {
          setConfirmDialog(null);
          return;
        }
        if (pendingApply) {
          setPendingApply(null);
          return;
        }
        if (mobileNavOpen || mobileInspectorOpen) {
          setMobileNavOpen(false);
          setMobileInspectorOpen(false);
          return;
        }
        if (!settingsOpen && !paletteOpen && !viewedFile && streaming) {
          stopGeneration();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    handleNewChat,
    streaming,
    stopGeneration,
    confirmDialog,
    pendingApply,
    mobileNavOpen,
    mobileInspectorOpen,
    settingsOpen,
    paletteOpen,
    viewedFile,
  ]);

  const dispatchPrompt = useCallback(
    (text: string, convId: string, baseMessages: ChatMessage[]) => {
      const userMsg: ChatMessage = {
        id: makeId(),
        role: "user",
        text,
        timestamp: Date.now(),
      };
      const nextMessages = [...baseMessages, userMsg];
      const nextTitle = baseMessages.length === 0 ? deriveTitle(text) : undefined;
      updateMessages(convId, nextMessages, nextTitle);
      setIsAtBottom(true);
      setActiveNav("Chat");
      void executePrompt(nextMessages, convId);
    },
    [updateMessages, executePrompt],
  );

  const sendMessage = () => {
    const value = input.trim();
    if (!value || !activeId) return;
    if (streaming) {
      setQueuedPrompt({ conversationId: activeId, text: value });
      setInput("");
      pushToast("Prompt queued — will send when current response finishes.", {
        severity: "info",
        key: "prompt-queued",
      });
      return;
    }
    setInput("");
    dispatchPrompt(value, activeId, messages);
  };

  // Dispatch queued prompt when streaming finishes for the same conversation
  const prevStreamingRef = useRef(streaming);
  useEffect(() => {
    const wasStreaming = prevStreamingRef.current;
    prevStreamingRef.current = streaming;
    if (wasStreaming && !streaming && queuedPrompt) {
      const targetConv = conversations[queuedPrompt.conversationId];
      if (targetConv) {
        const text = queuedPrompt.text;
        const convId = queuedPrompt.conversationId;
        setQueuedPrompt(null);
        dispatchPrompt(text, convId, targetConv.messages);
      } else {
        setQueuedPrompt(null);
      }
    }
  }, [streaming, queuedPrompt, conversations, dispatchPrompt]);

  const handleCopyMessage = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        pushToast("Copied message to clipboard.", { severity: "success", key: "copy-msg" });
      } catch {
        pushToast("Clipboard access denied.", { severity: "error", key: "copy-err" });
      }
    },
    [pushToast],
  );

  const handleEditAndResend = useCallback(
    (msgIndex: number) => {
      if (!activeId) return;
      if (streaming) stopGeneration();
      const target = messages[msgIndex];
      if (!target || target.role !== "user") return;
      const truncated = messages.slice(0, msgIndex);
      updateMessages(activeId, truncated);
      setInput(target.text);
    },
    [activeId, streaming, stopGeneration, messages, updateMessages],
  );

  const handleRegenerate = useCallback(
    (msgIndex: number) => {
      if (!activeId) return;
      if (streaming) stopGeneration();
      const truncated = messages.slice(0, msgIndex);
      if (truncated.length === 0) return;
      updateMessages(activeId, truncated);
      setIsAtBottom(true);
      void executePrompt(truncated, activeId);
    },
    [activeId, streaming, stopGeneration, messages, updateMessages, executePrompt],
  );

  const handleForkMessage = useCallback(
    (msgIndex: number) => {
      if (!activeId) return;
      if (streaming) stopGeneration();
      forkConversation(activeId, msgIndex);
      pushToast("Forked conversation from this message.", { severity: "info", key: "fork-conv" });
    },
    [activeId, streaming, stopGeneration, forkConversation, pushToast],
  );

  const handleOpenDirectory = async () => {
    try {
      await workspace.openDirectory();
    } catch (err: unknown) {
      setStatusNotice(err instanceof Error ? err.message : "Could not open folder.");
    }
  };

  const knownWorkspacePaths = useMemo(
    () =>
      workspaceMode === "bridge" && bridgeFilesMeta.length > 0
        ? bridgeFilesMeta.map((f) => f.path)
        : workspace.files.map((f) => f.path),
    [workspaceMode, bridgeFilesMeta, workspace.files],
  );

  const activeMention = useMemo(() => parseActiveMention(input, cursorPos), [input, cursorPos]);

  const mentionCandidates = useMemo<MentionCandidate[]>(() => {
    if (!activeMention) return [];
    const q = activeMention.query.toLowerCase();
    const agentItems: MentionCandidate[] = AGENT_PRESETS.filter(
      (a) => a.id.toLowerCase().includes(q) || a.name.toLowerCase().includes(q),
    ).map((a) => ({
      kind: "agent",
      id: a.id,
      label: `@${a.id}`,
      sublabel: a.name,
      agent: a,
    }));
    const fileItems: MentionCandidate[] = knownWorkspacePaths
      .filter((p) => p.toLowerCase().includes(q))
      .slice(0, 8)
      .map((p) => ({
        kind: "file",
        id: p,
        label: p,
        sublabel: "pin file",
      }));
    return [...agentItems, ...fileItems].slice(0, 10);
  }, [activeMention, knownWorkspacePaths]);

  const handleSelectMention = useCallback(
    (item: MentionCandidate) => {
      if (!activeMention) return;
      if (item.kind === "agent" && item.agent) {
        setActiveAgent(item.agent);
      } else if (item.kind === "file") {
        if (!workspace.includedPaths.has(item.id)) {
          workspace.toggleIncluded(item.id);
        }
        if (!workspace.selectedPath) {
          workspace.setSelectedPath(item.id);
        }
      }
      const replacement = item.kind === "agent" ? `@${item.id} ` : `@${item.id} `;
      const next =
        input.slice(0, activeMention.startIndex) +
        replacement +
        input.slice(activeMention.endIndex);
      setInput(next);
      setMentionIdx(0);
      const nextCursor = activeMention.startIndex + replacement.length;
      window.requestAnimationFrame(() => {
        if (composerRef.current) {
          composerRef.current.focus();
          composerRef.current.setSelectionRange(nextCursor, nextCursor);
          setCursorPos(nextCursor);
        }
      });
    },
    [activeMention, input, workspace],
  );

  const pendingApplyDiff = useMemo(() => {
    if (!pendingApply) return [];
    const existing = workspace.files.find((f) => f.path === pendingApply.path)?.content ?? "";
    return computeLineDiff(existing, pendingApply.code);
  }, [pendingApply, workspace.files]);

  const canApplyCode = knownWorkspacePaths.length > 0;

  const handleApplyCode = (code: string) => {
    const detected = extractTargetPathFromCode(code, knownWorkspacePaths);
    const targetPath =
      detected || workspace.selectedPath || knownWorkspacePaths[0] || "untitled.ts";
    setApplyViewMode("diff");
    setPendingApply({ path: targetPath, code });
  };

  const confirmApplyCode = async () => {
    if (!pendingApply) return;
    const targetPath = pendingApply.path.trim();
    const { code } = pendingApply;
    if (!targetPath) return;
    setPendingApply(null);
    try {
      if (workspaceMode === "bridge") {
        await callMcpTool(
          activeBridgeUrl,
          "write_workspace_file",
          { path: targetPath, content: code },
          undefined,
          settings.bridgeToken,
        );
        void refreshBridgeWorkspace();
        pushToast(`Wrote ${targetPath} via local bridge.`, {
          severity: "success",
          key: "apply-ok",
        });
      } else {
        const { persistedToDisk } = await workspace.applyCodeToFile(targetPath, code);
        pushToast(
          persistedToDisk
            ? `Applied code to ${targetPath}`
            : `Updated in-memory copy of ${targetPath}`,
          { severity: "success", key: "apply-ok" },
        );
      }
    } catch (err: unknown) {
      pushToast(err instanceof Error ? err.message : "Failed to apply code.", {
        severity: "error",
        key: "apply-err",
      });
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
          {settings.approvalMode === "autonomous" && (
            <button
              type="button"
              className="autonomous-pill"
              onClick={() => setSettingsOpen(true)}
              title="Autonomous mode auto-approves file writes and workspace commands"
            >
              AUTONOMOUS
            </button>
          )}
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
            <ForgeIcon name="plus" /> New chat <kbd>{modKey}N</kbd>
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
              <strong>{displayedWorkspace.name}</strong>
              <span>{displayedWorkspace.filesCount} files loaded</span>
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
              <ModelPicker
                value={settings.model}
                options={modelOptions}
                healthStatus={healthStatus}
                onChange={(m) => updateSetting("model", m)}
              />
            </div>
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
                <button
                  type="button"
                  className="scope-btn"
                  onClick={() =>
                    setConfirmDialog({
                      title: "Clear all conversations?",
                      message: `This will permanently delete all ${sortedConversations.length} saved conversations.`,
                      confirmLabel: "Clear All",
                      onConfirm: () => {
                        clearAllConversations();
                        setConfirmDialog(null);
                      },
                    })
                  }
                >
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
                <h3>
                  Workspace:{" "}
                  {workspaceMode === "bridge" && bridgeRoot ? bridgeRoot : workspace.workspaceName}
                </h3>
                <div style={{ display: "flex", gap: "8px" }}>
                  <button type="button" className="scope-btn" onClick={handleOpenDirectory}>
                    Open Folder
                  </button>
                  <button
                    type="button"
                    className="scope-btn primary"
                    onClick={() => {
                      if (isNarrowInspector) setMobileInspectorOpen(true);
                      else setContextOpen(true);
                      setActiveNav("Chat");
                    }}
                  >
                    Open Inspector
                  </button>
                </div>
              </div>
              <div className="project-overview-grid">
                <div className="scope-card">
                  <span className="eyebrow">MODE</span>
                  <strong>
                    {workspaceMode === "bridge"
                      ? "Bridge Disk Mode (on-disk read/write/exec)"
                      : "Browser In-Memory Mode"}
                  </strong>
                  <p className="empty-files" style={{ marginTop: "6px" }}>
                    {workspaceMode === "bridge"
                      ? `${bridgeFilesMeta.length} ${bridgeFilesMeta.length === 1 ? "file" : "files"} indexed on disk`
                      : `${workspace.files.length} ${workspace.files.length === 1 ? "file" : "files"} loaded (${workspace.stats.tokensLabel} est. tokens)`}
                  </p>
                </div>
                {recentBridgeRoots.length > 0 && (
                  <div className="scope-card">
                    <span className="eyebrow">RECENT BRIDGE ROOTS</span>
                    <div className="history-list" style={{ marginTop: "8px" }}>
                      {recentBridgeRoots.map((root) => (
                        <button
                          key={root}
                          type="button"
                          className={root === bridgeRoot ? "history-row active" : "history-row"}
                          onClick={() => void handleSetBridgeRoot(root, false)}
                        >
                          <strong>{root}</strong>
                          <span>{root === bridgeRoot ? "Active" : "Click to switch"}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="messages" ref={messagesScrollRef} onScroll={handleMessagesScroll}>
                {messages.length === 0 && !streaming && (
                  <div className="empty-chat">
                    <strong>
                      {healthStatus === "offline"
                        ? "Connect a model provider to get started"
                        : "Ready for any task"}
                    </strong>
                    <p>
                      {healthStatus === "offline"
                        ? "No local or cloud provider responded. Check your Ollama service, API key, or Base URL in Settings."
                        : `Ask a question, type @ to mention a file or sub-agent, or press ${modKey}K for commands.`}
                    </p>
                    <div className="starter-chips">
                      {healthStatus === "offline" ? (
                        <button
                          type="button"
                          className="scope-btn primary"
                          style={{ flex: "none" }}
                          onClick={() => setSettingsOpen(true)}
                        >
                          Configure Provider in Settings
                        </button>
                      ) : (
                        [
                          "Explain the architecture of this project",
                          "Find potential bugs or edge cases in the selected file",
                          "Write unit tests for the core logic",
                          "Suggest a clean refactor for maintainability",
                        ].map((prompt) => (
                          <button
                            key={prompt}
                            type="button"
                            className="starter-chip"
                            onClick={() => {
                              setInput(prompt);
                              composerRef.current?.focus();
                            }}
                          >
                            {prompt}
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {messages.map((m, msgIdx) => (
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
                        <div className="msg-actions">
                          <button
                            type="button"
                            className="msg-act-btn"
                            onClick={() => void handleCopyMessage(m.text)}
                            title="Copy message"
                          >
                            Copy
                          </button>
                          {m.role === "user" && (
                            <button
                              type="button"
                              className="msg-act-btn"
                              onClick={() => handleEditAndResend(msgIdx)}
                              title="Edit & resend from here"
                            >
                              Edit
                            </button>
                          )}
                          {m.role === "assistant" && msgIdx === messages.length - 1 && (
                            <button
                              type="button"
                              className="msg-act-btn"
                              onClick={() => handleRegenerate(msgIdx)}
                              title="Regenerate response"
                            >
                              Retry
                            </button>
                          )}
                          <button
                            type="button"
                            className="msg-act-btn"
                            onClick={() => handleForkMessage(msgIdx)}
                            title="Fork conversation from here"
                          >
                            Fork
                          </button>
                        </div>
                      </div>
                      {m.toolCalls && m.toolCalls.length > 0 && (
                        <ToolTimeline traces={m.toolCalls} />
                      )}
                      <MessageContent
                        text={m.text}
                        activeFilePath={workspace.selectedPath}
                        canApply={canApplyCode}
                        onApplyCode={canApplyCode ? handleApplyCode : undefined}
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
                      {liveToolTraces.length > 0 && <ToolTimeline traces={liveToolTraces} live />}
                      {pendingApproval && (
                        <ApprovalCard request={pendingApproval} onDecision={resolveApproval} />
                      )}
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

              {!isAtBottom && (messages.length > 0 || streaming) && (
                <button
                  type="button"
                  className={pendingApproval ? "jump-bottom-btn approval" : "jump-bottom-btn"}
                  onClick={scrollToBottom}
                >
                  {pendingApproval ? "⚠ Approval Required — Jump to bottom" : "↓ Jump to latest"}
                </button>
              )}

              <div className="composer-wrap">
                {queuedPrompt && queuedPrompt.conversationId === activeId && (
                  <div className="queued-chip">
                    <strong>QUEUED</strong>
                    <span className="queued-chip-text">{queuedPrompt.text}</span>
                    <button
                      type="button"
                      className="msg-act-btn"
                      onClick={() => {
                        setInput(queuedPrompt.text);
                        setQueuedPrompt(null);
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="msg-act-btn"
                      onClick={() => setQueuedPrompt(null)}
                    >
                      Cancel
                    </button>
                  </div>
                )}
                <div className="composer" style={{ position: "relative" }}>
                  {mentionCandidates.length > 0 && (
                    <MentionMenu
                      candidates={mentionCandidates}
                      activeIndex={mentionIdx}
                      onSelect={handleSelectMention}
                    />
                  )}
                  <textarea
                    ref={composerRef}
                    value={input}
                    onChange={(e) => {
                      setInput(e.target.value);
                      setCursorPos(e.target.selectionStart ?? e.target.value.length);
                      setMentionIdx(0);
                    }}
                    onClick={(e) =>
                      setCursorPos((e.target as HTMLTextAreaElement).selectionStart ?? 0)
                    }
                    onKeyUp={(e) =>
                      setCursorPos((e.target as HTMLTextAreaElement).selectionStart ?? 0)
                    }
                    onKeyDown={(e) => {
                      if (mentionCandidates.length > 0) {
                        if (e.key === "ArrowDown") {
                          e.preventDefault();
                          setMentionIdx((i) => (i + 1) % mentionCandidates.length);
                          return;
                        }
                        if (e.key === "ArrowUp") {
                          e.preventDefault();
                          setMentionIdx(
                            (i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length,
                          );
                          return;
                        }
                        if (e.key === "Enter" || e.key === "Tab") {
                          e.preventDefault();
                          handleSelectMention(
                            mentionCandidates[mentionIdx] ?? mentionCandidates[0],
                          );
                          return;
                        }
                      }
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        sendMessage();
                      }
                    }}
                    placeholder={
                      streaming
                        ? `Type to queue next prompt for ${activeAgent.name}...`
                        : `Ask ${activeAgent.name} anything... (type @ to mention files or agents)`
                    }
                    rows={2}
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
                        onClick={stopGeneration}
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
          workspaceName={displayedWorkspace.name}
          workspaceMode={workspaceMode}
          mcpProxyConnected={mcpProxyConnected}
          bridgeRoot={bridgeRoot}
          recentBridgeRoots={recentBridgeRoots}
          onSetBridgeRoot={handleSetBridgeRoot}
          onRefreshBridgeFiles={() => void refreshBridgeWorkspace()}
          files={displayedWorkspace.files}
          selectedPath={workspace.selectedPath}
          includedPaths={workspace.includedPaths}
          stats={displayedWorkspace.stats}
          contextUsedChars={workspaceContext.length}
          settings={effectiveSettings}
          isLoading={workspace.isLoading}
          onSelectFile={(path) => workspace.setSelectedPath(path)}
          onViewFile={(file) => {
            if (workspaceMode === "bridge" && !file.content) {
              void fetchBridgeWorkspaceFile(activeBridgeUrl, file.path)
                .then((loaded) =>
                  setViewedFile({
                    path: loaded.path,
                    name: file.name,
                    content: loaded.content,
                    size: loaded.size,
                  }),
                )
                .catch((err: unknown) => {
                  setStatusNotice(err instanceof Error ? err.message : "Failed to read file.");
                });
            } else {
              setViewedFile(file);
            }
          }}
          onToggleIncluded={workspace.toggleIncluded}
          onRemoveFile={workspace.removeFile}
          onClearWorkspace={() =>
            setConfirmDialog({
              title: "Clear loaded workspace?",
              message: `Remove ${workspace.files.length} loaded files from browser context? (On-disk files are not deleted.)`,
              confirmLabel: "Clear Workspace",
              onConfirm: () => {
                workspace.clearWorkspace();
                setConfirmDialog(null);
              },
            })
          }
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
        <span>{displayedWorkspace.filesCount} workspace files</span>
        <span>FORGE</span>
      </footer>

      <SettingsModal
        isOpen={settingsOpen}
        settings={settings}
        availableModels={modelOptions}
        healthStatus={healthStatus}
        onUpdateSetting={updateSetting}
        onChangeProvider={setProvider}
        onRefreshModels={() => refreshModelsAndHealth()}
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
        onToggleInspector={() => {
          if (isNarrowInspector) setMobileInspectorOpen((v) => !v);
          else setContextOpen((v) => !v);
        }}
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
              <div style={{ flex: 1, minWidth: 0, marginRight: "12px" }}>
                <span className="eyebrow">CONFIRM FILE WRITE</span>
                <input
                  type="text"
                  list="forge-apply-targets"
                  value={pendingApply.path}
                  onChange={(e) =>
                    setPendingApply((prev) => (prev ? { ...prev, path: e.target.value } : null))
                  }
                  aria-label="Target file path"
                  className="apply-target-input"
                />
                <datalist id="forge-apply-targets">
                  {knownWorkspacePaths.map((p) => (
                    <option key={p} value={p} />
                  ))}
                </datalist>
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
      {confirmDialog && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={confirmDialog.title}
          onClick={() => setConfirmDialog(null)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="panel-title">
              <div>
                <span className="eyebrow">CONFIRM ACTION</span>
                <h3>{confirmDialog.title}</h3>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setConfirmDialog(null)}
                aria-label="Cancel"
              >
                <ForgeIcon name="close" />
              </button>
            </div>
            <div className="modal-body">
              <p className="empty-files" style={{ margin: 0 }}>
                {confirmDialog.message}
              </p>
              <div className="modal-actions">
                <button
                  type="button"
                  className="scope-btn"
                  style={{ flex: "none" }}
                  onClick={() => setConfirmDialog(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="scope-btn danger"
                  style={{ flex: "none" }}
                  onClick={confirmDialog.onConfirm}
                >
                  {confirmDialog.confirmLabel}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </main>
  );
}
