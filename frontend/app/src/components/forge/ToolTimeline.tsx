import React from "react";
import type { ToolTraceEntry } from "../../types/forge";

interface Props {
  traces: ToolTraceEntry[];
  live?: boolean;
}

export const ToolTimeline: React.FC<Props> = ({ traces, live = false }) => {
  if (!traces || traces.length === 0) return null;

  return (
    <details className="tool-trace" open={live}>
      <summary>
        {live ? "Running steps" : "Used"} {traces.length} tool{traces.length > 1 ? "s" : ""}:{" "}
        {traces.map((t) => t.name).join(", ")}
      </summary>
      <div className="tool-trace-list">
        {traces.map((t, idx) => (
          <div key={t.id ?? idx} className={`tool-trace-item ${t.status}`}>
            <code>{t.name}</code>
            <span>
              {t.status === "running"
                ? "running..."
                : t.status === "rejected"
                  ? "rejected"
                  : `${t.status}: ${t.summary}`}
            </span>
          </div>
        ))}
      </div>
    </details>
  );
};
