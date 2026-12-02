import { describe, expect, test } from 'bun:test';
import { buildWorkspaceContext } from '../../frontend/app/src/hooks/useForgeWorkspace';
import type { WorkspaceFile } from '../../frontend/app/src/types/forge';

const sampleFiles: WorkspaceFile[] = [
  { path: 'src/a.ts', name: 'a.ts', content: 'const a = 1;\n'.repeat(20), size: 260 },
  { path: 'src/b.ts', name: 'b.ts', content: 'const b = 2;\n'.repeat(20), size: 260 },
  { path: 'src/c.ts', name: 'c.ts', content: 'const c = 3;\n'.repeat(20), size: 260 },
];

describe('buildWorkspaceContext', () => {
  test('prioritizes selectedPath, includes pinned files, and ignores unpinned files', () => {
    const ctx = buildWorkspaceContext(sampleFiles, new Set(['src/c.ts']), 'src/b.ts', 5000);
    const bIdx = ctx.indexOf('--- FILE: src/b.ts ---');
    const cIdx = ctx.indexOf('--- FILE: src/c.ts ---');
    expect(bIdx).toBe(0);
    expect(cIdx).toBeGreaterThan(bIdx);
    expect(ctx).not.toContain('--- FILE: src/a.ts ---');
  });

  test('truncates content when exceeding charBudget', () => {
    const ctx = buildWorkspaceContext(sampleFiles, new Set(['src/a.ts', 'src/c.ts']), 'src/b.ts', 220);
    expect(ctx).toContain('...[truncated]');
    expect(ctx).not.toContain('--- FILE: src/c.ts ---');
  });

  test('returns empty string when no files are selected or pinned', () => {
    expect(buildWorkspaceContext(sampleFiles, new Set(), null, 5000)).toBe('');
  });
});
