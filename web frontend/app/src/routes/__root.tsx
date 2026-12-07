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

const DEFAULT_TITLE = "FORGE | Local AI Coding Workspace";
const DEFAULT_DESCRIPTION =
  "Download FORGE, a private local AI coding assistant built around Ollama and your own development environment.";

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
      { name: "twitter:card", content: meta.og_image_url ? "summary_large_image" : "summary" },
      ...(meta.og_image_url
        ? [
            { property: "og:image", content: meta.og_image_url },
            { name: "twitter:image", content: meta.og_image_url },
          ]
        : []),
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      ...(meta.favicon_url ? [{ rel: "icon", href: meta.favicon_url }] : []),
    ],
  };
}

function NotFoundComponent() {
  return (
    <main
      style={{
        minHeight: "100dvh",
        display: "grid",
        placeItems: "center",
        padding: "24px",
        textAlign: "center",
      }}
    >
      <div>
        <p className="section-kicker">404</p>
        <h1 style={{ fontSize: "32px", margin: "8px 0 12px" }}>Page not found</h1>
        <p style={{ color: "var(--muted)", marginBottom: "24px" }}>
          The page you are looking for does not exist.
        </p>
        <Link to="/" className="download-cta">
          Back to FORGE
        </Link>
      </div>
    </main>
  );
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  console.error(error);
  const router = useRouter();

  return (
    <main
      style={{
        minHeight: "100dvh",
        display: "grid",
        placeItems: "center",
        padding: "24px",
        textAlign: "center",
      }}
    >
      <div>
        <p className="section-kicker">ERROR</p>
        <h1 style={{ fontSize: "28px", margin: "8px 0 12px" }}>Something went wrong</h1>
        <p style={{ color: "var(--muted)", marginBottom: "24px" }}>
          Unable to render this page. Please try refreshing.
        </p>
        <button
          type="button"
          className="download-cta"
          onClick={() => {
            router.invalidate();
            reset();
          }}
        >
          Try again
        </button>
      </div>
    </main>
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
    <html lang="en" style={{ colorScheme: "dark" }}>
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
