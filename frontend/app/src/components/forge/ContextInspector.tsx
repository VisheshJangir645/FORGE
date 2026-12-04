import React, { useMemo, useRef, useState } from "react";
import { buildFileTree, type FileTreeNode } from "../../lib/fileTree";
import type { ForgeSettings, WorkspaceFile, WorkspaceMode } from "../../types/forge";
import { ForgeIcon } from "./ForgeIcon";

interface Props {
  isOpen: boolean;
  mobileOpen?: boolean;
  workspaceName: string;
  workspaceMode?: WorkspaceMode;
  mcpProxyConnected?: boolean;
  bridgeRoot?: string;
  recentBridgeRoots?: string[];
  onSetBridgeRoot?: (path: string, createIfMissing: boolean) => Promise<void> | void;
  onRefreshBridgeFiles?: () => void;
  files: WorkspaceFile[];
  selectedPath: string | null;
  includedPaths: Set<string>;
  stats: { filesCount: number; tokensLabel: string };
  contextUsedChars?: number;
  settings: ForgeSettings;
  isLoading: boolean;
  onSelectFile: (path: string) => void;
  onViewFile?: (file: WorkspaceFile) => void;
  onToggleIncluded: (path: string) => void;
  onRemoveFile: (path: string) => void;
  onClearWorkspace: () => void;
  onOpenDirectory: () => void;
  onAddFiles: (fileList: FileList) => void;
  onClose: () => void;
}

