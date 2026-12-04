import { describe, expect, test } from 'bun:test';
import {
  compactToolHistory,
  detectLoopViolation,
  extractCommandPrefix,
  getToolRisk,
  hasKnownWorkspacePath,
  hasShellMetacharacters,
  normalizeWorkspacePath,
  shouldRequireApproval,
} from '../../frontend/app/src/hooks/useAutonomousRunner';
import { parseToolCalls } from '../../frontend/app/src/lib/mcpClient';

describe('useAutonomousRunner helpers', () => {
  test('getToolRisk classifies read, write, and exec tools', () => {
    expect(getToolRisk('read_workspace_file')).toBe('read');
    expect(getToolRisk('search_workspace_files')).toBe('read');
    expect(getToolRisk('write_workspace_file')).toBe('write');
    expect(getToolRisk('edit_workspace_file')).toBe('write');
    expect(getToolRisk('delete_workspace_file')).toBe('write');
    expect(getToolRisk('run_workspace_command')).toBe('exec');
    expect(getToolRisk('custom__external')).toBe('exec');
  });

  test('command prefix approval rejects shell chaining metacharacters', () => {
    expect(hasShellMetacharacters('bun test')).toBe(false);
    expect(hasShellMetacharacters('bun test && rm -rf .')).toBe(true);
    expect(hasShellMetacharacters('bun test; whoami')).toBe(true);
    expect(extractCommandPrefix('bun test tests/frontend')).toBe('bun test');
    expect(extractCommandPrefix('bun test && echo pwned')).toBe('');

    const approvedTools = new Set<string>(['write_workspace_file']);
    const approvedPrefixes = new Set<string>(['bun test']);

    expect(
      shouldRequireApproval('run_workspace_command', { command: 'bun test tests/unit' }, 'ask', approvedTools, approvedPrefixes),
    ).toBe(false);
    expect(
      shouldRequireApproval('run_workspace_command', { command: 'bun test && rm -rf .' }, 'ask', approvedTools, approvedPrefixes),
    ).toBe(true);
    expect(
      shouldRequireApproval('write_workspace_file', { path: 'a.ts' }, 'auto-edits', new Set(), new Set()),
    ).toBe(false);
    expect(
      shouldRequireApproval('run_workspace_command', { command: 'npm test' }, 'autonomous', new Set(), new Set()),
    ).toBe(false);
  });

  test('compactToolHistory compacts tool outputs older than 4 recent rounds non-destructively', () => {
    const messages = [
      { role: 'user' as const, content: 'build it' },
      ...Array.from({ length: 6 }, (_, i) => [
        {
          role: 'assistant' as const,
          content: '',
          toolCalls: [{ id: `tc_${i}`, name: 'write_workspace_file', arguments: { path: `f${i}.ts` } }],
        },
        {
          role: 'tool' as const,
          toolCallId: `tc_${i}`,
          toolName: 'write_workspace_file',
          content: JSON.stringify({ ok: true, path: `f${i}.ts`, bytes: 100 + i }),
        },
      ]).flat(),
    ];

    const compacted = compactToolHistory(messages, 4);
    expect(compacted.length).toBe(messages.length);
    // First 2 rounds (indices 2 and 4) are compacted
    expect(compacted[2].content).toContain('[compacted: write_workspace_file("f0.ts")');
    expect(compacted[2].toolCallId).toBe('tc_0');
    expect(compacted[2].toolName).toBe('write_workspace_file');
    // Original messages array is untouched
    expect(messages[2].content).not.toContain('[compacted:');
    // Last 4 rounds remain uncompacted
    expect(compacted[compacted.length - 1].content).not.toContain('[compacted:');
  });

  test('detectLoopViolation catches 3 identical calls in last 8 and 4 consecutive errors', () => {
    const repeated = [
      { key: 'a:1', isError: false },
      { key: 'b:2', isError: false },
      { key: 'a:1', isError: false },
      { key: 'c:3', isError: false },
      { key: 'a:1', isError: false },
    ];
    expect(detectLoopViolation(repeated)).toContain('repeated identical tool call');

    const errors = [
      { key: 'a:1', isError: true },
      { key: 'b:2', isError: true },
      { key: 'c:3', isError: true },
      { key: 'd:4', isError: true },
    ];
    expect(detectLoopViolation(errors)).toContain('4 consecutive tool errors');
  });

  test('parseToolCalls extracts multiple XML tool_call blocks and ignores malformed JSON', () => {
    const text =
      'Let me check:\n' +
      '<tool_call>{"name":"read_workspace_file","arguments":{"path":"a.ts"}}</tool_call>\n' +
      '<tool_call>{bad json</tool_call>\n' +
      '<tool_call>{"name":"git_status","arguments":{}}</tool_call>';
    const calls = parseToolCalls(text);
    expect(calls).toHaveLength(2);
    expect(calls[0].name).toBe('read_workspace_file');
    expect(calls[1].name).toBe('git_status');
  });

  test('shouldRequireApproval enforces prefix boundaries and tool-level permissions', () => {
    expect(extractCommandPrefix('ls')).toBe('ls');
    expect(extractCommandPrefix('   ')).toBe('');

    const approvedTools = new Set<string>(['edit_workspace_file']);
    const approvedPrefixes = new Set<string>(['bun test']);

    expect(
      shouldRequireApproval('read_workspace_file', { path: 'a.ts' }, 'ask', new Set(), new Set()),
    ).toBe(false);
    expect(
      shouldRequireApproval('edit_workspace_file', { path: 'a.ts' }, 'ask', approvedTools, approvedPrefixes),
    ).toBe(false);
    expect(
      shouldRequireApproval('write_workspace_file', { path: 'a.ts' }, 'ask', approvedTools, approvedPrefixes),
    ).toBe(true);
    // Prefix "bun test" must NOT match "bun test2"
    expect(
      shouldRequireApproval('run_workspace_command', { command: 'bun test2' }, 'ask', approvedTools, approvedPrefixes),
    ).toBe(true);
    // auto-edits auto-approves writes but still asks for commands
    expect(
      shouldRequireApproval('run_workspace_command', { command: 'npm test' }, 'auto-edits', new Set(), new Set()),
    ).toBe(true);
  });

  test('compactToolHistory summarizes run_workspace_command timeouts and generic tools', () => {
    const messages = [
      { role: 'user' as const, content: 'go' },
      ...Array.from({ length: 5 }, (_, i) => [
        {
          role: 'assistant' as const,
          content: '',
          toolCalls: [{ id: `c_${i}`, name: i === 0 ? 'run_workspace_command' : 'read_workspace_file', arguments: {} }],
        },
        {
          role: 'tool' as const,
          toolCallId: `c_${i}`,
          toolName: i === 0 ? 'run_workspace_command' : 'read_workspace_file',
          content: i === 0 ? JSON.stringify({ timedOut: true, exitCode: null }) : 'x'.repeat(300),
        },
      ]).flat(),
    ];

    const compacted = compactToolHistory(messages, 4);
    expect(compacted[2].content).toBe('[compacted: run_workspace_command -> timed out]');
    // Round 1+ remain uncompacted since keepRecentRounds=4 covers indices 3..10 (rounds 1..4)
    expect(compacted[4].content).toBe('x'.repeat(300));
  });

  test('detectLoopViolation catches ping-pong loops and ignores non-consecutive errors', () => {
    const pingPong = [
      { key: 'a:1', isError: false },
      { key: 'b:2', isError: false },
      { key: 'a:1', isError: false },
      { key: 'b:2', isError: false },
      { key: 'a:1', isError: false },
    ];
    expect(detectLoopViolation(pingPong)).toContain('repeated identical tool call');

    const nonConsecutiveErrors = [
      { key: 'a:1', isError: true },
      { key: 'b:2', isError: true },
      { key: 'c:3', isError: true },
      { key: 'd:4', isError: false },
      { key: 'e:5', isError: true },
    ];
    expect(detectLoopViolation(nonConsecutiveErrors)).toBeNull();
  });

  test('normalizeWorkspacePath and hasKnownWorkspacePath avoid pre-fetching brand-new files', () => {
    expect(normalizeWorkspacePath('./src\\app.ts')).toBe('src/app.ts');
    expect(hasKnownWorkspacePath('./hello.txt', ['src/app.ts'])).toBe(false);
    expect(hasKnownWorkspacePath('src\\app.ts', ['src/app.ts'])).toBe(true);
    expect(hasKnownWorkspacePath('anything.txt', undefined)).toBe(true);
  });
});
