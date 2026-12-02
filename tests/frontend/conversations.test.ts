import { describe, expect, test } from 'bun:test';
import { deriveTitle, makeId } from '../../frontend/app/src/hooks/useForgeConversations';

describe('conversation helpers', () => {
  test('deriveTitle strips code blocks, markdown chars, preserves underscores, and truncates long titles', () => {
    expect(deriveTitle('```ts\nconst x = 1;\n```')).toBe('New chat');
    expect(deriveTitle('## **Fix** `auth.ts` bug')).toBe('Fix auth.ts bug');
    expect(deriveTitle('Check git_status and read_workspace_file')).toBe(
      'Check git_status and read_workspace_file'.slice(0, 36) + '...'
    );
    expect(deriveTitle('Run git_status')).toBe('Run git_status');
    const long = 'A'.repeat(60);
    expect(deriveTitle(long)).toBe(`${'A'.repeat(36)}...`);
  });

  test('makeId produces unique non-empty IDs', () => {
    const ids = new Set(Array.from({ length: 50 }, () => makeId()));
    expect(ids.size).toBe(50);
  });
});
