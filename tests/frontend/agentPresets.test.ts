import { describe, expect, test } from 'bun:test';
import { AGENT_PRESETS, DEFAULT_MCP_SERVERS } from '../../frontend/app/src/lib/agentPresets';

describe('agentPresets & MCP defaults', () => {
  test('all agent presets have unique IDs and non-empty prompts', () => {
    const ids = new Set(AGENT_PRESETS.map((a) => a.id));
    expect(ids.size).toBe(AGENT_PRESETS.length);
    for (const preset of AGENT_PRESETS) {
      expect(preset.name.length).toBeGreaterThan(0);
      expect(preset.description.length).toBeGreaterThan(0);
      expect(preset.systemPrompt.length).toBeGreaterThan(10);
    }
  });

  test('default MCP servers are defined cleanly', () => {
    expect(DEFAULT_MCP_SERVERS.length).toBeGreaterThanOrEqual(2);
    expect(DEFAULT_MCP_SERVERS.some((s) => s.name === 'workspace-fs')).toBe(true);
  });
});
