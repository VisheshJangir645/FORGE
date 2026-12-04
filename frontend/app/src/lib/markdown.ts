/**
 * Normalizes streaming markdown so an unclosed trailing triple-backtick fence
 * renders cleanly as a code block instead of flickering as raw text.
 */
export function normalizeStreamingMarkdown(raw: string): string {
  const fenceMatches = raw.match(/(^|\n)```/g);
  if (fenceMatches && fenceMatches.length % 2 === 1) {
    return `${raw}\n\`\`\``;
  }
  return raw;
}

/**
 * Extracts a likely target file path from a code block's leading comment
 * (e.g., `// filepath: src/foo.ts` or `# src/bar.py`) or info string.
 */
export function extractTargetPathFromCode(code: string, knownPaths: string[]): string | null {
  const firstLine = code.split(/\r?\n/, 1)[0]?.trim() ?? "";
  const commentMatch =
    /^(?:\/\/|#|\/\*|<!--)\s*(?:filepath|file|path)?\s*:?\s*([A-Za-z0-9_./-]+\.[A-Za-z0-9]+)\s*(?:\*\/|-->)?$/i.exec(
      firstLine,
    );
  if (commentMatch) {
    const candidate = commentMatch[1].replace(/^\.\//, "");
    const exact = knownPaths.find((p) => p === candidate);
    if (exact) return exact;
    const suffix = knownPaths.find((p) => p.endsWith(`/${candidate}`));
    return suffix ?? candidate;
  }
  return null;
}
