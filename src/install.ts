// Install / uninstall freehand-statusline as Freehand hooks in ~/.freehand/config.json.
// Never touches other settings or unrelated hooks.

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { APP_NAME, NATIVE_LINES_MAX, cacheDir, freehandHome, loadSettings, ownConfigPath, saveSettings, defaultSettings,
  configExists } from "./config.ts";
import { readHookState } from "./state.ts";
import { findFreehandTty } from "./output.ts";
import type { InstallMode } from "./native.ts";

export const MANAGED_EVENTS = ["on_session_start", "post_bash", "post_turn"] as const;
export type ManagedEvent = (typeof MANAGED_EVENTS)[number];
const MARKER = "freehand-statusline";
const NATIVE_MARKER = "freehand-statusline";
const PKG = "freehand-statusline@latest";

export type InstallMethod = "auto" | "pinned" | "path" | "copy";

export interface InstallRecord {
  method: InstallMethod;
  command: string;
  hookCommand: string;
  events: string[];
  detached: boolean;
  installedAt: string;
  version: string;
  /** native: Freehand's own status-line command; hooks: the fallback for older Freehand builds. */
  mode?: "native" | "hooks";
}

export function installRecordPath(): string {
  return path.join(path.dirname(ownConfigPath()), "install.json");
}

export function localInstallDir(): string {
  const dataHome = process.env.XDG_DATA_HOME || path.join(process.env.HOME || "/tmp", ".local", "share");
  return path.join(dataHome, "freehand-statusline");
}

function packageRoot(): string {
  const here = path.dirname(new URL(import.meta.url).pathname);
  // Sources live under src/, while the installed bundle lives at the package root.
  return fs.existsSync(path.join(here, "package.json")) ? here : path.resolve(here, "..");
}

function isEphemeralPath(p: string): boolean {
  const home = process.env.HOME || "";
  return (
    p.includes("/.bun/install/cache") ||
    p.includes("/node_modules/.cache/") ||
    p.includes("/.npm/_npx") ||
    p.startsWith("/tmp/") ||
    (home !== "" && p.startsWith(path.join(home, ".cache")) && p.includes("bunx"))
  );
}

/** Choose the install method when the user asked for "auto". */
export function resolveMethod(requested: InstallMethod): InstallMethod {
  if (requested !== "auto") return requested;
  const root = packageRoot();
  // Installed through bunx/npx: copy the runtime locally so the hook is self-contained.
  if (isEphemeralPath(root)) return "copy";
  // Running from a checkout or a built bundle: point the hook at it.
  return "path";
}

export function freehandConfigPath(): string {
  return path.join(freehandHome(), "config.json");
}

export function readInstallRecord(): InstallRecord | null {
  try {
    return JSON.parse(fs.readFileSync(installRecordPath(), "utf-8")) as InstallRecord;
  } catch {
    return null;
  }
}

function writeInstallRecord(rec: InstallRecord): void {
  const p = installRecordPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(rec, null, 2) + "\n", "utf-8");
  fs.renameSync(tmp, p);
}

export function packageVersion(): string {
  try {
    const pkgPath = path.join(packageRoot(), "package.json");
    return JSON.parse(fs.readFileSync(pkgPath, "utf-8")).version || "0.0.0";
  } catch {
    return "0.0.0";
  }
}

function cliEntryPath(): string {
  return path.resolve(path.dirname(new URL(import.meta.url).pathname), "cli.ts");
}

/** The command that invokes this package's hook, as written into Freehand's config. */
export function installCommand(method: InstallMethod): string {
  if (method === "copy") {
    const bun = process.env.BUN_PATH || "bun";
    const bundled = path.join(localInstallDir(), "hook.js");
    return `${bun} ${shellQuote(bundled)} hook`;
  }
  if (method === "path") {
    const entry = cliEntryPath();
    const bun = process.env.BUN_PATH || "bun";
    return `${bun} ${shellQuote(entry)} hook`;
  }
  if (method === "pinned") {
    return "freehand-statusline hook";
  }
  return `bunx -y ${PKG} hook`;
}

