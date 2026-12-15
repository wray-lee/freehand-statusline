import { describe, expect, test } from "bun:test";
import { normalizeSettings, defaultSettings } from "../src/config.ts";
import { renderAllLines } from "../src/renderer.ts";
import { sampleStatusData } from "../src/freehand.ts";
import type { RenderContext, Settings } from "../src/types.ts";
import { getVisibleWidth, getVisibleText, truncateStyledText } from "../src/utils/ansi.ts";
import { getColorAnsiCode, parseGradientSpec, colorLevelToString } from "../src/utils/colors.ts";

function ctx(overrides: Record<string, unknown> = {}): RenderContext {
  const data = sampleStatusData(overrides as any);
  return { data, terminalWidth: 120, isPreview: true, gitCacheTtlSeconds: 0, freehand: data.freehand };
}

/** Context with real (non-preview) widget rendering over the sample session. */
function liveCtx(overrides: Record<string, unknown> = {}): RenderContext {
  const data = sampleStatusData(overrides as any);
  return { data, terminalWidth: 120, isPreview: false, gitCacheTtlSeconds: 0, freehand: data.freehand };
}

function settingsWith(lines: Settings["lines"], extra: Partial<Settings> = {}): Settings {
  return { ...defaultSettings(), lines, ...extra };
}

describe("ANSI helpers", () => {
  test("visible width ignores escapes and counts wide chars", () => {
    expect(getVisibleWidth("\x1B[31mabc\x1B[0m")).toBe(3);
    expect(getVisibleWidth("中文")).toBe(4);
  });
  test("visible text strips SGR and OSC", () => {
    expect(getVisibleText("\x1B]8;;http://x\x1B\\hi\x1B]8;;\x1B\\!")).toBe("hi!");
  });
  test("truncate adds ellipsis within width", () => {
    const out = truncateStyledText("\x1B[32mabcdefghij\x1B[0m", 6);
    expect(getVisibleWidth(out)).toBe(6);
    expect(getVisibleText(out)).toBe("abc...");
  });
});

describe("colors and gradients", () => {
  test("named color at color levels", () => {
    expect(getColorAnsiCode("cyan", "ansi16", false)).toBe("\x1B[36m");
    expect(getColorAnsiCode("cyan", "ansi256", false)).toBe("\x1B[38;5;30m");
    expect(getColorAnsiCode("cyan", "truecolor", false)).toBe("\x1B[38;2;6;152;154m");
  });
  test("gradient presets parse", () => {
    const stops = parseGradientSpec("gradient:morning");
    expect(stops).toHaveLength(2);
    expect(stops![0]).toEqual({ r: 255, g: 95, b: 109 });
  });
  test("color level mapping", () => {
    expect(colorLevelToString(1)).toBe("ansi16");
    expect(colorLevelToString(2)).toBe("ansi256");
    expect(colorLevelToString(3)).toBe("truecolor");
  });
});

