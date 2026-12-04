import React, { useEffect, useMemo, useRef, useState } from "react";

interface Props {
  value: string;
  options: string[];
  healthStatus: "checking" | "online" | "offline";
  onChange: (model: string) => void;
}

export const ModelPicker: React.FC<Props> = ({ value, options, healthStatus, onChange }) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((m) => m.toLowerCase().includes(q));
  }, [options, query]);

  return (
    <div className="model-picker-wrap" ref={containerRef}>
      <button
        type="button"
        className="model-picker"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Select model"
        onClick={() => {
          setOpen((v) => !v);
          setQuery("");
        }}
      >
        <span className={`tiny-dot ${healthStatus}`} />
        <span className="model-picker-label">{value || "Select model"}</span>
        <span className="model-picker-caret">▾</span>
      </button>
      {open && (
        <div className="model-popover" role="listbox" aria-label="Available models">
          <input
            type="search"
            className="model-popover-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter models..."
            autoFocus
          />
          <div className="model-popover-list">
            {filtered.length === 0 ? (
              <div className="model-popover-empty">No matching models</div>
            ) : (
              filtered.map((m) => (
                <button
                  type="button"
                  key={m}
                  role="option"
                  aria-selected={m === value}
                  className={m === value ? "model-popover-item active" : "model-popover-item"}
                  onClick={() => {
                    onChange(m);
                    setOpen(false);
                  }}
                >
                  <span>{m}</span>
                  {m === value && <span className="model-popover-check">✓</span>}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
