import React, { memo, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Highlight, themes, type Language } from "prism-react-renderer";
import { normalizeStreamingMarkdown } from "../../lib/markdown";
import { ForgeIcon } from "./ForgeIcon";

const FORGE_PRISM_THEME = {
  ...themes.vsDark,
  plain: {
    color: "#d1d8d5",
    backgroundColor: "transparent",
  },
};

function mapLanguage(lang: string): Language {
  const normalized = lang.toLowerCase();
  if (normalized === "ts") return "typescript";
  if (normalized === "js") return "javascript";
  if (normalized === "py") return "python";
  if (normalized === "sh" || normalized === "shell" || normalized === "zsh") return "bash";
  if (normalized === "yml") return "yaml";
  return (normalized || "text") as Language;
}

interface CodeCardProps {
  lang: string;
  code: string;
  activeFilePath: string | null;
  canApply?: boolean;
  onApplyCode?: (code: string) => void;
}

const CodeCard: React.FC<CodeCardProps> = ({
  lang,
  code,
  activeFilePath,
  canApply = false,
  onApplyCode,
}) => {
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const lineCount = code.split("\n").length;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard errors
    }
  };

  return (
    <div className={expanded ? "code-card expanded" : "code-card"}>
      <div className="code-head">
        <span>{lang}</span>
        <div className="code-actions">
          <span>{lineCount} lines</span>
          {lineCount > 25 && (
            <button
              type="button"
              className="code-btn"
              onClick={() => setExpanded((v) => !v)}
              title={expanded ? "Collapse code block" : "Expand full code block"}
            >
              {expanded ? "Collapse" : "Expand"}
            </button>
          )}
          <button type="button" className="code-btn" onClick={handleCopy} title="Copy code">
            <ForgeIcon name={copied ? "check" : "copy"} className="icon-xs" />
            {copied ? "Copied" : "Copy"}
          </button>
          {onApplyCode && (activeFilePath || canApply) && (
            <button
              type="button"
              className="code-btn apply"
              onClick={() => onApplyCode(code)}
              title={activeFilePath ? `Apply to ${activeFilePath}` : "Apply to workspace file"}
            >
              {activeFilePath ? `Apply to ${activeFilePath.split("/").pop()}` : "Apply…"}
            </button>
          )}
        </div>
      </div>
      <Highlight theme={FORGE_PRISM_THEME} code={code} language={mapLanguage(lang)}>
        {({ style, tokens, getLineProps, getTokenProps }) => (
          <pre style={{ ...style, background: "transparent" }}>
            <code>
              {tokens.map((line, i) => (
                <div key={i} {...getLineProps({ line })}>
                  {line.map((token, key) => (
                    <span key={key} {...getTokenProps({ token })} />
                  ))}
                </div>
              ))}
            </code>
          </pre>
        )}
      </Highlight>
    </div>
  );
};

interface Props {
  text: string;
  activeFilePath: string | null;
  canApply?: boolean;
  onApplyCode?: (code: string) => void;
}

export const MessageContent: React.FC<Props> = memo(
  ({ text, activeFilePath, canApply = false, onApplyCode }) => {
    const normalized = useMemo(() => normalizeStreamingMarkdown(text), [text]);

    return (
      <div className="msg-rich">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            a({ href, children }) {
              return (
                <a href={href} target="_blank" rel="noreferrer noopener">
                  {children}
                </a>
              );
            },
            pre({ children }) {
              return <>{children}</>;
            },
            code({ className, children, ...props }) {
              const match = /language-([^\s]+)/.exec(className || "");
              const raw = String(children).replace(/\n$/, "");
              const isBlock = Boolean(match) || raw.includes("\n");
              if (!isBlock) {
                return (
                  <code className="inline-code" {...props}>
                    {children}
                  </code>
                );
              }
              return (
                <CodeCard
                  lang={match?.[1] || "text"}
                  code={raw}
                  activeFilePath={activeFilePath}
                  canApply={canApply}
                  onApplyCode={onApplyCode}
                />
              );
            },
          }}
        >
          {normalized}
        </ReactMarkdown>
      </div>
    );
  },
);
MessageContent.displayName = "MessageContent";
