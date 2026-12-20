import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { eventFromNative, parseNativePayload, renderNativeStatusLine } from "../src/native.ts";
import {
  installFreehandHook,
  isManagedStatusLine,
  statusReport,
  uninstallFreehandHook,
} from "../src/install.ts";
import { loadSettings } from "../src/config.ts";

let tmp: string;
const saved: Record<string, string | undefined> = {};
const ENV_KEYS = ["HOME", "FREEHAND_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME"];

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fhs-native-"));
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  process.env.HOME = tmp;
  process.env.FREEHAND_HOME = path.join(tmp, ".freehand");
  process.env.XDG_CONFIG_HOME = path.join(tmp, ".config");
  process.env.XDG_CACHE_HOME = path.join(tmp, ".cache");
  process.env.XDG_DATA_HOME = path.join(tmp, ".local", "share");
  process.env.XDG_STATE_HOME = path.join(tmp, ".local", "state");
  fs.mkdirSync(process.env.FREEHAND_HOME, { recursive: true });
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

function makeSession(id: string, opts: { cwd?: string; model?: string; effort?: string } = {}) {
  const dir = path.join(process.env.FREEHAND_HOME!, "sessions", id);
  fs.mkdirSync(path.join(dir, ".state"), { recursive: true });
  fs.mkdirSync(path.join(dir, "log"), { recursive: true });
  fs.writeFileSync(path.join(dir, "session.json"), JSON.stringify({ id, cwd: opts.cwd ?? tmp, project: opts.cwd ?? tmp, interactive: true }));
  fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify({
    model: opts.model ?? "stale-model", reasoning_effort: opts.effort ?? "low", context_window: 100000,
    provider: "openai-chat",
  }));
  // What a hook last saw: older than the payload, which must win.
  fs.writeFileSync(path.join(dir, ".state", "meta.json"), JSON.stringify({
    turn: 1, status: "idle", input_tokens: 1000, output_tokens: 100, cost_usd: 0.01, cost_known: true,
    last_context_tokens: 500, elapsed_s: 10,
  }));
  return dir;
}

function freehandConfig(): any {
  return JSON.parse(fs.readFileSync(path.join(process.env.FREEHAND_HOME!, "config.json"), "utf-8"));
}

/** A payload as `ui.py: status_payload` writes it. */
function payload(overrides: Record<string, unknown> = {}) {
  return {
    session: "20261220-101500-native1",
    cwd: tmp,
    model: "live-model",
    provider: "anthropic",
    effort: "high",
    last_context_tokens: 40000,
    context_window: 200000,
    input_tokens: 30000,
    output_tokens: 4200,
    cost_usd: 1.25,
    elapsed_s: 420,
    status: "idle",
    ...overrides,
  };
}

