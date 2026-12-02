import React from "react";

const ICON_PATHS: Record<string, string> = {
  chat: "M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 3v-3.3A2.5 2.5 0 0 1 5 12.5v-6Z",
  code: "M8 7 4 12l4 5M16 7l4 5-4 5M14 4l-4 16",
  folder: "M3.5 7.5h6l1.5 2h9.5v9h-17v-11Z",
  search: "m20 20-4.4-4.4m2-5.1a7.1 7.1 0 1 1-14.2 0 7.1 7.1 0 0 1 14.2 0Z",
  settings:
    "M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Zm0-5 1 2.1 2.2.5 1.9-1 1.7 1.7-1 1.9.5 2.2-2.1 1.5.4 2.1-1.7 1.5-2.1-.4-2.1 1-1.9-1.7-1.9 1-2.1-1.5.4-2.1-2.1-1.5.4-2.1-1.7-1.5-2.1.4-2.1-1-1.9 1.7-1.9-.5-2.2 2.1-1.5-.4-2.1 1.7-1.5 2.1.4 2.1-1Z",
  send: "M21 3 10 14m11-11-7 18-4-7-7-4 18-7Z",
  plus: "M12 5v14M5 12h14",
  close: "m6 6 12 12M18 6 6 18",
  menu: "M4 6h16M4 12h16M4 18h16",
  agent: "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm-7 16a7 7 0 0 1 14 0M17 9h3M19 7v4",
  server: "M4 5h16v5H4zM4 14h16v5H4zM7 7h.01M7 16h.01M11 7h6M11 16h6",
  stop: "M7 7h10v10H7z",
  copy: "M9 9h10v10H9zM5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1",
  check: "M5 12l5 5L19 7",
  refresh: "M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
};

export const ForgeIcon: React.FC<{ name: string; className?: string }> = ({
  name,
  className = "icon",
}) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
    <path d={ICON_PATHS[name] || ICON_PATHS.code} />
  </svg>
);
