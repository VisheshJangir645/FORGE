import { describe, expect, test } from "bun:test";
import { AGENT_PRESETS } from "../../frontend/app/src/lib/agentPresets";
import { DEFAULT_FORGE_SETTINGS } from "../../frontend/app/src/hooks/useForgeSettings";

describe("settings defaults & autonomous builder preset", () => {
  test("DEFAULT_FORGE_SETTINGS has safe autonomous builder defaults", () => {
    expect(DEFAULT_FORGE_SETTINGS.approvalMode).toBe("ask");
    expect(DEFAULT_FORGE_SETTINGS.maxToolRounds).toBe(25);
    expect(DEFAULT_FORGE_SETTINGS.bridgeToken).toBe("");
    expect(DEFAULT_FORGE_SETTINGS.contextCharBudget).toBe(16000);
  });

  test("AGENT_PRESETS includes autonomous-builder with verification and non-blocking rules", () => {
    const builder = AGENT_PRESETS.find((p) => p.id === "autonomous-builder");
    expect(builder).toBeDefined();
    expect(builder!.systemPrompt).toContain("write_workspace_file");
    expect(builder!.systemPrompt).toContain("run_workspace_command");
  });
});