describe("renderer", () => {
  test("single line joins widgets with default separator", () => {
    const s = settingsWith([[{ id: "1", type: "model", color: "cyan" }, { id: "2", type: "thinking-effort" }]]);
    const res = renderAllLines(s, ctx());
    expect(res.plainLines).toEqual(["Model: gpt-6.1-sol │ Thinking: high"]);
  });
  test("separator widget uses its character", () => {
    const s = settingsWith(
      [
        [
          { id: "1", type: "model" },
          { id: "x", type: "separator", character: "→" },
          { id: "2", type: "thinking-effort" },
        ],
      ],
      { defaultSeparator: undefined },
    );
    const res = renderAllLines(s, ctx());
    expect(res.plainLines[0]).toBe("Model: gpt-6.1-sol→Thinking: high");
  });
  test("rawValue hides labels", () => {
    const s = settingsWith([[{ id: "1", type: "context-length", rawValue: true }]]);
    const res = renderAllLines(s, liveCtx());
    expect(res.plainLines[0]).toBe("32.2k");
  });
  test("flex separator spreads to terminal width", () => {
    const s = settingsWith([[{ id: "1", type: "model", rawValue: true }, { id: "f", type: "flex-separator" }, { id: "2", type: "thinking-effort", rawValue: true }]]);
    const res = renderAllLines(s, { ...liveCtx(), terminalWidth: 60 });
    expect(getVisibleWidth(res.lines[0]!)).toBe(20);
    const res2 = renderAllLines(s, { ...liveCtx(), terminalWidth: 100 });
    expect(getVisibleWidth(res2.lines[0]!)).toBe(60);
    expect(res2.plainLines[0]).toBe("gpt-6.1-sol".padEnd(56) + "high");
  });
  test("empty widgets collapse separators", () => {
    const s = settingsWith([[
      { id: "1", type: "session-cost" },
      { id: "2", type: "git-untracked", metadata: { hideNoGit: "true" } },
      { id: "3", type: "model" },
    ]]);
    const data = sampleStatusData({
      cwd: "/tmp/fhs-not-a-repo",
      workspace: { current_dir: "/tmp/fhs-not-a-repo", project_dir: "/tmp/fhs-not-a-repo" },
      freehand: { ...sampleStatusData().freehand!, costKnown: false },
    });
    const res = renderAllLines(s, { data, terminalWidth: 120, isPreview: false, gitCacheTtlSeconds: 0, freehand: data.freehand });
    expect(res.plainLines[0]).toBe("Model: gpt-6.1-sol");
  });
  test("minimalist mode forces raw values", () => {
    const s = settingsWith([[{ id: "1", type: "model" }, { id: "2", type: "thinking-effort" }]], { minimalistMode: true });
    const res = renderAllLines(s, ctx());
    expect(res.plainLines[0]).toBe("gpt-6.1-sol │ high");
  });
  test("padding applies on both sides", () => {
    const s = settingsWith([[{ id: "1", type: "model" }, { id: "2", type: "thinking-effort" }]], { defaultPadding: " ", defaultSeparator: undefined });
    const res = renderAllLines(s, ctx());
    expect(res.plainLines[0]).toBe("Model: gpt-6.1-sol  Thinking: high");
  });
  test("gradient color does not throw and keeps visible text", () => {
    const s = settingsWith([[{ id: "1", type: "model", color: "gradient:morning" }]]);
    const res = renderAllLines(s, ctx());
    expect(res.plainLines[0]).toBe("Model: gpt-6.1-sol");
  });
  test("powerline uses separator and theme backgrounds", () => {
    const s = settingsWith(
      [[{ id: "1", type: "model", backgroundColor: "bgBlue" }, { id: "2", type: "thinking-effort", backgroundColor: "bgGreen" }]],
      { powerline: { ...defaultSettings().powerline, enabled: true, theme: "nord-aurora" } },
    );
    const res = renderAllLines(s, ctx());
    expect(res.plainLines[0]).toContain("Model: gpt-6.1-sol");
    expect(res.lines[0]).toContain("");
  });
  test("truncates to terminal width", () => {
    const s = settingsWith([[{ id: "1", type: "model" }, { id: "2", type: "thinking-effort" }]]);
    const res = renderAllLines(s, { ...liveCtx(), terminalWidth: 12 });
    expect(getVisibleWidth(res.lines[0]!)).toBeLessThanOrEqual(12);
    expect(getVisibleText(res.lines[0]!)).toEndWith("...");
  });
});

describe("freehand data widgets", () => {
  test("context widgets use status data", () => {
    const s = settingsWith([
      [
        { id: "1", type: "context-length" },
        { id: "2", type: "context-window" },
        { id: "3", type: "context-percentage", rawValue: true },
      ],
    ]);
    const res = renderAllLines(s, liveCtx());
    expect(res.plainLines[0]).toBe("Ctx: 32.2k │ Win: 200.0k │ 9.3%");
  });
  test("freehand widgets render session extras", () => {
    const s = settingsWith([
      [{ id: "1", type: "freehand-status", rawValue: true }, { id: "2", type: "freehand-turns", rawValue: true }, { id: "3", type: "freehand-tools", rawValue: true }],
    ]);
    const res = renderAllLines(s, liveCtx());
    expect(res.plainLines[0]).toBe("idle │ 18 turns (42 calls) │ 76");
  });
  test("compaction counter falls back to meta-independent sample", () => {
    const s = settingsWith([[{ id: "1", type: "compaction-counter" }]]);
    const res = renderAllLines(s, ctx());
    expect(res.plainLines[0]).toBe("↻ 2");
  });
});

