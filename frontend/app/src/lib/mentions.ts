export interface ActiveMention {
  query: string;
  startIndex: number;
  endIndex: number;
}

/**
 * Detects an active `@query` token immediately before the cursor,
 * only when `@` is at start-of-string or preceded by whitespace.
 */
export function parseActiveMention(text: string, cursorPos: number): ActiveMention | null {
  const before = text.slice(0, cursorPos);
  const match = /(?:^|\s)@([^\s]*)$/.exec(before);
  if (!match) return null;
  const query = match[1];
  const startIndex = before.length - query.length - 1;
  return {
    query,
    startIndex,
    endIndex: cursorPos,
  };
}
