import { describe, expect, test } from 'bun:test';
import {
  buildWorkspaceContext,
  resolveDisplayedWorkspace,
} from '../../frontend/app/src/hooks/useForgeWorkspace';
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

describe('resolveDisplayedWorkspace', () => {
  test('derives sidebar, inspector, and footer counts from bridge root and files in bridge mode', () => {
    const displayed = resolveDisplayedWorkspace({
      workspaceMode: 'bridge',
      bridgeRoot: 'D:\\projects\\demo-app\\',
      bridgeFilesMeta: [{ path: 'src/index.ts', size: 120 }],
      browserWorkspaceName: 'No folder loaded',
      browserFiles: [],
      browserStats: { filesCount: 0, tokensLabel: '0' },
    });

    expect(displayed.name).toBe('demo-app');
    expect(displayed.filesCount).toBe(1);
    expect(displayed.files).toEqual([
      { path: 'src/index.ts', name: 'index.ts', content: '', size: 120 },
    ]);
    expect(displayed.stats).toEqual({ filesCount: 1, tokensLabel: 'on-disk' });
  });

  test('uses browser workspace state in browser mode', () => {
    const displayed = resolveDisplayedWorkspace({
      workspaceMode: 'browser',
      bridgeRoot: '',
      bridgeFilesMeta: [],
      browserWorkspaceName: 'local-folder',
      browserFiles: sampleFiles,
      browserStats: { filesCount: 3, tokensLabel: '780' },
    });

    expect(displayed.name).toBe('local-folder');
    expect(displayed.filesCount).toBe(3);
    expect(displayed.files).toBe(sampleFiles);
    expect(displayed.stats).toEqual({ filesCount: 3, tokensLabel: '780' });
  });
});
