import React, { memo, useState } from "react";
import { ForgeIcon } from "./ForgeIcon";

interface Segment {
  type: "text" | "code";
  content: string;
  lang?: string;
}

function parseSegments(raw: string): Segment[] {
  const segments: Segment[] = [];
  const regex = /```([^\n`]*)\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: "text", content: raw.slice(lastIndex, match.index) });
    }
    segments.push({
      type: "code",
      lang: match[1].trim() || "text",
      content: match[2].replace(/\n$/, ""),
    });
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < raw.length) {
    const tail = raw.slice(lastIndex);
    const unclosed = /^```([^\n`]*)\n([\s\S]*)$/.exec(tail);
    if (unclosed) {
      segments.push({
        type: "code",
        lang: unclosed[1].trim() || "text",
        content: unclosed[2].replace(/\n$/, ""),
      });
    } else {
      const fenceIdx = tail.search(/```[^\n`]*\n/);
      if (fenceIdx >= 0) {
        if (fenceIdx > 0) {
          segments.push({ type: "text", content: tail.slice(0, fenceIdx) });
        }
        const openMatch = /^```([^\n`]*)\n([\s\S]*)$/.exec(tail.slice(fenceIdx));
        if (openMatch) {
          segments.push({
            type: "code",
            lang: openMatch[1].trim() || "text",
            content: openMatch[2].replace(/\n$/, ""),
          });
        }
      } else {
        segments.push({ type: "text", content: tail });
      }
    }
  }
  return segments;
}

function renderInlineText(text: string): React.ReactNode[] {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g);
  return parts.map((part, idx) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
      return (
        <code key={idx} className="inline-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    const linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(part);
    if (linkMatch) {
      return (
        <a key={idx} href={linkMatch[2]} target="_blank" rel="noreferrer noopener">
          {linkMatch[1]}
        </a>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function renderTextBlock(block: string, keyPrefix: string): React.ReactNode {
  const lines = block.split("\n");
  const isBulletList = lines.every((l) => /^\s*[-*]\s+/.test(l));
  if (isBulletList) {
    return (
      <ul key={keyPrefix} className="msg-list">
        {lines.map((l, i) => (
          <li key={i}>{renderInlineText(l.replace(/^\s*[-*]\s+/, ""))}</li>
        ))}
      </ul>
    );
  }
  const isOrderedList = lines.every((l) => /^\s*\d+\.\s+/.test(l));
  if (isOrderedList) {
    return (
      <ol key={keyPrefix} className="msg-list">
        {lines.map((l, i) => (
          <li key={i}>{renderInlineText(l.replace(/^\s*\d+\.\s+/, ""))}</li>
        ))}
      </ol>
    );
  }
  const headingMatch = /^(#{1,3})\s+(.*)$/.exec(block.trim());
  if (headingMatch && !block.includes("\n")) {
    const level = headingMatch[1].length;
    if (level === 1) return <h3 key={keyPrefix}>{renderInlineText(headingMatch[2])}</h3>;
    if (level === 2) return <h4 key={keyPrefix}>{renderInlineText(headingMatch[2])}</h4>;
    return <h5 key={keyPrefix}>{renderInlineText(headingMatch[2])}</h5>;
  }
  return (
    <p key={keyPrefix} style={{ whiteSpace: "pre-wrap" }}>
      {renderInlineText(block)}
    </p>
  );
}

interface CodeCardProps {
  lang: string;
  code: string;
  activeFilePath: string | null;
  onApplyCode?: (code: string) => void;
}

const CodeCard: React.FC<CodeCardProps> = ({ lang, code, activeFilePath, onApplyCode }) => {
  const [copied, setCopied] = useState(false);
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
    <div className="code-card">
      <div className="code-head">
        <span>{lang}</span>
        <div className="code-actions">
          <span>{lineCount} lines</span>
          <button type="button" className="code-btn" onClick={handleCopy} title="Copy code">
            <ForgeIcon name={copied ? "check" : "copy"} className="icon-xs" />
            {copied ? "Copied" : "Copy"}
          </button>
          {onApplyCode && activeFilePath && (
            <button
              type="button"
              className="code-btn apply"
              onClick={() => onApplyCode(code)}
              title={`Apply to ${activeFilePath}`}
            >
              Apply to {activeFilePath.split("/").pop()}
            </button>
          )}
        </div>
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
};

interface Props {
  text: string;
  activeFilePath: string | null;
  onApplyCode?: (code: string) => void;
}

export const MessageContent: React.FC<Props> = memo(({ text, activeFilePath, onApplyCode }) => {
  const segments = parseSegments(text);

  return (
    <div className="msg-rich">
      {segments.map((seg, idx) => {
        if (seg.type === "code") {
          return (
            <CodeCard
              key={idx}
              lang={seg.lang || "text"}
              code={seg.content}
              activeFilePath={activeFilePath}
              onApplyCode={onApplyCode}
            />
          );
        }

        const paragraphs = seg.content.split(/\n{2,}/).filter((p) => p.trim().length > 0);
        return (
          <React.Fragment key={idx}>
            {paragraphs.map((para, pIdx) => renderTextBlock(para, `${idx}-${pIdx}`))}
          </React.Fragment>
        );
      })}
    </div>
  );
});
MessageContent.displayName = "MessageContent";
