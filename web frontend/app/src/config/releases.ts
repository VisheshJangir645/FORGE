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

const DEFAULT_WIN_URL =
  import.meta.env.VITE_FORGE_WIN_URL ||
  "https://d2ol7oe51mr4n9.cloudfront.net/user_3JeCwhwyibsDETsSKoIFPErjpz3/ff098a8c-49b4-4e25-bb59-7f0293b6d787.zip";

const DEFAULT_WIN_SHA256 =
  import.meta.env.VITE_FORGE_WIN_SHA256 ||
  "2ffb8369c4f4af502b480b9347c99d8c2c6c8a2c06f56a6a6ac08838a54a4719";

const VERSION = import.meta.env.VITE_FORGE_VERSION || "v0.1.0";

export const RELEASES: Record<TargetOS, ReleaseArtifact> = {
  windows: {
    os: "windows",
    label: "Windows",
    icon: "⊞",
    version: VERSION,
    sizeLabel: "41.95 MB",
    filename: "FORGE_0.1.0_x64-setup.exe",
    downloadUrl: DEFAULT_WIN_URL,
    sha256: DEFAULT_WIN_SHA256,
    steps: [
      "Run FORGE_0.1.0_x64-setup.exe to install FORGE and its local bridge.",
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
    sizeLabel: "10.8 KB",
    filename: "forge-1.0.0.vsix",
    downloadUrl: import.meta.env.VITE_FORGE_VSIX_URL || "/downloads/forge-1.0.0.vsix",
    sha256:
      import.meta.env.VITE_FORGE_VSIX_SHA256 ||
      "8842d8d459cea64018d34615710425fcff24a135745ee6d8c713a0059efc023e",
    steps: [
      "Download forge-1.0.0.vsix or install from the VS Code Extensions view.",
      "Run `code --install-extension forge-1.0.0.vsix` in your terminal.",
      "Use `Ctrl+Shift+G` in any editor to generate, refactor, or explain code.",
    ],
  },
};