describe("native status-line payload", () => {
  test("parses Freehand's payload and ignores garbage", () => {
    expect(parseNativePayload("")).toEqual({});
    expect(parseNativePayload("nope")).toEqual({});
    expect(parseNativePayload("[]")).toEqual({});
    expect(parseNativePayload(JSON.stringify(payload())).model).toBe("live-model");
  });

  test("event carries the live values, not the stored ones", () => {
    const event = eventFromNative(payload({ effort: null, status: null }));
    expect(event.model).toBe("live-model");
    expect(event.effort).toBeUndefined();            // null is left out: the session file answers
    expect(event.status).toBeUndefined();
    expect(event.cost_usd).toBe(1.25);
  });

  test("the payload's values beat the last hook's meta.json", () => {
    const id = "20261220-101500-native1";
    makeSession(id);
    const line = renderNativeStatusLine(payload({ session: id }), loadSettings().settings, { width: 120 });
    expect(line).toContain("live-model");
    expect(line).not.toContain("stale-model");
  });

  test("joins the configured lines into the one row Freehand shows, and can keep only the first", () => {
    const id = "20261220-101500-native1";
    makeSession(id);
    const settings = loadSettings().settings;
    expect(settings.lines.filter((l) => l.length > 0).length).toBeGreaterThan(1);
    expect(settings.display.nativeJoin).toBe(" · ");
    const joined = renderNativeStatusLine(payload({ session: id }), settings, { width: 0 });
    expect(joined).toContain(settings.display.nativeJoin);
    expect(joined.split("\n").length).toBe(1);
    const firstOnly = renderNativeStatusLine(payload({ session: id }), {
      ...settings, display: { ...settings.display, nativeJoin: "" },
    }, { width: 0 });
    expect(firstOnly.length).toBeGreaterThan(0);
    expect(firstOnly).not.toContain(settings.display.nativeJoin);
    expect(joined.startsWith(firstOnly.split(" · ")[0]!)).toBe(true);
  });

  test("nativeLines prints that many configured lines on separate rows", () => {
    const id = "20261220-101500-native1";
    makeSession(id);
    const settings = loadSettings().settings;
    expect(settings.lines.filter((l) => l.length > 0).length).toBeGreaterThan(1);
    expect(settings.display.nativeLines).toBe(0);                    // joined unless asked otherwise
    // A line whose widgets have nothing to show renders empty, so count what actually reaches the row.
    const sentinel = "\u0001";
    const all = renderNativeStatusLine(payload({ session: id }), {
      ...settings, display: { ...settings.display, nativeJoin: sentinel },
    }, { width: 120 });
    const rows = all.split(sentinel).length;
    expect(rows).toBeGreaterThan(1);

    const two = renderNativeStatusLine(payload({ session: id }), {
      ...settings, display: { ...settings.display, nativeLines: 2 },
    }, { width: 120 });
    expect(two.split("\n").length).toBe(2);
    expect(two).not.toContain(settings.display.nativeJoin);

    // Asking for more rows than there are lines shows them all, never blank ones.
    const many = renderNativeStatusLine(payload({ session: id }), {
      ...settings, display: { ...settings.display, nativeLines: 9 },
    }, { width: 120 });
    expect(many.split("\n").length).toBe(rows);

    // The first row is the first configured line, so a build without #862 stays useful.
    const firstOnly = renderNativeStatusLine(payload({ session: id }), {
      ...settings, display: { ...settings.display, nativeJoin: "" },
    }, { width: 120 });
    expect(two.split("\n")[0]).toBe(firstOnly);
  });

  test("shows one line, never a newline, and nothing when it cannot render", () => {
    const id = "20261220-101500-native1";
    makeSession(id);
    const line = renderNativeStatusLine(payload({ session: id }), loadSettings().settings, { width: 200 });
    expect(line.length).toBeGreaterThan(0);
    expect(line).not.toContain("\n");
    // An unknown session and no cwd still renders from what the payload has.
    const bare = renderNativeStatusLine({ model: "x", cwd: tmp }, loadSettings().settings, { width: 80 });
    expect(bare).not.toContain("\n");
    expect(renderNativeStatusLine({}, loadSettings().settings, { width: 80 })).not.toContain("\n");
  });
});

