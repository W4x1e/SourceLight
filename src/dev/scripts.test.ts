// @vitest-environment node
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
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

// The whole of release.sh and verify-installer.sh, in a throwaway repository
// where npm, npx and gh are stand-ins; only the signing is real. Linux, where
// CI runs these tests: the scripts want bash and sha256sum.
describe.skipIf(process.platform !== "linux")("release.sh", () => {
  it("drafts a signed release from a CRLF checkout with a test installer beside the real one", () => {
    const root = mkdtempSync(join(tmpdir(), "release-"));
    try {
      const repo = join(root, "repo");
      const put = (path: string, text: string, mode = 0o644) => {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), text);
        chmodSync(join(root, path), mode);
      };
      const crlf = (lines: string[]) => lines.map((l) => `${l}\r\n`).join("");
      const sha = (text: string) => createHash("sha256").update(text).digest("hex");
      for (const s of ["release.sh", "verify-installer.sh"]) {
        put(`repo/scripts/${s}`, readFileSync(`scripts/${s}`, "utf8"), 0o755);
      }
      copyFileSync(".gitignore", join(repo, ".gitignore"));
      put("repo/package.json", crlf(["{", '  "version": "9.8.7"', "}"]));
      put("repo/package-lock.json", "{}\n");
      put("repo/CHANGELOG.md", crlf(["## [9.8.7] - 2026-01-01", "", "- Something changed."]));
      put("repo/src-tauri/Cargo.toml", crlf(["[package]", 'version = "9.8.7"']));
      put("repo/src-tauri/tauri.conf.json", crlf(["{", '  "productName": "SourceLight",', '  "version": "9.8.7"', "}"]));
      put(
        "repo/src-tauri/vendor/onnxruntime/VERSION",
        crlf([`onnxruntime_dll_sha256=${sha("ort")}`, `directml_dll_sha256=${sha("dml")}`]),
      );

      // What a build leaves behind: the NSIS script verify-installer.sh reads,
      // and the installer, beside one of the test variant's.
      const base = ["COPYRIGHT.LibRaw.txt", "LICENSE.LibRaw.txt", "LICENSE.txt", "NOTICE.txt", "THIRD-PARTY-LICENSES.txt", "libraw.dll"];
      const ai = [
        "DirectML.dll", "LICENSE.DirectML.txt", "LICENSE.OnnxRuntime.txt", "ThirdPartyNotices.DirectML.txt",
        "ThirdPartyNotices.OnnxRuntime.txt", "onnxruntime.dll", "models\\faces\\mesh.onnx",
        "models\\faces\\blendshapes.onnx", "models\\faces\\yunet.onnx",
      ];
      const nsi = (names: string[]) => names.map((n) => `File /a "/oname=${n}" "${root}/dll/${n}"\n`).join("");
      put("dll/onnxruntime.dll", "ort");
      put("dll/DirectML.dll", "dml");
      put("base.nsi", nsi(base));
      put("ai.nsi", nsi([...base, ...ai]));
      put(
        "bin/npm",
        `#!/usr/bin/env bash
case "$*" in "run tauri build") kind=base ;; "run tauri:build:ai") kind=ai ;; *) exit 0 ;; esac
cd src-tauri && mkdir -p target/release/nsis/x64 target/release/bundle/nsis
cp "${root}/$kind.nsi" target/release/nsis/x64/installer.nsi
echo "$kind" > "target/release/bundle/nsis/SourceLight_9.8.7_x64-setup.exe"
echo test > "target/release/bundle/nsis/SourceLight Test_9.8.7_x64-setup.exe"
`,
        0o755,
      );
      const tauri = resolve("node_modules/.bin/tauri");
      put("bin/npx", `#!/usr/bin/env bash\nshift\nexec "${tauri}" "$@"\n`, 0o755);
      put("bin/gh", `#!/usr/bin/env bash\n[ "$2" = view ] && exit 1\nprintf '%s\\n' "$@" > "${root}/drafted"\n`, 0o755);

      const git = (...args: string[]) =>
        execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], { cwd: repo });
      git("init", "-q", "-b", "main");
      git("add", ".");
      git("commit", "-q", "-m", "x");
      execFileSync("git", ["clone", "-q", "--bare", repo, join(root, "origin")]);
      git("remote", "add", "origin", join(root, "origin"));

      const key = join(root, "updater.key");
      execFileSync(tauri, ["signer", "generate", "--ci", "-p", "test", "-w", key], { stdio: "ignore" });
      const run = spawnSync("bash", ["scripts/release.sh", "9.8.7", "--skip-checks"], {
        cwd: repo,
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${join(root, "bin")}:${process.env.PATH}`,
          TAURI_SIGNING_PRIVATE_KEY: readFileSync(key, "utf8"),
          TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "test",
          SOURCELIGHT_RELEASE_URL: "https://example.com/v9.8.7",
        },
      });
      expect(run.status, run.stdout + run.stderr).toBe(0);

      const out = join(repo, "release/v9.8.7");
      expect(readdirSync(out).sort()).toEqual([
        "SHA256SUMS.txt",
        "SourceLight_9.8.7_x64-ai-setup.exe",
        "SourceLight_9.8.7_x64-ai-setup.exe.sig",
        "SourceLight_9.8.7_x64-setup.exe",
        "latest.json",
      ]);
      expect(readFileSync(join(out, "SourceLight_9.8.7_x64-setup.exe"), "utf8")).toBe("base\n");
      expect(readFileSync(join(out, "SourceLight_9.8.7_x64-ai-setup.exe"), "utf8")).toBe("ai\n");
      // The version inside the signature is what `requireSignedVersion` checks.
      const manifest = JSON.parse(readFileSync(join(out, "latest.json"), "utf8"));
      const signature = Buffer.from(manifest.platforms["windows-x86_64"].signature, "base64").toString("utf8");
      expect(signature).toMatch(/^trusted comment: .*\tversion:9\.8\.7$/m);
      expect(readFileSync(join(root, "drafted"), "utf8")).toContain("--draft");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});
