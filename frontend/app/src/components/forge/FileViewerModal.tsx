import React, { useEffect, useState } from "react";
import { Highlight, themes, type Language } from "prism-react-renderer";
import type { WorkspaceFile } from "../../types/forge";
import { ForgeIcon } from "./ForgeIcon";

const FORGE_VIEWER_THEME = {
  ...themes.vsDark,
  plain: {
    color: "#d7dfdc",
    backgroundColor: "transparent",
  },
};

function detectLanguage(path: string): Language {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, Language> = {
    ts: "typescript",
    tsx: "tsx",
    js: "javascript",
    jsx: "jsx",
    mjs: "javascript",
    py: "python",
    rs: "rust",
    json: "json",
    css: "css",
    html: "markup",
    md: "markdown",
    yml: "yaml",
    yaml: "yaml",
    sh: "bash",
    sql: "sql",
  };
  return map[ext] || "typescript";
}

interface Props {
  file: WorkspaceFile | null;
  onClose: () => void;
  onAskAboutFile: (path: string) => void;
}

export const FileViewerModal: React.FC<Props> = ({ file, onClose, onAskAboutFile }) => {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!file) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [file, onClose]);

  if (!file) return null;

  const lines = file.content.split(/\r?\n/);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(file.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard errors
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Viewing ${file.path}`}
      onClick={onClose}
    >
      <div className="modal-card modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="panel-title">
          <div>
            <span className="eyebrow">FILE VIEWER · {lines.length} LINES</span>
            <h3>{file.path}</h3>
          </div>
          <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
            <button type="button" className="code-btn" onClick={() => void handleCopy()}>
              <ForgeIcon name={copied ? "check" : "copy"} className="icon-xs" />
              {copied ? "Copied" : "Copy"}
            </button>
            <button
              type="button"
              className="code-btn apply"
              onClick={() => {
                onAskAboutFile(file.path);
                onClose();
              }}
            >
              Ask FORGE
            </button>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close viewer">
              <ForgeIcon name="close" />
            </button>
          </div>
        </div>
        <div className="modal-body">
          <Highlight
            theme={FORGE_VIEWER_THEME}
            code={file.content}
            language={detectLanguage(file.path)}
          >
            {({ tokens, getLineProps, getTokenProps }) => (
              <div className="file-viewer-scroll">
                {tokens.map((line, idx) => {
                  const lineProps = getLineProps({ line });
                  return (
                    <div key={idx} {...lineProps} className="fv-line">
                      <span className="fv-num">{idx + 1}</span>
                      <span className="fv-text">
                        {line.map((token, key) => (
                          <span key={key} {...getTokenProps({ token })} />
                        ))}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </Highlight>
        </div>
      </div>
    </div>
  );
};
