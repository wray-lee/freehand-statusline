import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const SCRIPT = path.resolve(import.meta.dir, "..", "src", "freehand_ui.py");

function fakeTui(dir: string): string {
  const file = path.join(dir, "tui.py");
  fs.writeFileSync(file, [
    "from freehand import meter",
    "",
    "class InputArea:",
    "    def _layout(self):",
    "        return HSplit([",
    "            Window(char=\"─\", height=1),",
    "            ConditionalContainer(Window(FormattedTextControl(self._footer), height=1),",
    "                                 filter=Condition(lambda: True)),",
    "        ])",
    "",
  ].join("\n"));
  return file;
}

describe("Freehand UI bridge patch", () => {
  test("patch is idempotent, syntactically valid and removable", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fhs-ui-"));
    try {
      const tui = fakeTui(dir);
      execFileSync("python3", [SCRIPT, "--target", tui, "patch"], { encoding: "utf-8" });
      const once = fs.readFileSync(tui, "utf-8");
      expect(once).toContain("# >>> freehand-statusline-ui >>>");
      expect(once).toContain("_fhs_status_fragments");
      expect(once).toContain("freehand-statusline-ui-window");
      // idempotent
      execFileSync("python3", [SCRIPT, "--target", tui, "patch"], { encoding: "utf-8" });
      const twice = fs.readFileSync(tui, "utf-8");
      expect(twice).toBe(once);
      expect((twice.match(/>>> freehand-statusline-ui >>>/g) ?? []).length).toBe(1);
      // status
      const st = execFileSync("python3", [SCRIPT, "--target", tui, "status"], { encoding: "utf-8" }).trim();
      expect(st).toBe("patched");
      // unpatch restores the anchor layout
      execFileSync("python3", [SCRIPT, "--target", tui, "unpatch"], { encoding: "utf-8" });
      const after = fs.readFileSync(tui, "utf-8");
      expect(after).not.toContain("freehand-statusline-ui");
      expect(after).toContain("ConditionalContainer(Window(FormattedTextControl(self._footer), height=1),");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("refuses to patch a tui.py without the expected anchors", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fhs-ui-"));
    try {
      const tui = path.join(dir, "tui.py");
      fs.writeFileSync(tui, "print('not freehand')\n");
      let failed = false;
      try {
        execFileSync("python3", [SCRIPT, "--target", tui, "patch"], { encoding: "utf-8", stdio: "pipe" });
      } catch {
        failed = true;
      }
      expect(failed).toBe(true);
      expect(fs.readFileSync(tui, "utf-8")).toBe("print('not freehand')\n");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
