import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parseEvent, resolveSessionId, runHook } from "../src/hook.ts";
import { titleText } from "../src/output.ts";
import { DEFAULT_DISPLAY } from "../src/config.ts";

let tmp: string;
const saved: Record<string, string | undefined> = {};
const ENV_KEYS = ["HOME", "FREEHAND_HOME", "FREEHAND_SESSION", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME"];

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fhs-test-"));
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  delete process.env.FREEHAND_SESSION;
  process.env.HOME = tmp;
  process.env.FREEHAND_HOME = path.join(tmp, ".freehand");
  process.env.XDG_CONFIG_HOME = path.join(tmp, ".config");
  process.env.XDG_CACHE_HOME = path.join(tmp, ".cache");
  process.env.XDG_DATA_HOME = path.join(tmp, ".local", "share");
  process.env.XDG_STATE_HOME = path.join(tmp, ".local", "state");
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

function makeSession(id: string, opts: { cwd?: string; title?: string; model?: string } = {}) {
  const dir = path.join(process.env.FREEHAND_HOME!, "sessions", id);
  fs.mkdirSync(path.join(dir, ".state"), { recursive: true });
  fs.mkdirSync(path.join(dir, "log"), { recursive: true });
  fs.writeFileSync(path.join(dir, "session.json"), JSON.stringify({ id, cwd: opts.cwd ?? "/tmp", project: opts.cwd ?? "/tmp", interactive: true, title: opts.title }));
  fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify({ model: opts.model ?? "test-model", reasoning_effort: "high", context_window: 200000, provider: "openai-chat" }));
  fs.writeFileSync(path.join(dir, ".state", "meta.json"), JSON.stringify({
    turn: 4, t0: Date.now() / 1000 - 120, status: "idle", model_calls: 7, input_tokens: 50000, cached_tokens: 40000,
    output_tokens: 2500, cost_usd: 0.42, cost_known: true, last_context_tokens: 18000, elapsed_s: 120, tool_calls: 9, bash_calls: 9, version: "0.1.5",
  }));
  fs.writeFileSync(path.join(dir, "log", "journal.jsonl"), JSON.stringify({
    ts: Date.now() / 1000, turn: 4, kind: "model_call", model: "test-model", status: "completed",
    input_tokens: 18000, cached_tokens: 15000, cache_write_tokens: 500, output_tokens: 400, latency_s: 2,
  }) + "\n");
  return dir;
}

describe("hook parsing and resolution", () => {
  test("parseEvent tolerates empty/garbage", () => {
    expect(parseEvent("")).toEqual({});
    expect(parseEvent("not json")).toEqual({});
    expect(parseEvent('{"event":"post_turn"}').event).toBe("post_turn");
  });
  test("resolveSessionId prefers explicit, then event, then env, then latest", () => {
    makeSession("sess-old");
    const newer = makeSession("sess-new");
    const t = new Date(Date.now() + 1000);
    fs.utimesSync(path.join(newer, ".state", "meta.json"), t, t);
    expect(resolveSessionId({ session: "sess-old" }, "explicit")).toBe("explicit");
    expect(resolveSessionId({ session: "sess-old" })).toBe("sess-old");
    expect(resolveSessionId({})).toBe("sess-new");
  });
});

describe("runHook end to end", () => {
  test("renders a real session into cache files", () => {
    const id = "20261215-140843-test01";
    makeSession(id, { cwd: tmp, title: "Demo session" });
    const res = runHook({ input: JSON.stringify({ event: "post_turn", session: id, cwd: tmp, status: "replied" }), ttyPath: null });
    expect(res.sessionId).toBe(id);
    expect(res.lines.length).toBeGreaterThan(0);
    expect(res.files.some((f) => f.endsWith("latest.txt"))).toBe(true);
    const cached = fs.readFileSync(path.join(tmp, ".cache", "freehand-statusline", "latest.txt"), "utf-8");
    expect(cached).toContain("🤖 test-model │ 🧠 high │ 🆔 1215-140843-test01");
    expect(cached).toContain("📊 [");
    expect(cached).toContain("🎯 ");
    expect(cached).not.toContain("Sandbox");
    const json = JSON.parse(fs.readFileSync(path.join(tmp, ".cache", "freehand-statusline", "latest.json"), "utf-8"));
    expect(json.session).toBe(id);
  });
  test("uses settings file when present", () => {
    const id = "20261215-140843-test02";
    makeSession(id, { cwd: tmp });
    const cfgDir = path.join(tmp, ".config", "freehand-statusline");
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.writeFileSync(path.join(cfgDir, "settings.json"), JSON.stringify({ lines: [[{ id: "1", type: "model", rawValue: true }]] }));
    const res = runHook({ input: JSON.stringify({ event: "post_turn", session: id }) });
    expect(res.lines).toEqual(["test-model"]);
  });
  test("falls back to ccstatusline settings when own file is missing", () => {
    const id = "20261215-140843-test03";
    makeSession(id, { cwd: tmp });
    const ccDir = path.join(tmp, ".config", "ccstatusline");
    fs.mkdirSync(ccDir, { recursive: true });
    fs.writeFileSync(path.join(ccDir, "settings.json"), JSON.stringify({
      version: 3,
      lines: [[{ id: "1", type: "model", rawValue: true }, { id: "2", type: "separator" }, { id: "3", type: "thinking-effort", rawValue: true }]],
      defaultSeparator: "|",
    }));
    const res = runHook({ input: JSON.stringify({ event: "post_turn", session: id }) });
    // Matches ccstatusline: an explicit separator widget is kept alongside defaultSeparator.
    expect(res.lines).toEqual(["test-model |  |  | high"]);
  });
  test("never throws on missing session", () => {
    const res = runHook({ input: JSON.stringify({ event: "post_turn", session: "does-not-exist" }), ttyPath: null });
    expect(res.sessionId).toBe("does-not-exist");
    expect(res.lines.length).toBeGreaterThan(0);
  });
});

describe("title text", () => {
  test("joins lines and truncates", () => {
    const title = titleText([], ["Line one", "Line two"], { ...DEFAULT_DISPLAY, titleMaxWidth: 12 }, "Title");
    expect(title.length).toBeLessThanOrEqual(12);
    expect(title).toEndWith("…");
    expect(titleText([], ["Line one", "Line two"], { ...DEFAULT_DISPLAY, titleMaxWidth: 0 })).toBe("Line one · Line two");
    expect(titleText([], ["Line one", "Line two"], { ...DEFAULT_DISPLAY, titleAllLines: false, titleMaxWidth: 0 })).toBe("Line one");
  });
});
