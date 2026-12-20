import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { installFreehandHook, uninstallFreehandHook, statusReport, isManagedHook, isManagedStatusLine, wrapperCommand, resolveMethod } from "../src/install.ts";
import { loadSettings } from "../src/config.ts";

let tmp: string;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fhs-install-"));
  for (const k of ["HOME", "FREEHAND_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME"]) {
    saved[k] = process.env[k];
  }
  process.env.HOME = tmp;
  process.env.FREEHAND_HOME = path.join(tmp, ".freehand");
  process.env.XDG_CONFIG_HOME = path.join(tmp, ".config");
  process.env.XDG_CACHE_HOME = path.join(tmp, ".cache");
  process.env.XDG_DATA_HOME = path.join(tmp, ".local", "share");
  process.env.XDG_STATE_HOME = path.join(tmp, ".local", "state");
  fs.mkdirSync(process.env.FREEHAND_HOME, { recursive: true });
});

afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

function freehandConfig(): any {
  return JSON.parse(fs.readFileSync(path.join(process.env.FREEHAND_HOME!, "config.json"), "utf-8"));
}

describe("installer", () => {
  test("installs managed hooks without touching other settings", () => {
    const cfgPath = path.join(process.env.FREEHAND_HOME!, "config.json");
    fs.writeFileSync(cfgPath, JSON.stringify({
      provider: "openai-chat",
      model: "minmax",
      mcp_servers: { x: { command: "echo" } },
      hooks: { post_turn: ["~/.freehand/hooks/notify.sh"] },
    }));
    const res = installFreehandHook({ method: "copy", mode: "hooks",
      config: path.join(process.env.XDG_CONFIG_HOME!, "freehand-statusline", "settings.json") });
    expect(res.ok).toBe(true);
    const cfg = freehandConfig();
    expect(cfg.provider).toBe("openai-chat");
    expect(cfg.model).toBe("minmax");
    expect(cfg.mcp_servers.x.command).toBe("echo");
    expect(cfg.hooks.post_turn).toContain("~/.freehand/hooks/notify.sh");
    for (const ev of ["on_session_start", "post_bash", "post_turn"]) {
      const list = cfg.hooks[ev];
      expect(list.some((e: any) => isManagedHook(e))).toBe(true);
    }
    expect(fs.existsSync(path.join(process.env.XDG_DATA_HOME!, "freehand-statusline", "hook.js"))).toBe(true);
  });

  test("is idempotent on reinstall", () => {
    const cfgPath = path.join(process.env.FREEHAND_HOME!, "config.json");
    installFreehandHook({ method: "path", mode: "hooks" });
    installFreehandHook({ method: "path", mode: "hooks" });
    const cfg = freehandConfig();
    for (const ev of ["on_session_start", "post_bash", "post_turn"]) {
      expect(cfg.hooks[ev].filter((e: any) => isManagedHook(e)).length).toBe(1);
    }
  });

  test("auto wires whichever channel this machine's Freehand supports", () => {
    const cfgPath = path.join(process.env.FREEHAND_HOME!, "config.json");
    fs.writeFileSync(cfgPath, JSON.stringify({ model: "m", status_line: true }));
    const res = installFreehandHook({ method: "path", mode: "auto" });
    expect(res.ok).toBe(true);
    const cfg = freehandConfig();
    expect(cfg.model).toBe("m");
    expect(cfg.status_line).toBe(true);
    if (res.support.supported) {
      expect(res.mode).toBe("native");
      expect(isManagedStatusLine(cfg.footer_command)).toBe(true);
      expect(cfg.hooks).toBeUndefined();
    } else {
      expect(res.mode).toBe("hooks");
      expect(cfg.footer_command).toBeUndefined();
      expect(Object.keys(cfg.hooks).sort()).toEqual(["on_session_start", "post_bash", "post_turn"]);
    }
  });

  test("dry-run leaves config unchanged", () => {
    const cfgPath = path.join(process.env.FREEHAND_HOME!, "config.json");
    fs.writeFileSync(cfgPath, JSON.stringify({ provider: "x" }));
    const before = fs.readFileSync(cfgPath, "utf-8");
    installFreehandHook({ method: "path", dryRun: true });
    expect(fs.readFileSync(cfgPath, "utf-8")).toBe(before);
  });

  test("refuses to overwrite invalid JSON", () => {
    const cfgPath = path.join(process.env.FREEHAND_HOME!, "config.json");
    fs.writeFileSync(cfgPath, "{ not json");
    const res = installFreehandHook({ method: "path" });
    expect(res.ok).toBe(false);
    expect(fs.readFileSync(cfgPath, "utf-8")).toBe("{ not json");
  });

  test("uninstall removes only managed hooks", () => {
    const cfgPath = path.join(process.env.FREEHAND_HOME!, "config.json");
    fs.writeFileSync(cfgPath, JSON.stringify({ hooks: { post_bash: ["echo keep"] }, model: "m" }));
    installFreehandHook({ method: "path", mode: "hooks" });
    const res = uninstallFreehandHook();
    expect(res.ok).toBe(true);
    const cfg = freehandConfig();
    expect(cfg.model).toBe("m");
    expect(cfg.hooks.post_bash).toEqual(["echo keep"]);
  });

  test("status report reflects installation", () => {
    expect(statusReport().installed).toBe(false);
    installFreehandHook({ method: "path", mode: "hooks" });
    const st = statusReport();
    expect(st.installed).toBe(true);
    expect(st.events.sort()).toEqual(["on_session_start", "post_bash", "post_turn"]);
    expect(st.hookCommand).toContain(" hook");
  });

  test("imports an existing ccstatusline config into own config", () => {
    const ccDir = path.join(process.env.XDG_CONFIG_HOME!, "ccstatusline");
    fs.mkdirSync(ccDir, { recursive: true });
    fs.writeFileSync(path.join(ccDir, "settings.json"), JSON.stringify({
      version: 3,
      lines: [[{ id: "1", type: "model", color: "cyan" }]],
      colorLevel: 3,
      powerline: { enabled: true, theme: "dracula" },
    }));
    installFreehandHook({ method: "path" });
    const own = path.join(process.env.XDG_CONFIG_HOME!, "freehand-statusline", "settings.json");
    expect(fs.existsSync(own)).toBe(true);
    const loaded = loadSettings(own);
    expect(loaded.source).toBe("own");
    expect(loaded.settings.colorLevel).toBe(3);
    expect(loaded.settings.powerline.enabled).toBe(true);
    expect(loaded.settings.powerline.theme).toBe("dracula");
    expect(loaded.settings.lines[0]![0]!.type).toBe("model");
  });

  test("events option limits hooks written", () => {
    installFreehandHook({ method: "path", mode: "hooks", events: ["post_turn"] });
    const cfg = freehandConfig();
    expect(Object.keys(cfg.hooks)).toEqual(["post_turn"]);
  });

  test("detached wrapper reads stdin before backgrounding and passes the tty", () => {
    const cmd = wrapperCommand("bun /x/cli.ts hook", true);
    expect(cmd).toContain("cat > \"$d\"");
    expect(cmd).toContain("FREEHAND_STATUSLINE_TTY");
    expect(cmd).toContain("bun /x/cli.ts hook < \"$d\"");
    expect(cmd).toContain(") & }");
    expect(wrapperCommand("echo hi", false)).toBe("echo hi");
  });

  test("auto resolves to path from a checkout (copy only for ephemeral bunx caches)", () => {
    expect(resolveMethod("auto")).toBe("path");
    expect(resolveMethod("copy")).toBe("copy");
  });
});
