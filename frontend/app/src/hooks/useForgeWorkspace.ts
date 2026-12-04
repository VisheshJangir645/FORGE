import { useCallback, useMemo, useState } from "react";
import type { WorkspaceFile } from "../types/forge";

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "out",
  "build",
  "__pycache__",
  ".next",
  ".turbo",
]);
const MAX_FILES = 150;
const MAX_FILE_BYTES = 120_000;

function isLikelyText(name: string): boolean {
  return !/\.(png|jpg|jpeg|gif|webp|ico|pdf|zip|gz|exe|dll|so|woff2?|ttf|eot|mp4|mp3|vsix)$/i.test(
    name,
  );
}

export interface DisplayedWorkspace {
  name: string;
  filesCount: number;
  files: WorkspaceFile[];
  stats: { filesCount: number; tokensLabel: string };
}

export function resolveDisplayedWorkspace(params: {
  workspaceMode: "browser" | "bridge";
  bridgeRoot: string;
  bridgeFilesMeta: Array<{ path: string; size: number }>;
  browserWorkspaceName: string;
  browserFiles: WorkspaceFile[];
  browserStats: { filesCount: number; tokensLabel: string };
}): DisplayedWorkspace {
  const {
    workspaceMode,
    bridgeRoot,
    bridgeFilesMeta,
    browserWorkspaceName,
    browserFiles,
    browserStats,
  } = params;

  if (workspaceMode === "bridge") {
    const trimmedRoot = bridgeRoot.trim().replace(/[\\/]+$/, "");
    const rootSegments = trimmedRoot ? trimmedRoot.split(/[\\/]/).filter(Boolean) : [];
    const name = rootSegments[rootSegments.length - 1] || trimmedRoot || "No folder loaded";
    const files: WorkspaceFile[] = bridgeFilesMeta.map((f) => ({
      path: f.path,
      name: f.path.split(/[\\/]/).pop() || f.path,
      content: "",
      size: f.size,
    }));
    return {
      name,
      filesCount: files.length,
      files,
      stats: { filesCount: files.length, tokensLabel: "on-disk" },
    };
  }

  return {
    name: browserWorkspaceName,
    filesCount: browserFiles.length,
    files: browserFiles,
    stats: browserStats,
  };
}

export function buildWorkspaceContext(
  files: WorkspaceFile[],
  includedPaths: Set<string>,
  selectedPath: string | null,
  charBudget: number,
): string {
  const ordered: WorkspaceFile[] = [];
  if (selectedPath) {
    const active = files.find((f) => f.path === selectedPath);
    if (active) ordered.push(active);
  }
  for (const f of files) {
    if (includedPaths.has(f.path) && f.path !== selectedPath) {
      ordered.push(f);
    }
  }

  let used = 0;
  const parts: string[] = [];
  for (const file of ordered) {
    const header = `--- FILE: ${file.path} ---\n`;
    const remaining = charBudget - used - header.length;
    if (remaining <= 100) break;
    const body =
      file.content.length > remaining
        ? `${file.content.slice(0, remaining)}\n...[truncated]`
        : file.content;
    parts.push(`${header}${body}`);
    used += header.length + body.length;
  }
  return parts.join("\n\n");
}

