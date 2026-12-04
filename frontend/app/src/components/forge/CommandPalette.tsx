import React, { useEffect } from "react";
import { Command } from "cmdk";
import type { AgentPreset, Conversation } from "../../types/forge";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  models: string[];
  agents: AgentPreset[];
  conversations: Conversation[];
  onNewChat: () => void;
  onSelectModel: (model: string) => void;
  onSelectAgent: (agent: AgentPreset) => void;
  onSelectConversation: (id: string) => void;
  onOpenSettings: () => void;
  onOpenFolder: () => void;
  onToggleInspector?: () => void;
}

export const CommandPalette: React.FC<Props> = ({
  isOpen,
  onClose,
  models,
  agents,
  conversations,
  onNewChat,
  onSelectModel,
  onSelectAgent,
  onSelectConversation,
  onOpenSettings,
  onOpenFolder,
  onToggleInspector,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="FORGE Command Palette"
      onClick={onClose}
    >
      <div className="cmdk-shell" onClick={(e) => e.stopPropagation()}>
        <Command label="FORGE Command Palette">
          <Command.Input placeholder="Type a command, model, agent, or recent chat..." autoFocus />
          <Command.List>
            <Command.Empty>No matching commands.</Command.Empty>

            <Command.Group heading="Actions">
              <Command.Item
                onSelect={() => {
                  onNewChat();
                  onClose();
                }}
              >
                New chat
              </Command.Item>
              <Command.Item
                onSelect={() => {
                  onOpenFolder();
                  onClose();
                }}
              >
                Open local folder
              </Command.Item>
              <Command.Item
                onSelect={() => {
                  onOpenSettings();
                  onClose();
                }}
              >
                Open Settings
              </Command.Item>
              {onToggleInspector && (
                <Command.Item
                  onSelect={() => {
                    onToggleInspector();
                    onClose();
                  }}
                >
                  Toggle Project Scope Inspector
                </Command.Item>
              )}
            </Command.Group>

            {agents.length > 0 && (
              <Command.Group heading="Sub-agents">
                {agents.map((a) => (
                  <Command.Item
                    key={a.id}
                    onSelect={() => {
                      onSelectAgent(a);
                      onClose();
                    }}
                  >
                    Switch agent: {a.name}
                  </Command.Item>
                ))}
              </Command.Group>
            )}

            {models.length > 0 && (
              <Command.Group heading="Models">
                {models.map((m) => (
                  <Command.Item
                    key={m}
                    onSelect={() => {
                      onSelectModel(m);
                      onClose();
                    }}
                  >
                    Use model: {m}
                  </Command.Item>
                ))}
              </Command.Group>
            )}

            {conversations.length > 0 && (
              <Command.Group heading="Recent Conversations">
                {conversations.slice(0, 8).map((c) => (
                  <Command.Item
                    key={c.id}
                    onSelect={() => {
                      onSelectConversation(c.id);
                      onClose();
                    }}
                  >
                    {c.title}
                  </Command.Item>
                ))}
              </Command.Group>
            )}
          </Command.List>
        </Command>
      </div>
    </div>
  );
};
