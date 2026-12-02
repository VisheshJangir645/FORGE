export interface DiffLine {
  type: "context" | "add" | "remove";
  text: string;
  oldLine?: number;
  newLine?: number;
}

/**
 * Computes a line-by-line diff between `before` and `after` using LCS.
 * Falls back to a simple replace diff for very large files (> 2000 lines) to stay fast.
 */
export function computeLineDiff(before: string, after: string): DiffLine[] {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);

  if (a.length * b.length > 400_000) {
    return [
      ...a.map((text, idx) => ({ type: "remove" as const, text, oldLine: idx + 1 })),
      ...b.map((text, idx) => ({ type: "add" as const, text, newLine: idx + 1 })),
    ];
  }

  const m = a.length;
  const n = b.length;
  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ type: "context", text: a[i], oldLine: i + 1, newLine: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: "remove", text: a[i], oldLine: i + 1 });
      i++;
    } else {
      out.push({ type: "add", text: b[j], newLine: j + 1 });
      j++;
    }
  }
  while (i < m) {
    out.push({ type: "remove", text: a[i], oldLine: i + 1 });
    i++;
  }
  while (j < n) {
    out.push({ type: "add", text: b[j], newLine: j + 1 });
    j++;
  }

  return out;
}
