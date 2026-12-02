import React, { useRef } from "react";
import type { ForgeSettings, WorkspaceFile } from "../../types/forge";
import { ForgeIcon } from "./ForgeIcon";

interface Props {
  isOpen: boolean;
  workspaceName: string;
  files: WorkspaceFile[];
  selectedPath: string | null;
  includedPaths: Set<string>;
  stats: { filesCount: number; tokensLabel: string };
  settings: ForgeSettings;
  isLoading: boolean;
  onSelectFile: (path: string) => void;
  onToggleIncluded: (path: string) => void;
  onOpenDirectory: () => void;
  onAddFiles: (fileList: FileList) => void;
  onClose: () => void;
}

export const ContextInspector: React.FC<Props> = ({
  isOpen,
  workspaceName,
  files,
  selectedPath,
  includedPaths,
  stats,
  settings,
  isLoading,
  onSelectFile,
  onToggleIncluded,
  onOpenDirectory,
  onAddFiles,
  onClose,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  return (
    <aside className="inspector">
      <div className="inspector-head">
        <div>
          <span className="eyebrow">CONTEXT</span>
          <h2>Project scope</h2>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close inspector">
          <ForgeIcon name="close" />
        </button>
      </div>

      <div className="scope-card">
        <div className="scope-top">
          <span className="repo-mark">⌘</span>
          <div>
            <strong>{workspaceName}</strong>
            <span>{files.length > 0 ? "Local workspace" : "Load folder or files"}</span>
          </div>
          <span className="branch">{includedPaths.size} pinned</span>
        </div>
        <div className="stats">
          <div>
            <strong>{stats.filesCount}</strong>
            <span>FILES</span>
          </div>
          <div>
            <strong>{stats.tokensLabel}</strong>
            <span>EST TOKENS</span>
          </div>
          <div>
            <strong>{Math.round(settings.contextCharBudget / 1000)}k</strong>
            <span>BUDGET</span>
          </div>
        </div>
        <div className="scope-actions">
          <button
            type="button"
            className="scope-btn"
            onClick={onOpenDirectory}
            disabled={isLoading}
          >
            {isLoading ? "Loading..." : "Open Folder"}
          </button>
          <button
            type="button"
            className="scope-btn"
            onClick={() => fileInputRef.current?.click()}
            disabled={isLoading}
          >
            Add Files
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            style={{ display: "none" }}
            onChange={(e) => {
              if (e.target.files?.length) onAddFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </div>
      </div>

      <div className="inspector-section">
        <div className="section-title">
          FILES IN CONTEXT <span>{files.length}</span>
        </div>
        {files.length === 0 ? (
          <p className="empty-files">
            No files loaded yet. Open a local folder or add files to inject real context into
            prompts.
          </p>
        ) : (
          files.slice(0, 60).map((file) => {
            const isSelected = selectedPath === file.path;
            const isIncluded = includedPaths.has(file.path) || isSelected;
            return (
              <div className={isSelected ? "file active" : "file"} key={file.path}>
                <button
                  type="button"
                  className="file-main"
                  onClick={() => onSelectFile(file.path)}
                  title={file.path}
                >
                  <ForgeIcon name="code" />
                  <span className="file-path">{file.path}</span>
                </button>
                <button
                  type="button"
                  className="file-pin"
                  onClick={() => onToggleIncluded(file.path)}
                  title={isIncluded ? "Included in prompt" : "Click to pin in prompt"}
                >
                  {isIncluded ? "included" : "pin"}
                </button>
              </div>
            );
          })
        )}
      </div>

      <div className="inspector-section">
        <div className="section-title">RUNTIME</div>
        <div className="runtime-row">
          <span>Provider</span>
          <strong>{settings.provider}</strong>
        </div>
        <div className="runtime-row">
          <span>Endpoint</span>
          <strong title={settings.baseUrl}>{settings.baseUrl}</strong>
        </div>
        <div className="runtime-row">
          <span>Temperature</span>
          <strong>{settings.temperature.toFixed(2)}</strong>
        </div>
      </div>

      <div className="trust">
        <span className="shield">◇</span>
        <div>
          <strong>Configurable Privacy</strong>
          <p>
            {settings.provider === "ollama"
              ? "Ollama runs locally on your machine."
              : `Requests route to your configured ${settings.provider} endpoint.`}
          </p>
        </div>
      </div>
    </aside>
  );
};