export function useForgeWorkspace() {
  const [workspaceName, setWorkspaceName] = useState<string>("No folder loaded");
  const [files, setFiles] = useState<WorkspaceFile[]>([]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [includedPaths, setIncludedPaths] = useState<Set<string>>(new Set());
  const [isLoading, setIsLoading] = useState(false);

  const openDirectory = useCallback(async () => {
    type DirectoryHandleLike = {
      name?: string;
      values: () => AsyncIterable<{
        kind: "directory" | "file";
        name: string;
        getFile?: () => Promise<File>;
      }>;
    };
    const win = window as unknown as { showDirectoryPicker?: () => Promise<DirectoryHandleLike> };
    const picker = win.showDirectoryPicker;
    if (typeof picker !== "function") {
      throw new Error(
        'Directory picker is not supported in this browser. Use "Add files" instead.',
      );
    }

    setIsLoading(true);
    try {
      const dirHandle = await picker();
      const loaded: WorkspaceFile[] = [];

      const walk = async (handle: DirectoryHandleLike, prefix: string) => {
        for await (const entry of handle.values()) {
          if (loaded.length >= MAX_FILES) break;
          if (entry.kind === "directory") {
            if (!IGNORED_DIRS.has(entry.name)) {
              await walk(
                entry as unknown as DirectoryHandleLike,
                prefix ? `${prefix}/${entry.name}` : entry.name,
              );
            }
          } else if (entry.kind === "file" && isLikelyText(entry.name) && entry.getFile) {
            const file = await entry.getFile();
            if (file.size <= MAX_FILE_BYTES) {
              const content = await file.text();
              const path = prefix ? `${prefix}/${entry.name}` : entry.name;
              loaded.push({
                path,
                name: entry.name,
                content,
                size: file.size,
                handle: entry as unknown as FileSystemFileHandle,
              });
            }
          }
        }
      };

      await walk(dirHandle, "");
      loaded.sort((a, b) => a.path.localeCompare(b.path));
      setWorkspaceName(dirHandle.name || "Workspace");
      setFiles(loaded);
      setSelectedPath(loaded[0]?.path ?? null);
      setIncludedPaths(new Set(loaded.slice(0, 3).map((f) => f.path)));
    } finally {
      setIsLoading(false);
    }
  }, []);

  const addFileList = useCallback(async (fileList: FileList) => {
    setIsLoading(true);
    try {
      const added: WorkspaceFile[] = [];
      for (const file of Array.from(fileList)) {
        if (!isLikelyText(file.name) || file.size > MAX_FILE_BYTES) continue;
        const content = await file.text();
        const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
        const path = relPath || file.name;
        added.push({ path, name: file.name, content, size: file.size });
      }
      if (added.length === 0) return;

      setFiles((prev) => {
        const map = new Map(prev.map((f) => [f.path, f]));
        for (const f of added) map.set(f.path, f);
        return Array.from(map.values()).sort((a, b) => a.path.localeCompare(b.path));
      });
      setWorkspaceName((prev) => (prev === "No folder loaded" ? "Uploaded Files" : prev));
      setSelectedPath((prev) => prev ?? added[0].path);
      setIncludedPaths((prev) => {
        const next = new Set(prev);
        for (const f of added.slice(0, 3)) next.add(f.path);
        return next;
      });
    } finally {
      setIsLoading(false);
    }
  }, []);

  const toggleIncluded = useCallback((path: string) => {
    setIncludedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const applyCodeToFile = useCallback(
    async (path: string, newContent: string) => {
      const target = files.find((f) => f.path === path);
      if (!target) throw new Error(`File ${path} not found in workspace.`);
      const writableHandle = target.handle as
        | (FileSystemFileHandle & {
            createWritable?: () => Promise<{
              write: (data: string) => Promise<void>;
              close: () => Promise<void>;
            }>;
          })
        | undefined;
      let persistedToDisk = false;
      if (writableHandle && typeof writableHandle.createWritable === "function") {
        const writable = await writableHandle.createWritable();
        await writable.write(newContent);
        await writable.close();
        persistedToDisk = true;
      }
      setFiles((prev) =>
        prev.map((f) =>
          f.path === path ? { ...f, content: newContent, size: newContent.length } : f,
        ),
      );
      return { persistedToDisk };
    },
    [files],
  );

  const stats = useMemo(() => {
    const totalChars = files.reduce((sum, f) => sum + f.content.length, 0);
    return {
      filesCount: files.length,
      tokensLabel:
        totalChars >= 1000 ? `${(totalChars / 4000).toFixed(1)}k` : `${Math.ceil(totalChars / 4)}`,
    };
  }, [files]);

  const removeFile = useCallback((path: string) => {
    setFiles((prev) => prev.filter((f) => f.path !== path));
    setIncludedPaths((prev) => {
      if (!prev.has(path)) return prev;
      const next = new Set(prev);
      next.delete(path);
      return next;
    });
    setSelectedPath((prev) => (prev === path ? null : prev));
  }, []);

  const clearWorkspace = useCallback(() => {
    setWorkspaceName("No folder loaded");
    setFiles([]);
    setSelectedPath(null);
    setIncludedPaths(new Set());
  }, []);

  return {
    workspaceName,
    files,
    selectedPath,
    setSelectedPath,
    includedPaths,
    toggleIncluded,
    openDirectory,
    addFileList,
    applyCodeToFile,
    removeFile,
    clearWorkspace,
    isLoading,
    stats,
  };
}
