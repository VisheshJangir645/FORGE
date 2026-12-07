import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ForgeHome } from "./routes/index";
import "./styles.css";

async function hydrateDesktopBridgeConfig() {
  const internals = (
    window as { __TAURI_INTERNALS__?: { invoke?: (cmd: string) => Promise<unknown> } }
  ).__TAURI_INTERNALS__;
  if (typeof internals?.invoke !== "function") return;
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      const cfg = (await internals.invoke("get_bridge_config")) as {
        url?: string;
        token?: string;
      } | null;
      if (cfg?.url) {
        (window as { __FORGE_BRIDGE_URL__?: string }).__FORGE_BRIDGE_URL__ = cfg.url;
        if (cfg.token) {
          (window as { __FORGE_BRIDGE_TOKEN__?: string }).__FORGE_BRIDGE_TOKEN__ = cfg.token;
        }
        return;
      }
    } catch {
      // Sidecar may still be starting; retry briefly
    }
    await new Promise((r) => setTimeout(r, 75));
  }
}

void hydrateDesktopBridgeConfig().finally(() => {
  const rootEl = document.getElementById("root");
  if (rootEl) {
    createRoot(rootEl).render(
      <StrictMode>
        <ForgeHome />
      </StrictMode>,
    );
  }
});
