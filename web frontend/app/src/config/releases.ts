export type TargetOS = "windows" | "mac" | "linux" | "vscode";

export interface ReleaseArtifact {
  os: TargetOS;
  label: string;
  icon: string;
  version: string;
  sizeLabel: string;
  filename: string;
  downloadUrl: string | null;
  sha256: string | null;
  steps: string[];
}

const VERSION = import.meta.env.VITE_FORGE_VERSION || "v0.1.0";
const CLEAN_VERSION = VERSION.replace(/^v/, "");
const WIN_FILENAME = `FORGE_${CLEAN_VERSION}_x64-setup.exe`;

const DEFAULT_WIN_URL =
  import.meta.env.VITE_FORGE_WIN_URL ||
  `https://github.com/VisheshJangir645/FORGE/releases/download/${VERSION}/${WIN_FILENAME}`;

const DEFAULT_WIN_SHA256 =
  import.meta.env.VITE_FORGE_WIN_SHA256 ||
  "bff29718d0ac033652c8ae2cafe2e82c9d2c89a7535d0a6e93c8ce3ae50f90d2";

export const RELEASES: Record<TargetOS, ReleaseArtifact> = {
  windows: {
    os: "windows",
    label: "Windows",
    icon: "⊞",
    version: VERSION,
    sizeLabel: "41.23 MB",
    filename: WIN_FILENAME,
    downloadUrl: DEFAULT_WIN_URL,
    sha256: DEFAULT_WIN_SHA256,
    steps: [
      `Run ${WIN_FILENAME} to install FORGE and its local bridge (if SmartScreen appears, click More info → Run anyway).`,
      "Accept the optional Ollama prompt (or configure Gemini / OpenAI-compatible in Settings).",
      "Launch FORGE from the Start Menu or Desktop shortcut.",
    ],
  },
  mac: {
    os: "mac",
    label: "macOS",
    icon: "⌘",
    version: VERSION,
    sizeLabel: "Pending",
    filename: "Package coming soon",
    downloadUrl: import.meta.env.VITE_FORGE_MAC_URL || null,
    sha256: import.meta.env.VITE_FORGE_MAC_SHA256 || null,
    steps: [
      "macOS universal build is in preparation.",
      "Install Ollama via Homebrew or ollama.com in the meantime.",
      "Check back for the signed .dmg release.",
    ],
  },
  linux: {
    os: "linux",
    label: "Linux",
    icon: "◉",
    version: VERSION,
    sizeLabel: "Pending",
    filename: "Package coming soon",
    downloadUrl: import.meta.env.VITE_FORGE_LINUX_URL || null,
    sha256: import.meta.env.VITE_FORGE_LINUX_SHA256 || null,
    steps: [
      "Linux AppImage & tarball builds are in preparation.",
      "You can run FORGE from source via `bun run dev`.",
      "Start Ollama locally on port 11434 to connect.",
    ],
  },
  vscode: {
    os: "vscode",
    label: "VS Code",
    icon: "⌘",
    version: "1.0.0",
    sizeLabel: "11.0 KB",
    filename: "forge-1.0.0.vsix",
    downloadUrl: import.meta.env.VITE_FORGE_VSIX_URL || "/downloads/forge-1.0.0.vsix",
    sha256:
      import.meta.env.VITE_FORGE_VSIX_SHA256 ||
      "1b7dc6bd41a1356a9917b2c1d6108784da4bce374463512889720ac0468d98aa",
    steps: [
      "Download forge-1.0.0.vsix or install from the VS Code Extensions view.",
      "Run `code --install-extension forge-1.0.0.vsix` in your terminal.",
      "Use `Ctrl+Shift+G` in any editor to generate, refactor, or explain code.",
    ],
  },
};
