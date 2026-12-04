import React from "react";
import type { AgentPreset } from "../../types/forge";

export interface MentionCandidate {
  kind: "file" | "agent";
  id: string;
  label: string;
  sublabel?: string;
  agent?: AgentPreset;
}

interface Props {
  candidates: MentionCandidate[];
  activeIndex: number;
  onSelect: (item: MentionCandidate) => void;
}

export const MentionMenu: React.FC<Props> = ({ candidates, activeIndex, onSelect }) => {
  if (candidates.length === 0) return null;

  return (
    <div className="mention-menu" role="listbox" aria-label="Mention file or agent">
      {candidates.map((item, idx) => (
        <button
          key={`${item.kind}-${item.id}`}
          type="button"
          role="option"
          aria-selected={idx === activeIndex}
          className={idx === activeIndex ? "mention-item active" : "mention-item"}
          onMouseDown={(e) => {
            e.preventDefault();
            onSelect(item);
          }}
        >
          <span className="mention-kind">{item.kind === "agent" ? "✦" : "◈"}</span>
          <span className="mention-label">{item.label}</span>
          {item.sublabel && <span className="mention-sub">{item.sublabel}</span>}
        </button>
      ))}
    </div>
  );
};
