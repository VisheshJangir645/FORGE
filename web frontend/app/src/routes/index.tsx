import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { RELEASES, type TargetOS } from "../config/releases";

export const Route = createFileRoute("/")({
  component: Index,
});

function Index() {
  const [os, setOs] = useState<TargetOS>("windows");
  const [copied, setCopied] = useState(false);

  const activeRelease = RELEASES[os];
  const primaryRelease = RELEASES.windows;
  const activeHash = activeRelease.sha256 || "";

  const copyChecksum = async () => {
    if (!activeHash) return;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(activeHash);
      } else {
        const el = document.createElement("textarea");
        el.value = activeHash;
        el.style.position = "fixed";
        el.style.opacity = "0";
        document.body.appendChild(el);
        el.select();
        document.execCommand("copy");
        document.body.removeChild(el);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <main className="forge-download">
      <nav className="topbar">
        <Link className="brand" to="/" aria-label="FORGE home">
          <span className="brand-mark">F</span>
          <span>FORGE</span>
        </Link>
        <div className="nav-links">
          <a href="#features">Features</a>
          <a href="#install">Install</a>
          <a href="#security">Privacy</a>
        </div>
        <a className="nav-download" href="#download">
          Download <span>↗</span>
        </a>
      </nav>

      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow">
            <span className="live-dot" />
            LOCAL AI CODE ASSISTANT
          </div>
          <h1>
            Your code.
            <br />
            <em>Your machine.</em>
          </h1>
          <p>
            FORGE brings a private coding agent, Ollama models, and your project context into one
            workspace.
          </p>
          <div className="hero-actions">
            {primaryRelease.downloadUrl && (
              <a
                className="download-cta"
                href={primaryRelease.downloadUrl}
                download={primaryRelease.filename}
                rel="noopener noreferrer"
              >
                Download FORGE <span className="arrow">↓</span>
              </a>
            )}
            <a className="source-cta" href="#install">
              View installation <span>→</span>
            </a>
          </div>
          <div className="platform-note">
            <span>{primaryRelease.label} package</span>
            <span className="separator">·</span>
            <span>{primaryRelease.version}</span>
            <span className="separator">·</span>
            <span>{primaryRelease.sizeLabel}</span>
          </div>
        </div>

        <div className="hero-visual" aria-label="FORGE desktop application preview">
          <div className="window-shadow" />
          <div className="app-window">
            <div className="window-bar">
              <div className="traffic">
                <i />
                <i />
                <i />
              </div>
              <div className="window-title">FORGE / workspace</div>
              <div className="runtime">LOCAL</div>
            </div>
            <div className="window-body">
              <aside className="mini-sidebar">
                <div className="mini-logo">F</div>
                <span className="active">⌁</span>
                <span>⌘</span>
                <span>◫</span>
                <span>◌</span>
              </aside>
              <div className="editor">
                <div className="editor-head">
                  <span>auth.service.ts</span>
                  <span className="unsaved">●</span>
                </div>
                <div className="code">
                  <p>
                    <b>01</b>
                    <span>
                      <em>import</em> &#123; verifyToken &#125; <em>from</em>{" "}
                      <strong>"./crypto"</strong>;
                    </span>
                  </p>
                  <p>
                    <b>02</b>
                    <span />
                  </p>
                  <p>
                    <b>03</b>
                    <span>
                      <em>export async function</em> <strong>authenticate</strong>(token: string)
                      &#123;
                    </span>
                  </p>
                  <p>
                    <b>04</b>
                    <span className="indent">
                      <em>const</em> session = <strong>await</strong> verifyToken(token);
                    </span>
                  </p>
                  <p>
                    <b>05</b>
                    <span className="indent">
                      <strong>return</strong> session.user;
                    </span>
                  </p>
                  <p>
                    <b>06</b>
                    <span>&#125;</span>
                  </p>
                </div>
                <div className="cursor-line">▋</div>
              </div>
              <div className="agent-panel">
                <div className="agent-label">FORGE AGENT</div>
                <p className="agent-title">Local context loaded</p>
                <p className="agent-copy">148 files indexed. Ollama is connected and ready.</p>
                <div className="agent-command">
                  <span>↳</span> Review authentication flow
                </div>
                <div className="agent-response">
                  <span className="lime-bar" />
                  <div>
                    <strong>3 issues found</strong>
                    <small>Token expiry can be moved server-side.</small>
                  </div>
                </div>
              </div>
            </div>
            <div className="window-status">
              <span>ollama</span>
              <span>qwen3-coder:30b</span>
              <span className="status-local">● LOCAL</span>
            </div>
          </div>
        </div>
      </section>

      <section className="trust-line" id="features">
        <span>Built for developers who want control over their code.</span>
        <div>
          <span>OLLAMA</span>
          <span>VS CODE</span>
          <span>MULTI-PROVIDER</span>
          <span>LOCAL FIRST</span>
        </div>
      </section>

      <section className="feature-section">
        <div className="section-intro">
          <p className="section-kicker">WHAT YOU GET</p>
          <h2>One local layer for the whole coding loop.</h2>
        </div>
        <div className="feature-list">
          <article className="feature-row">
            <div className="feature-number">01</div>
            <div>
              <h3>Run models locally</h3>
              <p>Connect FORGE to Ollama and choose the coding model that fits your machine.</p>
            </div>
            <div className="feature-visual model-visual">
              <span>OLLAMA</span>
              <strong>qwen3-coder:30b</strong>
              <small>localhost:11434</small>
            </div>
          </article>
          <article className="feature-row">
            <div className="feature-number">02</div>
            <div>
              <h3>Bring your project context</h3>
              <p>
                Files, git history, approved MCP tools, and active code stay inside your workspace.
              </p>
            </div>
            <div className="feature-visual context-visual">
              <span>PROJECT SCOPE</span>
              <div>
                <i /> src/auth/service.ts
              </div>
              <div>
                <i /> src/api/client.ts
              </div>
              <div>
                <i /> tests/auth.test.ts
              </div>
            </div>
          </article>
          <article className="feature-row">
            <div className="feature-number">03</div>
            <div>
              <h3>Use it inside VS Code</h3>
              <p>
                Keep the same local runtime available from the editor when you want assistance
                beside your code.
              </p>
            </div>
            <div className="feature-visual vscode-visual">
              <div className="vscode-top">
                <span>FORGE</span>
                <b>⌘K</b>
              </div>
              <div className="vscode-lines">
                <i />
                <i />
                <i />
                <i />
              </div>
              <strong>Ask FORGE</strong>
            </div>
          </article>
        </div>
      </section>

      <section className="download-section" id="download">
        <div className="download-card">
          <div>
            <p className="section-kicker">GET FORGE</p>
            <h2>Start local.</h2>
            <p className="download-copy">
              Download the current package, install it, then connect your Ollama runtime.
            </p>
          </div>
          <div className="download-controls" id="install">
            <div className="os-tabs" role="tablist" aria-label="Operating system">
              {(["windows", "mac", "linux", "vscode"] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={os === key}
                  className={os === key ? "selected" : ""}
                  onClick={() => setOs(key)}
                >
                  {RELEASES[key].label}
                </button>
              ))}
            </div>
            <div className="package-card">
              <div className="package-icon">{activeRelease.icon}</div>
              <div className="package-info">
                <strong>
                  {activeRelease.os === "vscode"
                    ? "FORGE VS Code Extension"
                    : `FORGE ${activeRelease.label}`}
                </strong>
                <span>{activeRelease.filename}</span>
              </div>
              {activeRelease.downloadUrl ? (
                <a
                  className="package-download"
                  href={activeRelease.downloadUrl}
                  download={activeRelease.filename}
                  rel="noopener noreferrer"
                  aria-label={`Download FORGE for ${activeRelease.label}`}
                >
                  ↓
                </a>
              ) : (
                <span className="package-soon">SOON</span>
              )}
            </div>
            {activeRelease.steps.map((stepText, idx) => (
              <div className="install-step" key={idx}>
                <span>{String(idx + 1).padStart(2, "0")}</span>
                <p>{stepText}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="security-section" id="security">
        <div className="security-mark">F</div>
        <div>
          <p className="section-kicker">PRIVATE BY DEFAULT</p>
          <h2>Your code does not need a round trip.</h2>
          <p>
            FORGE is designed around a local runtime. Keep project context, model execution, and
            approved tools on your own machine.
          </p>
        </div>
        <div className="security-facts">
          <div>
            <span>01</span>
            <strong>Local model runtime</strong>
          </div>
          <div>
            <span>02</span>
            <strong>Approved tool access</strong>
          </div>
          <div>
            <span>03</span>
            <strong>No community feed</strong>
          </div>
        </div>
      </section>

      <section className="integrity">
        <div>
          <p className="section-kicker">PACKAGE INTEGRITY</p>
          <h2>Verify before you run.</h2>
        </div>
        <div className="checksum">
          <div>
            <span>SHA-256 ({activeRelease.label})</span>
            <code>{activeHash || "Pending release checksum"}</code>
          </div>
          {activeHash && (
            <button type="button" onClick={copyChecksum}>
              {copied ? "Copied" : "Copy hash"}
            </button>
          )}
        </div>
      </section>

      <footer>
        <div className="brand footer-brand">
          <span className="brand-mark">F</span>
          <span>FORGE</span>
        </div>
        <span>Local AI coding workspace.</span>
        <div className="footer-links">
          <a href="#features">Features</a>
          <a href="#install">Install</a>
          <a href="#security">Privacy</a>
        </div>
      </footer>
    </main>
  );
}