describe("install as Freehand's status-line command", () => {
  const cfgPath = () => path.join(process.env.FREEHAND_HOME!, "config.json");

  test("writes footer_command and leaves the boolean status_line alone", () => {
    fs.writeFileSync(cfgPath(), JSON.stringify({
      status_line: true, model: "minmax", mcp_servers: { x: { command: "echo" } },
      hooks: { post_turn: ["~/.freehand/hooks/notify.sh"] },
    }));
    const res = installFreehandHook({ method: "path", mode: "native" });
    expect(res.ok).toBe(true);
    expect(res.mode).toBe("native");
    const cfg = freehandConfig();
    expect(cfg.status_line).toBe(true);                     // the other meaning survives
    expect(cfg.model).toBe("minmax");
    expect(cfg.mcp_servers.x.command).toBe("echo");
    expect(cfg.hooks.post_turn).toEqual(["~/.freehand/hooks/notify.sh"]);
    expect(isManagedStatusLine(cfg.footer_command)).toBe(true);
    expect(cfg.footer_command.command).toContain("status-line");
    expect(cfg.footer_command.refresh_s).toBe(5);
    expect(cfg.footer_command.timeout_s).toBe(5);
  });

  test("a second install replaces its own command and no one else's", () => {
    fs.writeFileSync(cfgPath(), JSON.stringify({ footer_command: { command: "echo mine", timeout_s: 2 } }));
    installFreehandHook({ method: "path", mode: "native", refreshS: 30 });
    expect(freehandConfig().footer_command.refresh_s).toBe(30);
    installFreehandHook({ method: "path", mode: "native", refreshS: 10 });
    const cfg = freehandConfig();
    expect(fcfg(cfg)).toBe(1);
    expect(cfg.footer_command.refresh_s).toBe(10);
    expect(cfg.footer_command.command).toContain("status-line");
  });

  test("moving to native removes hooks that would draw a second row", () => {
    fs.writeFileSync(cfgPath(), JSON.stringify({ hooks: { post_bash: ["echo keep"] } }));
    installFreehandHook({ method: "path", mode: "hooks", events: ["post_turn"] });
    expect(statusReport().mode).toBe("hooks");
    installFreehandHook({ method: "path", mode: "native" });
    const cfg = freehandConfig();
    expect(cfg.hooks.post_bash).toEqual(["echo keep"]);
    expect(cfg.hooks.post_turn).toBeUndefined();
    expect(statusReport().mode).toBe("native");
  });

  test("hooks stay available for a Freehand without the command", () => {
    installFreehandHook({ method: "path", mode: "hooks", events: ["post_turn"] });
    const cfg = freehandConfig();
    expect(cfg.footer_command).toBeUndefined();
    expect(statusReport().mode).toBe("hooks");
  });

  test("uninstall removes the command and keeps everything else", () => {
    fs.writeFileSync(cfgPath(), JSON.stringify({ status_line: true, model: "m" }));
    installFreehandHook({ method: "path", mode: "native" });
    expect(uninstallFreehandHook().ok).toBe(true);
    const cfg = freehandConfig();
    expect(cfg.footer_command).toBeUndefined();
    expect(cfg.status_line).toBe(true);
    expect(cfg.model).toBe("m");
    expect(statusReport().mode).toBe("none");
  });

  test("install writes max_lines only when rows were asked for", () => {
    fs.writeFileSync(cfgPath(), JSON.stringify({ model: "m" }));
    installFreehandHook({ method: "path", mode: "native" });
    const plain = freehandConfig();
    expect(plain.footer_command.max_lines).toBeUndefined();          // an older Freehand ignores it anyway

    fs.writeFileSync(cfgPath(), JSON.stringify({ model: "m" }));
    const own = path.join(process.env.XDG_CONFIG_HOME!, "freehand-statusline", "settings.json");
    const settings = loadSettings().settings;
    fs.mkdirSync(path.dirname(own), { recursive: true });
    fs.writeFileSync(own, JSON.stringify({ ...settings, display: { ...settings.display, nativeLines: 3 } }));
    installFreehandHook({ method: "path", mode: "native", config: own });
    const cfg = freehandConfig();
    expect(cfg.footer_command.max_lines).toBe(3);
    expect(cfg.footer_command.command).toContain("status-line");
    expect(cfg.model).toBe("m");
  });

  test("dry-run leaves the config untouched", () => {
    fs.writeFileSync(cfgPath(), JSON.stringify({ model: "m" }));
    const before = fs.readFileSync(cfgPath(), "utf-8");
    installFreehandHook({ method: "path", mode: "native", dryRun: true });
    expect(fs.readFileSync(cfgPath(), "utf-8")).toBe(before);
  });
});

/** How many status-line commands the config holds (ours must never be duplicated). */
function fcfg(cfg: any): number {
  const keys = ["footer_command", "status_line"].filter((k) => isManagedStatusLine(cfg[k]));
  return keys.length;
}