export const ContextInspector: React.FC<Props> = ({
  isOpen,
  mobileOpen = false,
  workspaceName,
  workspaceMode = "browser",
  mcpProxyConnected = false,
  bridgeRoot = "",
  recentBridgeRoots = [],
  onSetBridgeRoot,
  onRefreshBridgeFiles,
  files,
  selectedPath,
  includedPaths,
  stats,
  contextUsedChars = 0,
  settings,
  isLoading,
  onSelectFile,
  onViewFile,
  onToggleIncluded,
  onRemoveFile,
  onClearWorkspace,
  onOpenDirectory,
  onAddFiles,
  onClose,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState("");
  const [bridgePathDraft, setBridgePathDraft] = useState(bridgeRoot);
  const [createIfMissing, setCreateIfMissing] = useState(false);
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set());

  React.useEffect(() => {
    if (bridgeRoot) setBridgePathDraft(bridgeRoot);
  }, [bridgeRoot]);

  // Auto-expand ancestor folders of selectedPath
  React.useEffect(() => {
    if (!selectedPath) return;
    const parts = selectedPath.split("/").filter(Boolean);
    if (parts.length <= 1) return;
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      let acc = "";
      for (let i = 0; i < parts.length - 1; i++) {
        acc = acc ? `${acc}/${parts[i]}` : parts[i];
        next.add(acc);
      }
      return next;
    });
  }, [selectedPath]);

  const filteredFiles = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => f.path.toLowerCase().includes(q)).slice(0, 100);
  }, [files, filter]);

  const fileTree = useMemo(() => buildFileTree(files), [files]);

  const toggleDir = (dirPath: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  if (!isOpen && !mobileOpen) return null;

  const budgetPct = Math.min(
    100,
    Math.round((contextUsedChars / Math.max(1, settings.contextCharBudget)) * 100),
  );

  const renderFileRow = (file: WorkspaceFile, label: string, depth = 0) => {
    const isSelected = selectedPath === file.path;
    const isIncluded = includedPaths.has(file.path) || isSelected;
    return (
      <div
        className={isSelected ? "file active" : "file"}
        key={file.path}
        style={depth > 0 ? { paddingLeft: `${7 + depth * 12}px` } : undefined}
      >
        <button
          type="button"
          className="file-main"
          onClick={() => onSelectFile(file.path)}
          title={file.path}
        >
          <ForgeIcon name="code" />
          <span className="file-path">{label}</span>
        </button>
        {onViewFile && (
          <button
            type="button"
            className="file-pin"
            onClick={() => onViewFile(file)}
            title={`View ${file.path}`}
          >
            view
          </button>
        )}
        {workspaceMode === "browser" && (
          <>
            <button
              type="button"
              className="file-pin"
              onClick={() => onToggleIncluded(file.path)}
              title={isIncluded ? "Included in prompt" : "Click to pin in prompt"}
            >
              {isIncluded ? "included" : "pin"}
            </button>
            <button
              type="button"
              className="file-pin"
              onClick={() => onRemoveFile(file.path)}
              title={`Remove ${file.path}`}
              aria-label={`Remove ${file.path}`}
            >
              ×
            </button>
          </>
        )}
      </div>
    );
  };

  const renderTreeNodes = (nodes: FileTreeNode[], depth = 0): React.ReactNode =>
    nodes.map((node) => {
      if (!node.isDir && node.file) {
        return renderFileRow(node.file, node.name, depth);
      }
      const isExpanded = expandedDirs.has(node.path);
      return (
        <div key={`dir-${node.path}`}>
          <button
            type="button"
            className="file tree-dir"
            style={depth > 0 ? { paddingLeft: `${7 + depth * 12}px` } : undefined}
            onClick={() => toggleDir(node.path)}
            aria-expanded={isExpanded}
          >
            <span className="tree-caret">{isExpanded ? "▾" : "▸"}</span>
            <ForgeIcon name="folder" />
            <span className="file-path">{node.name}</span>
          </button>
          {isExpanded && renderTreeNodes(node.children, depth + 1)}
        </div>
      );
    });

  return (
    <aside className={mobileOpen ? "inspector mobile-open" : "inspector"}>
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
            <strong>{workspaceMode === "bridge" && bridgeRoot ? bridgeRoot : workspaceName}</strong>
            <span>
              {workspaceMode === "bridge"
                ? "Bridge Disk Mode (on-disk read/write/exec)"
                : files.length > 0
                  ? "Browser Upload Mode (in-memory)"
                  : "Load folder or connect Bridge"}
            </span>
          </div>
          <span className="branch">
            {workspaceMode === "bridge" ? "disk" : `${includedPaths.size} pinned`}
          </span>
        </div>

        {mcpProxyConnected && onSetBridgeRoot && (
          <div className="bridge-path-form">
            <div className="bridge-path-row">
              <input
                type="text"
                list="forge-recent-bridge-roots"
                value={bridgePathDraft}
                onChange={(e) => setBridgePathDraft(e.target.value)}
                placeholder="Bridge workspace path (e.g. D:\projects\my-app)"
                aria-label="Bridge workspace path"
                className="bridge-path-input"
              />
              <button
                type="button"
                className="scope-btn"
                style={{ flex: "none", padding: "5px 10px" }}
                onClick={() => void onSetBridgeRoot(bridgePathDraft, createIfMissing)}
              >
                Set
              </button>
              {onRefreshBridgeFiles && (
                <button
                  type="button"
                  className="scope-btn"
                  style={{ flex: "none", padding: "5px 8px" }}
                  onClick={onRefreshBridgeFiles}
                  title="Refresh bridge workspace files"
                >
                  ↻
                </button>
              )}
            </div>
            <datalist id="forge-recent-bridge-roots">
              {recentBridgeRoots.map((r) => (
                <option key={r} value={r} />
              ))}
            </datalist>
            <label className="bridge-create-check">
              <input
                type="checkbox"
                checked={createIfMissing}
                onChange={(e) => setCreateIfMissing(e.target.checked)}
              />
              <span>Create directory if missing</span>
            </label>
          </div>
        )}
        <div className="stats">
          <div>
            <strong>{stats.filesCount}</strong>
            <span>FILES</span>
          </div>
          <div>
            <strong>{stats.tokensLabel}</strong>
            <span>{workspaceMode === "bridge" ? "STORAGE" : "EST TOKENS"}</span>
          </div>
          <div>
            <strong>{Math.round(settings.contextCharBudget / 1000)}k</strong>
            <span>BUDGET</span>
          </div>
        </div>
        {workspaceMode === "browser" && files.length > 0 && (
          <div
            className="budget-bar-wrap"
            title={`${contextUsedChars} / ${settings.contextCharBudget} chars`}
          >
            <div className="budget-bar-track">
              <div
                className={budgetPct > 90 ? "budget-bar-fill warn" : "budget-bar-fill"}
                style={{ width: `${budgetPct}%` }}
              />
            </div>
            <span className="budget-bar-label">Est. Prompt Context: {budgetPct}%</span>
          </div>
        )}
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
          {files.length > 0 && (
            <button
              type="button"
              className="scope-btn"
              onClick={onClearWorkspace}
              title="Clear loaded workspace"
            >
              Clear
            </button>
          )}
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
          FILES IN CONTEXT{" "}
          <span>{filter.trim() ? `${filteredFiles.length}/${files.length}` : files.length}</span>
        </div>
        {files.length > 5 && (
          <input
            type="search"
            className="file-filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter files..."
            aria-label="Filter workspace files"
          />
        )}
        {files.length === 0 ? (
          <p className="empty-files">
            No files loaded yet. Open a local folder or add files to inject real context into
            prompts.
          </p>
        ) : filter.trim() ? (
          filteredFiles.length === 0 ? (
            <p className="empty-files">No files match &ldquo;{filter}&rdquo;.</p>
          ) : (
            filteredFiles.map((file) => renderFileRow(file, file.path))
          )
        ) : (
          renderTreeNodes(fileTree)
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
            Local Ollama &amp; Bridge requests stay on your machine; cloud providers only receive
            prompts you send.
          </p>
        </div>
      </div>
    </aside>
  );
};