function shellQuote(s: string): string {
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(s)) return s;
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** Wrap the command so Freehand's hook runner returns at once and never waits on bunx/bun startup. */
export function wrapperCommand(command: string, detached: boolean): string {
  if (!detached) return command;
  // Resolve the Freehand process's tty while it is still an ancestor (a backgrounded hook is
  // reparented to init, so the renderer cannot walk the process tree later). The hook reads it
  // from FREEHAND_STATUSLINE_TTY. stdin is drained into a temp file before backgrounding, so
  // Freehand's hook runner never waits on the renderer.
  //
  // Freehand runs hooks with `subprocess.run(command, shell=True)`, so the command is already
  // a POSIX shell script: no extra `sh -c` layer (which would also match itself in /proc).
  const ttyLookup =
    'p=$$; i=0; t=; while [ "$i" -lt 8 ] && [ -n "$p" ] && [ "$p" -gt 1 ]; do ' +
    'if tr "\\0" "\\n" < "/proc/$p/cmdline" 2>/dev/null | grep -qE "(^|/)freehand$"; then ' +
    't=$(readlink "/proc/$p/fd/1" 2>/dev/null || readlink "/proc/$p/fd/0" 2>/dev/null); break; fi; ' +
    'p=$(sed -n "s/^PPid:[[:space:]]*//p" "/proc/$p/status" 2>/dev/null); i=$((i + 1)); done; ' +
    'case "$t" in /dev/pts/*|/dev/tty*) ;; *) t= ;; esac;';
  return `d=$(mktemp "\${TMPDIR:-/tmp}/fhs.XXXXXX") && cat > "$d" && { ${ttyLookup} (FREEHAND_STATUSLINE_TTY="$t" ${command} < "$d" >/dev/null 2>&1; rm -f "$d") & }`;
}

export interface NativeSupport {
  /** Whether Freehand was found and could be asked. */
  checked: boolean;
  /** Freehand has the user status-line command (`footer_command`, FreeHand #739). */
  supported: boolean;
  /** Freehand reads `max_lines`, so the command may print several rows (FreeHand #862). */
  maxLines: boolean;
  version: string | null;
  detail: string;
}

/**
 * Ask the installed Freehand whether it takes a status-line command. The probe imports the
 * package's own hooks module, so it answers from the code that will actually run.
 */
