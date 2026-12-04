export type ProviderType = "ollama" | "openai-compatible" | "gemini";

export type ApprovalMode = "ask" | "auto-edits" | "autonomous";

export type WorkspaceMode = "browser" | "bridge";

export type ToolRisk = "read" | "write" | "exec";

export type NavSection = "Chat" | "Sub-agents" | "MCP Servers" | "Projects" | "Models" | "History";

export interface ForgeSettings {
  provider: ProviderType;
  baseUrl: string;
  apiKey: string;
  rememberApiKey: boolean;
  model: string;
  temperature: number;
  systemPrompt: string;
  contextCharBudget: number;
  userInitials: string;
  mcpProxyUrl: string;
  bridgeToken?: string;
  approvalMode: ApprovalMode;
  maxToolRounds: number;
  ollamaTargetUrl?: string;
  providerModels?: Partial<Record<ProviderType, string>>;
}

export interface ToolTraceEntry {
  id?: string;
  name: string;
  args: Record<string, unknown>;
  status: "running" | "ok" | "error" | "rejected";
  summary: string;
}

export interface PendingApprovalRequest {
  id: string;
  toolName: string;
  risk: ToolRisk;
  args: Record<string, unknown>;
  cwd?: string;
  command?: string;
  filePath?: string;
  beforeContent?: string;
  afterContent?: string;
  sessionPrefixCandidate?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  timestamp: number;
  durationMs?: number;
  model?: string;
  agent?: string;
  error?: boolean;
  toolCalls?: ToolTraceEntry[];
}

export interface Conversation {
  id: string;
  title: string;
  messages: ChatMessage[];
  model: string;
  agent: string;
  updatedAt: number;
}

export interface WorkspaceFile {
  path: string;
  name: string;
  content: string;
  size: number;
  handle?: FileSystemFileHandle;
}

export interface AgentPreset {
  id: string;
  name: string;
  description: string;
  systemPrompt: string;
}

export interface McpServerInfo {
  name: string;
  desc: string;
  toolsCount: number;
  status: "in-browser" | "connected" | "disconnected";
  endpoint?: string;
}
