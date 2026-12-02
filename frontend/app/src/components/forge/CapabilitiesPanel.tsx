import React from "react";
import type { AgentPreset, McpServerInfo } from "../../types/forge";
import { ForgeIcon } from "./ForgeIcon";

interface Props {
  agentOpen: boolean;
  mcpOpen: boolean;
  agents: AgentPreset[];
  activeAgent: AgentPreset;
  mcpServers: McpServerInfo[];
  providerLabel: string;
  onSelectAgent: (agent: AgentPreset) => void;
  onUseAgent: (agent: AgentPreset) => void;
  onClose: () => void;
}

export const CapabilitiesPanel: React.FC<Props> = ({
  agentOpen,
  mcpOpen,
  agents,
  activeAgent,
  mcpServers,
  providerLabel,
  onSelectAgent,
  onUseAgent,
  onClose,
}) => {
  if (!agentOpen && !mcpOpen) return null;

  return (
    <div className="cap-panel">
      {agentOpen && (
        <>
          <div className="panel-title">
            <div>
              <span className="eyebrow">ORCHESTRATION</span>
              <h3>Sub-agent workspace</h3>
            </div>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close panel">
              <ForgeIcon name="close" />
            </button>
          </div>
          <div className="agent-grid">
            {agents.map((a) => (
              <button
                type="button"
                key={a.id}
                className={activeAgent.id === a.id ? "agent-card active" : "agent-card"}
                onClick={() => onSelectAgent(a)}
              >
                <span className="agent-icon">✦</span>
                <div>
                  <strong>{a.name}</strong>
                  <p>{a.description}</p>
                </div>
                <span className="agent-status">{activeAgent.id === a.id ? "ACTIVE" : "READY"}</span>
              </button>
            ))}
          </div>
          <div className="orchestrator">
            <span className="pulse-dot" />
            <strong>{activeAgent.name}</strong>
            <span>active via {providerLabel}</span>
            <button type="button" onClick={() => onUseAgent(activeAgent)}>
              Use agent
            </button>
          </div>
        </>
      )}

      {mcpOpen && (
        <>
          <div className="panel-title">
            <div>
              <span className="eyebrow">TOOL BRIDGE</span>
              <h3>MCP server registry</h3>
            </div>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close panel">
              <ForgeIcon name="close" />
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
          <div className="mcp-note">
            <strong>MCP stays scoped.</strong> In-browser workspace tools only access files you
            explicitly load; the local bridge auto-connects on <code>http://127.0.0.1:4571</code>{" "}
            when running, or set a custom Bridge URL in Settings.
          </div>
        </>
      )}
    </div>
  );
};