describe("config normalization", () => {
  test("ccstatusline v3 settings load as-is", () => {
    const raw = {
      version: 3,
      lines: [[{ id: "1", type: "model", color: "cyan" }, { id: "2", type: "separator" }, { id: "3", type: "context-length" }]],
      defaultSeparator: "|",
      colorLevel: 2,
    };
    const s = normalizeSettings(raw);
    expect(s.lines[0]!.length).toBe(3);
    expect(s.defaultSeparator).toBe("|");
    expect(s.defaultPadding).toBeUndefined();
    expect(s.display.title).toBe(true);
  });
  test("v1 config without ids migrates", () => {
    const s = normalizeSettings({ lines: [[{ type: "model" }]] });
    expect(s.lines[0]![0]!.id).toBeTruthy();
    expect(s.version).toBe(3);
  });
});

describe("ccstatusline config reuse", () => {
  test("sandbox-status shows in preview and is hidden live (no Freehand sandbox)", () => {
    const s = settingsWith([[{ id: "1", type: "sandbox-status" }]]);
    expect(renderAllLines(s, ctx()).plainLines[0]).toBe("SB: ●");
    expect(renderAllLines(s, liveCtx()).plainLines.length).toBe(0);
  });
  test("default emoji layout hides the sandbox prefix when there is no sandbox", () => {
    const s = defaultSettings();
    const live = renderAllLines(s, liveCtx());
    expect(live.plainLines[0]).not.toContain("Sandbox");
    expect(live.plainLines[0]).not.toContain("🔒");
    expect(live.plainLines[0]).toBe("🤖 gpt-6.1-sol │ 🧠 high │ 🆔 1215-140843-1a2b3c");
    const preview = renderAllLines(s, ctx());
    expect(preview.plainLines[0]).toContain("🔒 Sandbox: ●");
    // the ccstatusline-only usage line renders nothing without data, so it is dropped
    expect(live.plainLines.length).toBe(4);
  });
  test("merged emoji prefixes are dropped whenever their target renders empty", () => {
    const s = settingsWith([[
      { id: "p1", type: "custom-text", customText: "🪙 ", merge: "no-padding" },
      { id: "t", type: "tokens-total", rawValue: true },
      { id: "p2", type: "custom-text", customText: "💾 ", merge: "no-padding" },
      { id: "m", type: "model", rawValue: true },
    ]]);
    const data = sampleStatusData({
      context_window: { context_window_size: 0, total_input_tokens: 0, total_output_tokens: 0 } as any,
      freehand: { ...sampleStatusData().freehand!, cacheReadTokens: 0, cacheWriteTokens: 0, sessionInputTokens: 0, cachedSessionTokens: 0 } as any,
    });
    const res = renderAllLines(s, { data, terminalWidth: 120, isPreview: false, gitCacheTtlSeconds: 0, freehand: data.freehand });
    expect(res.plainLines[0]).toBe("💾 gpt-6.1-sol");
  });
  test("imported emoji prefix without a hide flag is dropped when its target never renders", () => {
    const s = settingsWith([[
      { id: "p", type: "custom-text", customText: "🔒 Sandbox: ", merge: "no-padding" },
      { id: "sb", type: "sandbox-status", rawValue: true },
      { id: "p2", type: "custom-text", customText: "🤖 ", merge: "no-padding" },
      { id: "m", type: "model", rawValue: true },
    ]]);
    const res = renderAllLines(s, liveCtx());
    expect(res.plainLines[0]).toBe("🤖 gpt-6.1-sol");
  });
  test("unknown ccstatusline-only widgets are hidden, not errors", () => {
    const s = settingsWith([[
      { id: "1", type: "model", rawValue: true },
      { id: "2", type: "session-usage" },
      { id: "3", type: "git-ci-status" },
      { id: "4", type: "voice-status" },
    ]]);
    expect(renderAllLines(s, liveCtx()).plainLines[0]).toBe("gpt-6.1-sol");
  });
});