export function detectNativeSupport(): NativeSupport {
  const { python } = freehandRuntime();
  if (!python) {
    return { checked: false, supported: false, maxLines: false, version: null, detail: "freehand not found on PATH" };
  }
  const probe = [
    "import freehand",
    "version = getattr(freehand, '__version__', '')",
    "try:",
    "    import freehand.hooks as h",
    "except Exception:",
    "    print(version); print('no')",
    "else:",
    "    print(version); print('yes' if hasattr(h, 'StatusLineCommand') else 'no')",
    "    print('yes' if hasattr(h, 'MAX_STATUS_LINES') else 'no')",
  ].join("\n");
  try {
    const out = execFileSync(python, ["-c", probe], {
      encoding: "utf-8",
      timeout: 10000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim().split("\n");
    const version = (out[0] ?? "").trim() || null;
    const supported = (out[1] ?? "").trim() === "yes";
    const maxLines = (out[2] ?? "").trim() === "yes";
    return {
      checked: true,
      supported,
      maxLines,
      version,
      detail: supported
        ? `Freehand ${version ?? "(unknown version)"} shows a status-line command`
        : `Freehand ${version ?? "(unknown version)"} predates the status-line command (#739); using hooks`,
    };
  } catch (err) {
    return {
      checked: false,
      supported: false,
      maxLines: false,
      version: null,
      detail: `could not ask Freehand: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/** `display.nativeLines` from the person's own settings: how many rows the command should print (0 = join). */
function nativeLineCount(configPath?: string): number {
  try {
    const value = loadSettings(configPath).settings.display.nativeLines;
    return Number.isFinite(value) && value > 0 ? Math.min(Math.floor(value), NATIVE_LINES_MAX) : 0;
  } catch {
    return 0;
  }
}

/** The command Freehand runs for `footer_command`, by install method. */
export function nativeCommand(method: InstallMethod): string {
  if (method === "copy") {
    const bun = process.env.BUN_PATH || "bun";
    return `${bun} ${shellQuote(path.join(localInstallDir(), "hook.js"))} status-line`;
  }
  if (method === "path") {
    const bun = process.env.BUN_PATH || "bun";
    return `${bun} ${shellQuote(cliEntryPath())} status-line`;
  }
  if (method === "pinned") return "freehand-statusline status-line";
  return `bunx -y ${PKG} status-line`;
}

export function isManagedStatusLine(entry: unknown): boolean {
  if (typeof entry === "string") return entry.includes(NATIVE_MARKER) && entry.includes("status-line");
  if (entry && typeof entry === "object") {
    const cmd = (entry as any).command;
    return typeof cmd === "string" && cmd.includes(NATIVE_MARKER) && cmd.includes("status-line");
  }
  return false;
}

/** Read the status-line command Freehand will run, if it is ours. */
export function readStatusLine(data: Record<string, any>): { configured: boolean; command: string | null } {
  const entry = data.footer_command ?? (typeof data.status_line === "object" ? data.status_line : undefined);
  if (!isManagedStatusLine(entry)) return { configured: false, command: null };
  const command = typeof entry === "string" ? entry : String((entry as any).command ?? "");
  return { configured: true, command };
}

export function isManagedHook(entry: unknown): boolean {
  const cmd = typeof entry === "string" ? entry : entry && typeof entry === "object" ? String((entry as any).command ?? "") : "";
  return cmd.includes(MARKER) || cmd.includes(cliEntryPath());
}

function readFreehandConfigRaw(): { data: Record<string, any>; error?: string; exists: boolean } {
  const p = freehandConfigPath();
  try {
    const raw = fs.readFileSync(p, "utf-8");
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return { data: {}, error: `${p} must contain a JSON object`, exists: true };
    }
    return { data, exists: true };
  } catch (err: any) {
    if (err?.code === "ENOENT") return { data: {}, exists: false };
    return { data: {}, error: `${p} is not valid JSON (${err?.message ?? err}); left unchanged`, exists: true };
  }
}

function writeFreehandConfig(data: Record<string, any>): void {
  const p = freehandConfigPath();
  fs.mkdirSync(path.dirname(p), { recursive: true, mode: 0o700 });
  let mode = 0o600;
  try {
    mode = fs.statSync(p).mode & 0o777;
  } catch {
    // new file
  }
  const tmp = `${p}.${process.pid}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1) + "\n", { encoding: "utf-8", mode });
  fs.renameSync(tmp, p);
  try {
    fs.chmodSync(p, mode);
  } catch {
    // best effort
  }
}

/** Copy the runtime (and a bundled hook.js when bun is available) to the local data dir. */
function copyRuntimeToLocal(messages: string[]): boolean {
  const root = packageRoot();
  const dest = localInstallDir();
  try {
    fs.mkdirSync(dest, { recursive: true });
    // Copy sources and package metadata.
    const srcDest = path.join(dest, "src");
    fs.rmSync(srcDest, { recursive: true, force: true });
    fs.cpSync(path.join(root, "src"), srcDest, { recursive: true });
    for (const f of ["package.json", "tsconfig.json", "LICENSE"]) {
      const from = path.join(root, f);
      if (fs.existsSync(from)) fs.copyFileSync(from, path.join(dest, f));
    }
    // Try to prebundle for fast startup.
    try {
      execFileSync("bun", ["build", path.join(root, "src", "cli.ts"), "--target=bun", "--outfile", path.join(dest, "hook.js")], {
        stdio: "ignore",
        timeout: 30000,
      });
      messages.push(`Copied freehand-statusline to ${dest} and bundled hook.js.`);
    } catch {
      messages.push(`Copied freehand-statusline to ${dest} (bundle step skipped).`);
    }
    return true;
  } catch (err) {
    messages.push(`copy failed: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

export interface UiBridgeStatus {
  ok: boolean;
  patched: boolean;
  tuiPath: string | null;
  python: string | null;
  message: string;
}

export function uiBridgeScriptPath(): string {
  return path.join(packageRoot(), "src", "freehand_ui.py");
}

/** Locate Freehand's Python interpreter (from the `freehand` launcher shebang) and its tui.py. */
export function freehandRuntime(): { python: string | null; tuiPath: string | null } {
  let python: string | null = null;
  let tuiPath: string | null = null;
  try {
    const bin = execFileSync("sh", ["-c", "command -v freehand"], { encoding: "utf-8", timeout: 3000 }).trim();
    if (bin) {
      const real = fs.realpathSync(bin);
      try {
        const first = fs.readFileSync(real, "utf-8").split("\n")[0] ?? "";
        if (first.startsWith("#!")) {
          const shebang = first.slice(2).trim().split(/\s+/)[0] ?? "";
          if (shebang && fs.existsSync(shebang)) python = shebang;
        }
      } catch {
        // ignore
      }
      // The launcher sits in <venv>/bin; the package is beside it in lib/pythonX.Y/site-packages.
      const binDir = path.dirname(real);
      if (!python) {
        const cand = path.join(binDir, "python");
        if (fs.existsSync(cand)) python = cand;
      }
      if (python) {
        try {
          const out = execFileSync(python, ["-c", "import freehand.tui as t; print(t.__file__)"], {
            encoding: "utf-8",
            timeout: 5000,
            stdio: ["ignore", "pipe", "ignore"],
          }).trim();
          if (out && fs.existsSync(out)) tuiPath = out;
        } catch {
          // try the layout directly
          const siteRoot = path.join(binDir, "..", "lib");
          try {
            for (const d of fs.readdirSync(siteRoot)) {
              const cand = path.join(siteRoot, d, "site-packages", "freehand", "tui.py");
              if (fs.existsSync(cand)) {
                tuiPath = cand;
                break;
              }
            }
          } catch {
            // ignore
          }
        }
      }
    }
  } catch {
    // freehand not installed
  }
  return { python, tuiPath };
}

export function uiBridgeStatus(): UiBridgeStatus {
  const { python, tuiPath } = freehandRuntime();
  if (!tuiPath) {
    return { ok: false, patched: false, tuiPath: null, python, message: "Freehand tui.py not found" };
  }
  const script = uiBridgeScriptPath();
  try {
    const out = execFileSync(python ?? "python3", [script, "--target", tuiPath, "status"], {
      encoding: "utf-8",
      timeout: 10000,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    const patched = out === "patched";
    return {
      ok: true,
      patched,
      tuiPath,
      python,
      message: patched ? `Status line shown inside Freehand (${tuiPath})` : "UI status line not installed",
    };
  } catch (err) {
    return { ok: false, patched: false, tuiPath, python, message: `UI status check failed: ${err instanceof Error ? err.message : err}` };
  }
}

export function installUiBridge(): UiBridgeStatus {
  const { python, tuiPath } = freehandRuntime();
  if (!tuiPath) {
    return {
      ok: false,
      patched: false,
      tuiPath: null,
      python,
      message: "Freehand tui.py not found; install Freehand first, then run `freehand-statusline install-ui`.",
    };
  }
  const script = uiBridgeScriptPath();
  if (!fs.existsSync(script)) {
    return { ok: false, patched: false, tuiPath, python, message: `Missing UI bridge script at ${script}` };
  }
  try {
    execFileSync(python ?? "python3", [script, "--target", tuiPath, "patch"], {
      encoding: "utf-8",
      timeout: 15000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return {
      ok: true,
      patched: true,
      tuiPath,
      python,
      message: `Added the status line to Freehand's footer (${tuiPath}). Restart Freehand to see it.`,
    };
  } catch (err) {
    return {
      ok: false,
      patched: false,
      tuiPath,
      python,
      message: `Could not patch Freehand: ${err instanceof Error ? err.message : err}`,
    };
  }
}

export function uninstallUiBridge(): UiBridgeStatus {
  const { python, tuiPath } = freehandRuntime();
  if (!tuiPath) {
    return { ok: true, patched: false, tuiPath: null, python, message: "Freehand tui.py not found; nothing to remove." };
  }
  const script = uiBridgeScriptPath();
  try {
    execFileSync(python ?? "python3", [script, "--target", tuiPath, "unpatch"], {
      encoding: "utf-8",
      timeout: 15000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { ok: true, patched: false, tuiPath, python, message: `Removed the status line from Freehand's footer (${tuiPath}).` };
  } catch (err) {
    return { ok: false, patched: false, tuiPath, python, message: `Could not unpatch Freehand: ${err instanceof Error ? err.message : err}` };
  }
}

export interface InstallOptions {
  /** native: footer_command only; hooks: hooks only; auto: footer_command when Freehand has it. */
  mode?: InstallMode;
  method?: InstallMethod;
  events?: string[];
  detached?: boolean;
  dryRun?: boolean;
  config?: string;
  withTmux?: boolean;
  rewriteConfig?: boolean;
  ui?: boolean;
}

export interface InstallOutcome {
  ok: boolean;
  configPath: string;
  hookCommand: string;
  events: string[];
  /** Which channel was wired: Freehand's own status-line command, or the hook fallback. */
  mode: "native" | "hooks";
  support: NativeSupport;
  statusLineCommand?: string;
  refreshS?: number;
  changed: string[];
  messages: string[];
  method?: InstallMethod;
  settingsPath?: string;
  settingsSource?: string;
  runtimePath?: string;
  copied?: boolean;
  importedFrom?: string;
  configCreated?: boolean;
  ui?: UiBridgeStatus;
}

export function installFreehandHook(opts: InstallOptions = {}): InstallOutcome {
  const method: InstallMethod = resolveMethod(opts.method ?? "auto");
  const events = (opts.events && opts.events.length > 0 ? opts.events : [...MANAGED_EVENTS]).filter((e) =>
    ["on_session_start", "pre_bash", "post_bash", "post_turn"].includes(e),
  );
  const detached = opts.detached ?? true;
  const command = installCommand(method);
  const hookCommand = wrapperCommand(command, detached);
  const messages: string[] = [];
  const changed: string[] = [];
  let runtimePath: string | undefined;
  let copied = false;
  const cfgCreated = !fs.existsSync(freehandConfigPath());

  if (method === "copy" && !opts.dryRun) {
    const okCopy = copyRuntimeToLocal(messages);
    if (!okCopy) {
      return { ok: false, configPath: freehandConfigPath(), hookCommand, events, changed, messages: [...messages, "Could not copy the runtime to " + localInstallDir()] };
    }
    copied = true;
    runtimePath = path.join(localInstallDir(), "hook.js");
  } else if (method === "copy") {
    runtimePath = path.join(localInstallDir(), "hook.js");
  }
  if (method === "pinned" && !opts.dryRun) {
    try {
      execFileSync("bun", ["add", "-g", "freehand-statusline@latest"], { stdio: "ignore", timeout: 120000 });
      messages.push("Installed freehand-statusline globally with bun.");
    } catch {
      messages.push("Global install with bun failed; the pinned command may not resolve until `bun add -g freehand-statusline` succeeds.");
    }
  }

  const raw = readFreehandConfigRaw();
  if (raw.error) {
    return { ok: false, configPath: freehandConfigPath(), hookCommand, events, changed, messages: [...messages, raw.error],
      mode: "hooks", support: { checked: false, supported: false, maxLines: false, version: null, detail: raw.error } };
  }
  const data = raw.data;
  const support = opts.mode === "hooks"
    ? { checked: true, supported: false, maxLines: false, version: null, detail: "hooks requested with --mode hooks" }
    : detectNativeSupport();
  const useNative = opts.mode === "native" ? true : opts.mode === "hooks" ? false : support.supported;
  if (opts.mode === "native" && !support.supported) {
    messages.push(`${support.detail}. The status-line command is written anyway; it shows nothing until Freehand `
      + "is updated to a build with #739.");
  }
  const statusLineCommand = useNative ? nativeCommand(method) : undefined;
  const refreshS = Number(opts.refreshS ?? 5) || 5;
  const nativeLines = nativeLineCount(opts.config);
  if (useNative && nativeLines > 1 && support.supported && !support.maxLines) {
    messages.push(`${support.detail}, but this build shows the first status-line row only; the other `
      + `${nativeLines - 1} lines are joined into it until Freehand has #862.`);
  }

  if (useNative) {
    // Freehand runs this command itself: the first stdout line is the row above the footer (#739).
    // footer_command rather than status_line: a boolean status_line keeps its other meaning.
    data.footer_command = { command: statusLineCommand, timeout_s: 5, refresh_s: refreshS };
    // Only when the person asked for more than one row: an older Freehand ignores the key and the
    // command joins its lines into one row anyway.
    if (nativeLines > 1) Object.assign(data.footer_command, { max_lines: nativeLines });
    changed.push("footer_command");
    // The hooks would render a second, stale row; a previous install's hooks go.
    if (data.hooks && typeof data.hooks === "object" && !Array.isArray(data.hooks)) {
      const hooks = { ...(data.hooks as Record<string, unknown>) };
      for (const ev of Object.keys(hooks)) {
        const existing = hooks[ev];
        const list = Array.isArray(existing) ? existing : existing === undefined ? [] : [existing];
        const kept = list.filter((e) => !isManagedHook(e));
        if (kept.length === 0) delete hooks[ev];
        else hooks[ev] = kept;
      }
      if (Object.keys(hooks).length === 0) delete data.hooks;
      else data.hooks = hooks;
      changed.push("hooks (managed entries removed)");
    }
  } else {
    const hooks = data.hooks && typeof data.hooks === "object" && !Array.isArray(data.hooks)
      ? { ...(data.hooks as Record<string, unknown>) } : {};
    for (const ev of events) {
      const existing = hooks[ev];
      const list = Array.isArray(existing) ? existing.slice() : existing === undefined ? [] : [existing];
      const kept = list.filter((e) => !isManagedHook(e));
      const entry = detached ? { command: hookCommand, timeout_s: 15 } : hookCommand;
      kept.push(entry);
      hooks[ev] = kept;
      if (kept.length !== list.length || list.length === 0) changed.push(ev);
    }
    data.hooks = hooks;
  }
  if (!raw.exists) changed.push("config.json (created)");

  if (!opts.dryRun) {
    writeFreehandConfig(data);
    writeInstallRecord({
      method,
      command: statusLineCommand ?? command,
      hookCommand,
      events: useNative ? [] : events,
      detached,
      installedAt: new Date().toISOString(),
      version: packageVersion(),
      mode: useNative ? "native" : "hooks",
    });
  }

  // Ensure our own settings file exists, importing ccstatusline's if present.
  let settingsPath = opts.config || ownConfigPath();
  let settingsSource = "default";
  let importedFrom: string | undefined;
  if (!opts.dryRun) {
    const loaded = loadSettings(opts.config);
    settingsPath = opts.config || ownConfigPath();
    settingsSource = loaded.source;
    if (opts.rewriteConfig || !configExists(opts.config)) {
      saveSettings(loaded.settings, opts.config);
      if (loaded.source === "ccstatusline") {
        importedFrom = loaded.path;
        messages.push(`Imported your ccstatusline settings from ${loaded.path}.`);
      } else {
        messages.push(`Wrote default settings to ${settingsPath}.`);
      }
    }
    if (opts.withTmux) {
      const loaded2 = loadSettings(opts.config);
      loaded2.settings.display.tmux = true;
      saveSettings(loaded2.settings, opts.config);
      messages.push("Enabled tmux option updates.");
    }
  }
  let ui: UiBridgeStatus | undefined;
  if (useNative) {
    // Freehand draws the row itself now; a patch from an older install would draw a second one.
    const st = uiBridgeStatus();
    if (st.patched && !opts.dryRun) {
      const removed = uninstallUiBridge();
      messages.push(removed.ok ? "Removed the older footer patch; Freehand shows the row itself now."
        : `Could not remove the older footer patch: ${removed.message}`);
      ui = { ...removed, patched: false };
    } else {
      ui = { ...st, patched: opts.dryRun ? st.patched : false };
    }
  } else if (opts.ui !== false && !opts.dryRun) {
    ui = installUiBridge();
    if (ui.ok) messages.push(ui.message);
    else messages.push(`UI status line not added: ${ui.message} (hooks still work via the terminal title)`);
  } else if (opts.ui !== false && opts.dryRun) {
    const st = uiBridgeStatus();
    ui = { ...st, patched: false };
  }

  return {
    ok: true,
    configPath: freehandConfigPath(),
    hookCommand,
    events,
    changed,
    messages,
    method,
    settingsPath,
    settingsSource,
    runtimePath,
    copied,
    importedFrom,
    configCreated: cfgCreated,
    ui,
    mode: useNative ? "native" : "hooks",
    support,
    statusLineCommand,
    refreshS: useNative ? refreshS : undefined,
  };
}

export function uninstallFreehandHook(): { ok: boolean; messages: string[] } {
  const messages: string[] = [];
  const raw = readFreehandConfigRaw();
  if (raw.error) return { ok: false, messages: [raw.error] };
  if (!raw.exists) return { ok: true, messages: ["No Freehand config.json found; nothing to remove."] };
  const data = raw.data;
  const before = JSON.stringify(data);          // raw.data is mutated below; compare to its state on disk
  let commandRemoved = false;
  for (const key of ["footer_command", "status_line"]) {
    if (isManagedStatusLine(data[key])) {
      delete data[key];
      commandRemoved = true;
    }
  }
  if (data.hooks && typeof data.hooks === "object" && !Array.isArray(data.hooks)) {
    const hooks = { ...(data.hooks as Record<string, unknown>) };
    let removed = 0;
    for (const ev of Object.keys(hooks)) {
      const existing = hooks[ev];
      const list = Array.isArray(existing) ? existing : existing === undefined ? [] : [existing];
      const kept = list.filter((e) => {
        if (isManagedHook(e)) {
          removed++;
          return false;
        }
        return true;
      });
      if (kept.length === 0) delete hooks[ev];
      else hooks[ev] = kept;
    }
    if (Object.keys(hooks).length === 0) delete data.hooks;
    else data.hooks = hooks;
    if (removed > 0) messages.push(`Removed ${removed} freehand-statusline hook(s).`);
  } else if (!commandRemoved) {
    messages.push("No freehand-statusline hook or status-line command was configured.");
  }
  if (commandRemoved) messages.push("Removed the freehand-statusline status-line command (footer_command).");
  if (JSON.stringify(data) === before) messages.push("Nothing else to remove.");
  else writeFreehandConfig(data);
  try {
    fs.unlinkSync(installRecordPath());
  } catch {
    // ignore
  }
  return { ok: true, messages };
}

export interface StatusReport {
  installed: boolean;
  hookCommand: string | null;
  /** The channel actually wired now. */
  mode: "native" | "hooks" | "none";
  statusLineCommand: string | null;
  events: string[];
  otherHooks: Record<string, number>;
  configExists: boolean;
  configSource: string;
  cacheDir: string;
  freehandConfig: string;
  record: InstallRecord | null;
  hookRuns: number;
  lastRun: string | null;
}

export function isHookInstalled(): boolean {
  const raw = readFreehandConfigRaw();
  if (!raw.exists || raw.error) return false;
  const hooks = raw.data.hooks as Record<string, unknown> | undefined;
  if (!hooks || typeof hooks !== "object") return false;
  for (const ev of Object.keys(hooks)) {
    const existing = hooks[ev];
    const list = Array.isArray(existing) ? existing : existing === undefined ? [] : [existing];
    for (const e of list) {
      if (isManagedHook(e) && (typeof e === "string" ? e.includes(" hook") : true)) return true;
    }
  }
  return false;
}

export function statusReport(): StatusReport {
  const raw = readFreehandConfigRaw();
  const hooks = (raw.data.hooks as Record<string, unknown> | undefined) ?? {};
  let hookCommand: string | null = null;
  let installed = false;
  const events: string[] = [];
  const otherHooks: Record<string, number> = {};
  for (const ev of Object.keys(hooks)) {
    const existing = hooks[ev];
    const list = Array.isArray(existing) ? existing : existing === undefined ? [] : [existing];
    let others = 0;
    for (const e of list) {
      if (isManagedHook(e)) {
        installed = true;
        events.push(ev);
        const cmd = typeof e === "string" ? e : (e as any).command;
        if (!hookCommand) hookCommand = String(cmd ?? "");
      } else others++;
    }
    if (others > 0) otherHooks[ev] = others;
  }
  const loaded = loadSettings();
  const state = readHookState();
  const last = state?.last;
  const statusLine = readStatusLine(raw.data);
  return {
    installed,
    hookCommand,
    mode: statusLine.configured ? "native" : installed ? "hooks" : "none",
    statusLineCommand: statusLine.command,
    events,
    otherHooks,
    configExists: raw.exists && !raw.error,
    configSource: loaded.source === "default" ? "defaults" : loaded.path,
    cacheDir: cacheDir(),
    freehandConfig: freehandConfigPath(),
    record: readInstallRecord(),
    hookRuns: state?.count ?? 0,
    lastRun: last ? new Date(last.updatedAt).toISOString() : null,
  };
}

export interface DoctorCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export function doctorChecks(): DoctorCheck[] {
  const checks: DoctorCheck[] = [];
  const fhHome = freehandHome();
  checks.push({ name: "freehand home", ok: fs.existsSync(fhHome), detail: fhHome });
  const raw = readFreehandConfigRaw();
  checks.push({
    name: "freehand config.json",
    ok: !raw.error,
    detail: raw.error || (raw.exists ? freehandConfigPath() : `${freehandConfigPath()} (missing until first run)`),
  });
  const st = statusReport();
  checks.push({
    name: "installed",
    ok: st.mode !== "none",
    detail: st.mode === "native" ? `status-line command — ${st.statusLineCommand}`
      : st.mode === "hooks" ? `hooks (${st.events.join(", ")}) — ${st.hookCommand}`
        : "run `freehand-statusline install`",
  });
  const support = detectNativeSupport();
  checks.push({
    name: "status-line support",
    ok: true,
    detail: support.detail,
  });
  const loaded = loadSettings();
  checks.push({
    name: "statusline settings",
    ok: !loaded.error,
    detail: loaded.error ? `${loaded.path}: ${loaded.error}` : `${loaded.path} (source: ${loaded.source})`,
  });
  checks.push({ name: "own config path", ok: true, detail: ownConfigPath() });
  let cacheOk = false;
  try {
    fs.mkdirSync(cacheDir(), { recursive: true });
    fs.accessSync(cacheDir(), fs.constants.W_OK);
    cacheOk = true;
  } catch {
    cacheOk = false;
  }
  checks.push({ name: "cache writable", ok: cacheOk, detail: cacheDir() });
  const tty = findFreehandTty();
  checks.push({
    name: "terminal for title",
    ok: tty !== null || process.stdout.isTTY,
    detail: tty || (process.stdout.isTTY ? "stdout is a tty" : "no Freehand tty found (run inside freehand)"),
  });
  try {
    execFileSync("bunx", ["--version"], { stdio: "ignore", timeout: 5000 });
    checks.push({ name: "bunx", ok: true, detail: "available" });
  } catch {
    checks.push({ name: "bunx", ok: true, detail: "not found (pinned install may still work)" });
  }
  checks.push({
    name: "hook runs",
    ok: st.hookRuns > 0,
    detail: st.hookRuns > 0 ? `${st.hookRuns} run(s), last ${st.lastRun}` : "no hook runs recorded yet",
  });
  return checks;
}
