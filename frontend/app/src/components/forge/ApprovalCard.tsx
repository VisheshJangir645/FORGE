import React, { useMemo } from "react";
import { computeLineDiff } from "../../lib/lineDiff";
import type { PendingApprovalRequest } from "../../types/forge";

interface Props {
  request: PendingApprovalRequest;
  onDecision: (decision: "approve" | "session" | "reject") => void;
}

export const ApprovalCard: React.FC<Props> = ({ request, onDecision }) => {
  const diffLines = useMemo(() => {
    if (request.beforeContent === undefined || request.afterContent === undefined) return null;
    return computeLineDiff(request.beforeContent, request.afterContent).slice(0, 120);
  }, [request.beforeContent, request.afterContent]);

  const sessionLabel =
    request.toolName === "run_workspace_command"
      ? request.sessionPrefixCandidate
        ? `Allow "${request.sessionPrefixCandidate}*" for Session`
        : null
      : `Allow ${request.toolName} for Session`;

  return (
    <div className="approval-card" role="region" aria-label="Tool approval required">
      <div className="approval-head">
        <div>
          <span className="eyebrow approval-eyebrow">
            APPROVAL REQUIRED ({request.risk.toUpperCase()})
          </span>
          <div className="approval-title">
            <code>{request.toolName}</code>
            {request.filePath ? ` — ${request.filePath}` : ""}
          </div>
        </div>
      </div>

      {request.command && (
        <div className="approval-cmd">
          <div>
            <strong>cwd:</strong> <code>{request.cwd || "."}</code>
          </div>
          <pre className="approval-pre">
            <code>{request.command}</code>
          </pre>
        </div>
      )}

      {diffLines && (
        <pre className="approval-pre approval-diff">
          {diffLines.map((line, idx) => (
            <div key={idx} className={`approval-diff-line diff-${line.type}`}>
              {line.type === "add" ? "+ " : line.type === "remove" ? "- " : "  "}
              {line.text}
            </div>
          ))}
        </pre>
      )}

      {!request.command && !diffLines && (
        <pre className="approval-pre approval-args">
          <code>{JSON.stringify(request.args, null, 2)}</code>
        </pre>
      )}

      <div className="approval-actions">
        <button type="button" className="scope-btn primary" onClick={() => onDecision("approve")}>
          Approve
        </button>
        {sessionLabel && (
          <button type="button" className="scope-btn" onClick={() => onDecision("session")}>
            {sessionLabel}
          </button>
        )}
        <button type="button" className="scope-btn danger" onClick={() => onDecision("reject")}>
          Reject
        </button>
      </div>
    </div>
  );
};
