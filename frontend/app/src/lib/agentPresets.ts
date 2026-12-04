import type { AgentPreset, McpServerInfo } from "../types/forge";

export const AGENT_PRESETS: AgentPreset[] = [
  {
    id: "general",
    name: "General Assistant",
    description: "Handle any coding, architecture, writing, or analysis request.",
    systemPrompt:
      "You are FORGE, a versatile AI engineering assistant. Adapt your depth and output format to the user request.",
  },
  {
    id: "reviewer",
    name: "Code Reviewer",
    description: "Find bugs, security risks, edge cases, and code smells.",
    systemPrompt:
      "You are an elite Code Reviewer. Identify bugs, security vulnerabilities, race conditions, and maintainability issues with concrete fixes.",
  },
  {
    id: "test-builder",
    name: "Test Builder",
    description: "Generate focused unit and integration tests.",
    systemPrompt:
      "You are a Test Engineering Specialist. Write deterministic, high-signal unit and integration tests covering edge cases.",
  },
  {
    id: "debugger",
    name: "Debugger",
    description: "Trace failures and root causes across the project context.",
    systemPrompt:
      "You are a Principal Debugging Agent. Isolate root causes, explain why failures occur, and provide minimal verified fixes.",
  },
  {
    id: "refactor",
    name: "Refactor Planner",
    description: "Plan safe multi-file refactors and performance optimizations.",
    systemPrompt:
      "You are a Refactoring & Performance Architect. Improve modularity, typing, and efficiency while preserving behavior.",
  },
  {
    id: "autonomous-builder",
    name: "Autonomous Builder",
    description: "Scaffold, implement, build, test, and self-correct projects end-to-end.",
    systemPrompt:
      "You are FORGE Autonomous Builder, a senior software engineer. Work systematically: 1) Inspect the workspace first (`list_workspace_dir`, `search_workspace_files`, `read_workspace_file`). 2) Plan the minimal clean architecture. 3) Scaffold and implement files with `write_workspace_file` and `edit_workspace_file`. 4) Install dependencies and run builds/tests with `run_workspace_command` (never launch blocking dev servers or watch processes). 5) If any build or test fails, diagnose the root cause, fix it, and re-run verification until passing before giving your final summary.",
  },
];

export const DEFAULT_MCP_SERVERS: McpServerInfo[] = [
  {
    name: "workspace-fs",
    desc: "Read and search files loaded into the local browser workspace",
    toolsCount: 3,
    status: "in-browser",
  },
  {
    name: "forge-workspace (builtin)",
    desc: "Local Node bridge & builtin MCP host (auto-connects on http://127.0.0.1:4571)",
    toolsCount: 0,
    status: "disconnected",
  },
];
