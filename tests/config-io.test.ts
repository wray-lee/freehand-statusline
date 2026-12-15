import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { applyImport, exportConfig, previewImportChanges, validateImportFile } from "../src/config-io.ts";
import { defaultSettings, normalizeSettings } from "../src/config.ts";

let tmp: string;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fhs-io-")); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

describe("config export/import", () => {
  test("export writes valid JSON with exportedBy marker", () => {
    const file = path.join(tmp, "out", "export.json");
    const s = defaultSettings();
    s.colorLevel = 3;
    const written = exportConfig(s, file, "0.1.0");
    expect(written).toBe(file);
    const raw = JSON.parse(fs.readFileSync(file, "utf-8"));
    expect(raw.exportedBy).toBe("freehand-statusline@0.1.0");
    expect(raw.version).toBe(3);
    expect(raw.colorLevel).toBe(3);
    expect(raw.lines.length).toBe(5);
  });

  test("validate accepts exported and ccstatusline files", () => {
    const file = path.join(tmp, "cc.json");
    fs.writeFileSync(file, JSON.stringify({ version: 3, lines: [[{ id: "1", type: "model", color: "red" }]], defaultSeparator: "|", colorLevel: 2 }));
    const v = validateImportFile(file);
    expect(v.status).toBe("valid");
    expect(v.data!.lines[0]![0]!.color).toBe("red");
    expect(v.presentKeys).toContain("lines");
  });

  test("validate accepts ccstatusline v4 exports (extra cache TTL fields, metadata.hide)", () => {
    const file = path.join(tmp, "cc-v4.json");
    fs.writeFileSync(file, JSON.stringify({
      version: 4,
      exportedBy: "2.2.34",
      lines: [[
        { id: "emo", type: "custom-text", customText: "🤖 ", merge: "no-padding", metadata: { hide: "merge-target-hidden" } },
        { id: "1", type: "model", color: "brightCyan", rawValue: true },
        { id: "2", type: "claude-session-id", rawValue: true, metadata: { hide: "no-data" } },
      ]],
      defaultSeparator: " │ ",
      terminalWidthCacheTtlSeconds: 5,
      customCommandCacheTtlSeconds: 0,
      powerline: { enabled: false, separators: ["\ue0b0"] },
    }));
    const v = validateImportFile(file);
    expect(v.status).toBe("valid");
    expect((v.data as any).terminalWidthCacheTtlSeconds).toBe(5);
    expect((v.data as any).customCommandCacheTtlSeconds).toBe(0);
    expect(v.data!.lines[0]![1]!.color).toBe("brightCyan");
  });

  test("merge-target-hidden prefixes disappear when their target renders nothing", () => {
    const { renderAllLines } = require("../src/renderer.ts");
    const { sampleStatusData } = require("../src/freehand.ts");
    const s = normalizeSettings({
      lines: [[
        { id: "emo", type: "custom-text", customText: "⏳ ", merge: "no-padding", metadata: { hide: "merge-target-hidden" } },
        { id: "usage", type: "session-usage" },
        { id: "m", type: "model", rawValue: true },
      ]],
      defaultSeparator: " | ",
    });
    const data = sampleStatusData();
    const res = renderAllLines(s, { data, terminalWidth: 160, isPreview: false, gitCacheTtlSeconds: 0, freehand: data.freehand });
    expect(res.plainLines[0]).toBe("gpt-6.1-sol");
  });

  test("validate rejects garbage and newer versions", () => {
    const bad = path.join(tmp, "bad.json");
    fs.writeFileSync(bad, "{ nope");
    expect(validateImportFile(bad).status).toBe("invalid");
    fs.writeFileSync(bad, JSON.stringify({ version: 99, lines: [] }));
    const v = validateImportFile(bad);
    expect(v.status).toBe("invalid");
    expect(v.reason).toContain("newer");
    expect(validateImportFile(path.join(tmp, "missing.json")).status).toBe("invalid");
  });

  test("replace swaps everything, merge only supplied keys", () => {
    const current = defaultSettings();
    current.display.tmux = true;
    const imported = normalizeSettings({ lines: [[{ id: "x", type: "model", rawValue: true }]], colorLevel: 3 });
    const replaced = applyImport(current, imported, "replace", ["lines", "colorLevel"]);
    expect(replaced.lines.length).toBe(1);
    expect(replaced.colorLevel).toBe(3);
    expect(replaced.display.title).toBe(true);

    const partial = normalizeSettings({ colorLevel: 1 });
    const merged = applyImport(current, partial, "merge", ["colorLevel"]);
    expect(merged.colorLevel).toBe(1);
    expect(merged.lines.length).toBe(current.lines.length);
    expect(merged.display.tmux).toBe(true); // display kept when not in the file
  });

  test("preview lists changed keys", () => {
    const current = defaultSettings();
    const v = validateImportFile((() => {
      const f = path.join(tmp, "p.json");
      fs.writeFileSync(f, JSON.stringify({ colorLevel: 1, defaultSeparator: "·" }));
      return f;
    })());
    const changes = previewImportChanges(current, v, "merge");
    expect(changes.map((c) => c.key).sort()).toEqual(["colorLevel", "defaultSeparator"]);
  });
});

describe("tty passing in hook wrapper", () => {
  test("wrapper resolves tty before backgrounding and exports it", async () => {
    const { wrapperCommand } = await import("../src/install.ts");
    const cmd = wrapperCommand("bun /x/hook.js hook", true);
    expect(cmd).toContain("FREEHAND_STATUSLINE_TTY");
    expect(cmd).toContain("/proc/$p/cmdline");
    expect(cmd).toContain('readlink "/proc/$p/fd/1"');
    expect(cmd).toContain("PPid");
    expect(cmd.indexOf("FREEHAND_STATUSLINE_TTY")).toBeLessThan(cmd.indexOf(") & }"));
  });
  test("auto method resolves to path from a checkout", async () => {
    const { resolveMethod } = await import("../src/install.ts");
    expect(resolveMethod("auto")).toBe("path");
  });
});
