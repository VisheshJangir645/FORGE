import { describe, expect, it } from "bun:test";
import { buildFileTree } from "../../frontend/app/src/lib/fileTree";
import { extractTargetPathFromCode, normalizeStreamingMarkdown } from "../../frontend/app/src/lib/markdown";
import { parseActiveMention } from "../../frontend/app/src/lib/mentions";

describe("markdown helpers", () => {
  it("closes an unclosed trailing code fence while streaming", () => {
    const raw = "Here is code:\n```ts\nconst x = 1;";
    expect(normalizeStreamingMarkdown(raw)).toBe("Here is code:\n```ts\nconst x = 1;\n```");
  });

  it("leaves balanced code fences untouched", () => {
    const raw = "```ts\nconst x = 1;\n```\nDone.";
    expect(normalizeStreamingMarkdown(raw)).toBe(raw);
  });

  it("extracts target file path from leading comment", () => {
    const known = ["src/routes/index.tsx", "src/lib/lineDiff.ts"];
    expect(extractTargetPathFromCode("// filepath: src/lib/lineDiff.ts\nexport {}", known)).toBe(
      "src/lib/lineDiff.ts",
    );
    expect(extractTargetPathFromCode("# path: lineDiff.ts\nx = 1", known)).toBe(
      "src/lib/lineDiff.ts",
    );
    expect(extractTargetPathFromCode("const a = 1;", known)).toBeNull();
  });
});

describe("parseActiveMention", () => {
  it("detects @mention at start or after whitespace", () => {
    expect(parseActiveMention("@rev", 4)).toEqual({ query: "rev", startIndex: 0, endIndex: 4 });
    expect(parseActiveMention("fix @src/app", 12)).toEqual({
      query: "src/app",
      startIndex: 4,
      endIndex: 12,
    });
  });

  it("ignores @ inside emails or decorators", () => {
    expect(parseActiveMention("user@example.com", 16)).toBeNull();
    expect(parseActiveMention("foo@bar", 7)).toBeNull();
  });
});

describe("buildFileTree", () => {
  it("groups files into sorted directory-first tree nodes", () => {
    const tree = buildFileTree([
      { path: "src/z.ts", name: "z.ts", content: "", size: 10 },
      { path: "README.md", name: "README.md", content: "", size: 10 },
      { path: "src/a.ts", name: "a.ts", content: "", size: 10 },
    ]);
    expect(tree.map((n) => n.name)).toEqual(["src", "README.md"]);
    expect(tree[0].isDir).toBe(true);
    expect(tree[0].children.map((c) => c.name)).toEqual(["a.ts", "z.ts"]);
  });
});
