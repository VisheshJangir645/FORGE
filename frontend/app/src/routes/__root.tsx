import {
  Outlet,
  Link,
  createRootRoute,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import type { ReactNode } from "react";

import appCss from "../styles.css?url";
import appMetaJson from "../app-meta.json";

const DEFAULT_TITLE = "FORGE — Dynamic Code Intelligence";
const DEFAULT_DESCRIPTION =
  "A private, multi-provider AI coding assistant supporting Ollama, OpenAI-compatible APIs, and Google Gemini.";

type AppMeta = {
  og_title?: string | null;
  og_description?: string | null;
  og_image_url?: string | null;
  favicon_url?: string | null;
};

const appMeta = appMetaJson as AppMeta;

function buildHead(meta: AppMeta) {
  const title = meta.og_title ?? DEFAULT_TITLE;
  const description = meta.og_description ?? DEFAULT_DESCRIPTION;

  return {
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      ...(meta.og_image_url ? [{ property: "og:image", content: meta.og_image_url }] : []),
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      ...(meta.favicon_url ? [{ rel: "icon", href: meta.favicon_url }] : []),
    ],
  };
}

function NotFoundComponent() {
  return (
    <div className="forge-shell" style={{ display: "grid", placeItems: "center", padding: "24px" }}>
      <div style={{ textAlign: "center", maxWidth: "420px" }}>
        <h1 style={{ fontSize: "24px", marginBottom: "8px" }}>404 — Page not found</h1>
        <p style={{ color: "var(--forge-muted)", fontSize: "13px", marginBottom: "16px" }}>
          The page you are looking for does not exist.
        </p>
        <Link to="/" className="scope-btn" style={{ display: "inline-flex", alignItems: "center" }}>
          Go home
        </Link>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  console.error(error);
  const router = useRouter();

  return (
    <div className="forge-shell" style={{ display: "grid", placeItems: "center", padding: "24px" }}>
      <div style={{ textAlign: "center", maxWidth: "460px" }}>
        <h1 style={{ fontSize: "20px", marginBottom: "8px" }}>Something went wrong</h1>
        <p style={{ color: "var(--forge-muted)", fontSize: "13px", marginBottom: "16px" }}>
          {error.message || "An unexpected error occurred."}
        </p>
        <div style={{ display: "flex", gap: "8px", justifyContent: "center" }}>
          <button
            type="button"
            className="scope-btn"
            onClick={() => {
              void router.invalidate();
              reset();
            }}
          >
            Try again
          </button>
          <a
            href="/"
            className="scope-btn"
            style={{ display: "inline-flex", alignItems: "center" }}
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRoute({
  head: () => buildHead(appMeta),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-theme="default-dark" style={{ colorScheme: "dark" }}>
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  return <Outlet />;
}
