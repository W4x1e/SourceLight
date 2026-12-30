// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Nothing else runs these scripts, so a dependency update can break them
// unnoticed: vitest 5 took vite-node with it, and vite 8 its esbuild.
describe("developer scripts still run", () => {
  it("i18n:missing counts every language", () => {
    const run = spawnSync("npm run --silent i18n:missing", { shell: true, encoding: "utf8" });
    expect(run.stderr).toBe("");
    for (const code of ["de", "es", "fr", "ja"]) {
      expect(run.stdout).toMatch(new RegExp(`^${code}: .*\\d+ (missing|translated)$`, "m"));
    }
  }, 60_000);

  it("audit-webview compiles its check, then looks for the app", () => {
    const out = mkdtempSync(join(tmpdir(), "audit-"));
    try {
      // Port 1: nothing listens there, so connecting is as far as it gets.
      const run = spawnSync(process.execPath, ["scripts/audit-webview.mjs", out, "1"], { encoding: "utf8" });
      expect(run.stderr).toContain("connectOverCDP");
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 60_000);
});
