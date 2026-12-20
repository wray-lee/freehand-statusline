#!/usr/bin/env bun
// freehand-statusline CLI. `hook` is the hot path invoked by Freehand hooks; the rest
// manage configuration and delivery.

import * as fs from "node:fs";
import * as path from "node:path";
import {
  APP_NAME,
  cacheDir,
  ccstatuslineConfigPath,
  defaultSettings,
  loadSettings,
  ownConfigPath,
  saveSettings,
} from "./config.ts";
import { hookMain, parseEvent, runHook } from "./hook.ts";
import { parseNativePayload, readNativeStdin, renderNativeStatusLine, type InstallMode } from "./native.ts";
import {
  detectNativeSupport,
  doctorChecks,
  installFreehandHook,
  installUiBridge,
  packageVersion,
  readInstallRecord,
  statusReport,
  uiBridgeStatus,
  uninstallFreehandHook,
  uninstallUiBridge,
  type InstallMethod,
} from "./install.ts";
import { sampleStatusData, readFreehandSession, latestSession } from "./freehand.ts";
import { renderAllLines } from "./renderer.ts";
import { readCached, writeTerminalTitle } from "./output.ts";
import { getWidget, widgetTypes } from "./widgets/index.ts";
import { clearHookState } from "./state.ts";
import { runTui } from "./tui.ts";
import { applyImport, exportConfig, validateImportFile } from "./config-io.ts";
import type { RenderContext } from "./types.ts";

const VERSION = packageVersion();

function out(text = ""): void {
  process.stdout.write(text + "\n");
}

function err(text = ""): void {
  process.stderr.write(text + "\n");
}

function printVersion(): void {
  out(VERSION);
}

function usage(): void {
  out(`freehand-statusline ${VERSION} — a customizable status line for Freehand (ccstatusline-style)

Usage:
  freehand-statusline                      open the configuration TUI (same as tui)
  freehand-statusline status-line          run as Freehand's status-line command (payload JSON on stdin)
  freehand-statusline hook                 run as a Freehand hook (older Freehand; event JSON on stdin)
  freehand-statusline tui                  open the configuration TUI
  freehand-statusline install [options]    wire the status line into ~/.freehand/config.json
  freehand-statusline uninstall            remove it from ~/.freehand/config.json
  freehand-statusline status               show hook + config status and the latest cached line
  freehand-statusline doctor               check the installation and environment
  freehand-statusline preview [--line N]   render a preview with sample data (no session needed)
  freehand-statusline render [--json]      render the latest live session once
  freehand-statusline show                 print the cached status line from the last hook run
  freehand-statusline widgets              list available widget types
  freehand-statusline config get|path|reset|export [file]|import <file> [--merge]|import-ccstatusline|clear-cache

Options:
  --config <path>     use another settings.json
  --method <m>        install method: auto (bunx), pinned (global bun), path (absolute bun entry)
  --mode <m>          install mode: auto (native when Freehand has it), native, hooks
  --refresh <s>       seconds between idle refreshes of the status line (native mode; 0 = on events only)
  --events <a,b>      hook events to install (default: on_session_start,post_bash,post_turn)
  --no-detached       run the hook inline instead of backgrounding it
  --with-tmux         enable tmux user-option updates
  --rewrite-config    overwrite own settings.json even if it exists
  --dry-run           for install: show what would change
  --version, -v       print the version
  --help, -h          this help`);
}

function argValue(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  if (i >= 0 && i + 1 < args.length) return args[i + 1];
  const prefix = flag + "=";
  const eq = args.find((a) => a.startsWith(prefix));
  return eq ? eq.slice(prefix.length) : undefined;
}

function hasFlag(args: string[], flag: string): boolean {
  return args.includes(flag);
}

function cmdHook(args: string[]): number {
  return hookMain(argValue(args, "--config"));
}

/**
 * Freehand's own status-line command (FreeHand #739): read the payload, print one line.
 * Always exits 0 with a single line (or nothing), so a broken render never fails a turn.
 */
function cmdStatusLine(args: string[]): number {
  const payload = parseNativePayload(readNativeStdin());
  try {
    const loaded = loadSettings(argValue(args, "--config"));
    const width = Number(argValue(args, "--width")) || undefined;
    const line = renderNativeStatusLine(payload, loaded.settings, { width });
    if (line) out(line);
  } catch (error) {
    // Nothing on stdout: Freehand clears the row instead of showing an error inside it.
    if (process.env.FREEHAND_STATUSLINE_DEBUG) {
      err(`status-line: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return 0;
}

// ---- styled output ---------------------------------------------------------------------------------------------- //

function useColor(): boolean {
  if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== "") return false;
  if (process.env.FORCE_COLOR !== undefined && process.env.FORCE_COLOR !== "0") return true;
  return Boolean(process.stdout.isTTY);
}

function paint(text: string, ...codes: number[]): string {
  if (!useColor() || codes.length === 0) return text;
  return `\x1B[${codes.join(";")}m${text}\x1B[0m`;
}

const dim = (t: string) => paint(t, 2);
const bold = (t: string) => paint(t, 1);
const green = (t: string) => paint(t, 32);
const cyan = (t: string) => paint(t, 36);
const yellow = (t: string) => paint(t, 33);
const red = (t: string) => paint(t, 31);

function displayPath(p: string | undefined): string {
  if (!p) return "";
  const home = process.env.HOME || "";
  return home && p.startsWith(home + "/") ? "~" + p.slice(home.length) : p;
}

function statusRow(ok: boolean, label: string, value: string): string {
  const mark = ok ? green("✓") : yellow("•");
  return `  ${mark} ${bold(label.padEnd(17))} ${value}`;
}

function installPreview(explicitConfig?: string): string[] {
  try {
    const loaded = loadSettings(explicitConfig);
    const width = Math.min(Math.max((process.stdout.columns || 100) - 8, 60), 120);
    const data = sampleStatusData();
    const ctx: RenderContext = {
      data,
      terminalWidth: width,
      isPreview: true,
      gitCacheTtlSeconds: 0,
      freehand: data.freehand,
    };
    return renderAllLines(loaded.settings, ctx).plainLines;
  } catch {
    return [];
  }
}

function cmdInstall(args: string[]): number {
  const dryRun = hasFlag(args, "--dry-run");
  const verbose = hasFlag(args, "--verbose") || hasFlag(args, "-v");
  const method = (argValue(args, "--method") as InstallMethod) || "auto";
  const eventsRaw = argValue(args, "--events");
  const events = eventsRaw ? eventsRaw.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
  const explicitConfig = argValue(args, "--config");
  const mode = (argValue(args, "--mode") as InstallMode) || "auto";
  if (!["auto", "native", "hooks"].includes(mode)) {
    err(`Unknown --mode ${mode}; use auto, native or hooks.`);
    return 1;
  }
  const refreshRaw = argValue(args, "--refresh");
  const res = installFreehandHook({
    method,
    mode,
    refreshS: refreshRaw === undefined ? undefined : Number(refreshRaw) || 0,
    events,
    detached: !hasFlag(args, "--no-detached"),
    dryRun,
    config: explicitConfig,
    withTmux: hasFlag(args, "--with-tmux"),
    rewriteConfig: hasFlag(args, "--rewrite-config"),
    ui: !hasFlag(args, "--no-ui"),
  });
  if (!res.ok) {
    err(red("Install failed"));
    for (const m of res.messages) err(`  ${m}`);
    return 1;
  }

  const version = packageVersion();
  out("");
  const channel = res.mode === "native" ? "Freehand's status-line command" : "Freehand hooks";
  out(`  ${cyan("◆")} ${bold(`freehand-statusline ${version}`)} ${dim("·")} ${dryRun ? yellow("dry run") : green("installed")} ${dim(`via ${channel}`)}`);
  out("");

  // One row per thing that happened.
  if (res.mode === "native") {
    out(statusRow(res.support.supported, "Status line", `${cyan("footer_command")} ${dim(`(refresh ${res.refreshS ?? 0}s)`)}`));
    out(statusRow(res.support.supported, "Freehand", res.support.detail));
  } else {
    const evText = res.events.map((e) => cyan(e)).join(dim(", "));
    out(statusRow(true, "Hooks", evText));
    out(statusRow(false, "Freehand", res.support.detail));
  }
  const cfgNote = res.configCreated ? "new file" : "other settings untouched";
  out(statusRow(true, "Freehand config", `${displayPath(res.configPath)} ${dim(`(${cfgNote})`)}`));
  if (res.importedFrom) {
    out(statusRow(true, "Settings", `${displayPath(res.settingsPath)} ${dim(`(imported from ${displayPath(res.importedFrom)})`)}`));
  } else if (res.settingsPath) {
    out(statusRow(true, "Settings", `${displayPath(res.settingsPath)} ${dim(`(${res.settingsSource ?? "default"})`)}`));
  }
  if (res.method === "copy" && res.runtimePath) {
    out(statusRow(true, "Runtime", `${displayPath(res.runtimePath)} ${dim("(self-contained, no network)")}`));
  }
  if (res.ui) {
    if (res.ui.patched) {
      out(statusRow(true, "Freehand UI", `${displayPath(res.ui.tuiPath ?? "")} ${dim("(status line in footer)")}`));
    } else if (!res.ui.ok) {
      out(statusRow(false, "Freehand UI", res.ui.message));
    }
  }
  for (const m of res.messages) {
    if (/^Imported your|^Wrote default|^Enabled tmux|^Copied /.test(m) && !verbose) continue;
    out(statusRow(true, "Note", m));
  }
  if (verbose) {
    out(statusRow(true, "Hook command", res.hookCommand));
    for (const m of res.messages) out(`    ${dim("·")} ${m}`);
  }

  // Preview so the user immediately sees what they get.
  const plain = installPreview(explicitConfig);
  if (plain.length > 0) {
    out("");
    out(`  ${dim("Preview")}`);
    for (const line of plain) out(`    ${line}`);
  }

  if (dryRun) {
    out("");
    out(`  ${dim("Dry run: nothing was written. Run without --dry-run to install.")}`);
    out("");
    return 0;
  }

  out("");
  out(`  ${bold("Next")}`);
  out(`    Restart Freehand, then send a message.`);
  if (res.mode === "native") out(`    The first status line appears above the terminal footer.`);
  out(`    The status line${res.mode === "native" ? " also" : ""} appears in the Freehand terminal's title.`);
  out(`    ${dim("Configure:")} ${cyan(bunxCommand())} ${dim("(TUI)")}`);
  out(`    ${dim("Check:    ")} ${cyan("freehand-statusline status")} ${dim("· --with-tmux for tmux options")}`);
  out("");
  return 0;
}

function bunxCommand(): string {
  const method = readInstallRecord()?.method;
  if (method === "path") return "freehand-statusline";
  return "bunx -y github:wray-lee/freehand-statusline";
}

function cmdUninstall(): number {
  const res = uninstallFreehandHook();
  if (!res.ok) {
    err(red("Uninstall failed"));
    for (const m of res.messages) err(`  ${m}`);
    return 1;
  }
  out("");
  out(`  ${cyan("◆")} ${bold("freehand-statusline")} ${dim("·")} ${yellow("uninstalled")}`);
  out("");
  for (const m of res.messages) out(statusRow(true, "Done", m));
  const ui = uninstallUiBridge();
  if (ui.tuiPath) out(statusRow(true, "Freehand UI", ui.message));
  out("");
  out(`  ${dim("Your settings and cache are kept. Remove them with: freehand-statusline config clear-cache")}`);
  out("");
  return 0;
}

function cmdStatus(args: string[]): number {
  const r = statusReport();
  out(`freehand-statusline ${VERSION}`);
  out(`  channel        : ${r.mode === "native" ? "status-line command (footer_command)" : r.mode === "hooks"
    ? `hooks (${r.events.join(", ")})` : "not installed"}`);
  if (r.statusLineCommand) out(`  status command : ${r.statusLineCommand}`);
  if (r.hookCommand) out(`  hook command   : ${r.hookCommand}`);
  if (Object.keys(r.otherHooks).length > 0) {
    out(`  other hooks    : ${Object.entries(r.otherHooks).map(([k, v]) => `${k}=${v}`).join(", ")}`);
  }
  out(`  freehand config: ${r.freehandConfig}${r.configExists ? "" : " (not created yet)"}`);
  out(`  settings       : ${r.configSource}`);
  out(`  cache dir      : ${r.cacheDir}`);
  out(`  hook runs      : ${r.hookRuns}${r.lastRun ? ` (last ${r.lastRun})` : ""}`);
  const ui = uiBridgeStatus();
  out(`  freehand UI    : ${ui.patched ? `patched (${ui.tuiPath}) — no longer needed` : ui.ok ? "not patched" : ui.message}`);
  const support = detectNativeSupport();
  out(`  native support : ${support.supported ? "yes" : "no"} ${dim(`(${support.detail})`)}`);
  if (r.record) out(`  install record : ${r.record.method}, v${r.record.version}, ${r.record.installedAt}`);
  const cached = readCached();
  if (cached) {
    out("");
    out("Latest cached status line:");
    for (const line of cached.text.trimEnd().split("\n")) out(`  ${line}`);
  } else if (hasFlag(args, "--render")) {
    const res = runHook({ input: JSON.stringify({ event: "manual" }), noOutput: true });
    out("");
    for (const line of res.lines) out(`  ${line}`);
  }
  return 0;
}

function cmdDoctor(): number {
  const checks = doctorChecks();
  out(`freehand-statusline ${VERSION} doctor`);
  let failed = 0;
  for (const c of checks) {
    out(`  ${c.ok ? "✓" : "✗"} ${c.name.padEnd(20)} ${c.detail}`);
    if (!c.ok) failed++;
  }
  out("");
  out(failed === 0 ? "All checks passed." : `${failed} check(s) need attention.`);
  return 0;
}

function previewContextFor(opts: { session?: string; cwd?: string; width?: number }): { context: RenderContext; title?: string } {
  if (opts.session) {
    const s = readFreehandSession(opts.session, { event: "preview", cwd: opts.cwd });
    return {
      context: { data: s.data, terminalWidth: opts.width || 100, isPreview: false, gitCacheTtlSeconds: 5, freehand: s.extras },
      title: s.extras.title,
    };
  }
  const data = sampleStatusData(opts.cwd ? { cwd: opts.cwd, workspace: { current_dir: opts.cwd, project_dir: opts.cwd } } : {});
  return {
    context: { data, terminalWidth: opts.width || 100, isPreview: true, gitCacheTtlSeconds: 0, freehand: data.freehand },
  };
}

function cmdPreview(args: string[]): number {
  const loaded = loadSettings(argValue(args, "--config"));
  const width = Number(argValue(args, "--width")) || 100;
  const session = argValue(args, "--session");
  const { context } = previewContextFor({ session, width });
  context.gitCacheTtlSeconds = loaded.settings.gitCacheTtlSeconds;
  const res = renderAllLines(loaded.settings, context);
  out(`# ${APP_NAME} preview (${session ? `session ${session}` : "sample data"}, width ${width})`);
  for (const line of res.lines) out(line);
  out("");
  out("Plain:");
  for (const line of res.plainLines) out(`  ${line}`);
  return 0;
}

function cmdRender(args: string[]): number {
  const loaded = loadSettings(argValue(args, "--config"));
  const session = argValue(args, "--session") || latestSession(argValue(args, "--cwd"));
  if (!session) {
    err("No Freehand session found.");
    return 1;
  }
  const s = readFreehandSession(session);
  const context: RenderContext = {
    data: s.data,
    terminalWidth: process.stdout.columns || Number(argValue(args, "--width")) || 100,
    isPreview: false,
    gitCacheTtlSeconds: loaded.settings.gitCacheTtlSeconds,
    freehand: s.extras,
  };
  const res = renderAllLines(loaded.settings, context);
  if (hasFlag(args, "--json")) {
    out(JSON.stringify({ session, lines: res.plainLines, ansiLines: res.lines }, null, 2));
  } else {
    for (const line of res.lines) out(line);
  }
  return 0;
}

function cmdShow(args: string[]): number {
  const cached = readCached();
  if (!cached) {
    err("No cached status line yet. Send a message in Freehand, or run `freehand-statusline render`.");
    return 1;
  }
  const lines = hasFlag(args, "--ansi")
    ? (cached.json as any)?.ansiLines ?? cached.text.trimEnd().split("\n")
    : cached.text.trimEnd().split("\n");
  for (const line of lines) out(hasFlag(args, "--one") ? line : line);
  return 0;
}

function cmdWidgets(args: string[]): number {
  if (hasFlag(args, "--json")) {
    const list = widgetTypes().map((t) => {
      const w = getWidget(t)!;
      return { type: w.type, name: w.displayName, category: w.category, description: w.description, defaultColor: w.defaultColor };
    });
    out(JSON.stringify(list, null, 2));
    return 0;
  }
  const byCat = new Map<string, string[]>();
  for (const t of widgetTypes()) {
    const w = getWidget(t)!;
    if (!byCat.has(w.category)) byCat.set(w.category, []);
    byCat.get(w.category)!.push(`${t} (${w.displayName})`);
  }
  for (const [cat, items] of byCat) {
    out(`${cat}:`);
    for (const i of items) out(`  ${i}`);
  }
  return 0;
}

function cmdConfig(args: string[]): number {
  const sub = args[0] || "path";
  if (sub === "path") {
    out(ownConfigPath());
    return 0;
  }
  if (sub === "get") {
    const loaded = loadSettings();
    out(JSON.stringify(loaded.settings, null, 2));
    return 0;
  }
  if (sub === "reset") {
    saveSettings(defaultSettings());
    out(`Wrote default settings to ${ownConfigPath()}`);
    return 0;
  }
  if (sub === "export") {
    const target = args[1] || path.join(process.env.HOME || "", "freehand-statusline-config.json");
    const loaded = loadSettings();
    const file = exportConfig(loaded.settings, target, packageVersion());
    out(`Exported configuration to ${file}`);
    return 0;
  }
  if (sub === "import") {
    const source = args[1];
    if (!source) {
      err("Usage: freehand-statusline config import <file> [--replace|--merge]");
      return 1;
    }
    const v = validateImportFile(source);
    if (v.status !== "valid" || !v.data) {
      err(`Import failed: ${v.reason}`);
      return 1;
    }
    const mode = args.includes("--merge") ? "merge" : args.includes("--replace") ? "replace" : "replace";
    const current = loadSettings();
    const next = applyImport(current.settings, v.data, mode, v.presentKeys);
    saveSettings(next);
    out(`Imported ${v.filePath} (${mode}) into ${ownConfigPath()}`);
    return 0;
  }
  if (sub === "import-ccstatusline") {
    const p = ccstatuslineConfigPath();
    if (!fs.existsSync(p)) {
      err(`No ccstatusline settings at ${p}`);
      return 1;
    }
    const loaded = loadSettings(p);
    loaded.settings.source = undefined;
    saveSettings(loaded.settings);
    out(`Imported ${p} into ${ownConfigPath()}`);
    return 0;
  }
  if (sub === "clear-cache") {
    try {
      fs.rmSync(cacheDir(), { recursive: true, force: true });
      clearHookState();
      out(`Cleared ${cacheDir()}`);
    } catch (e) {
      err(`clear failed: ${e}`);
      return 1;
    }
    return 0;
  }
  err(`Unknown config command: ${sub}`);
  return 1;
}

export function main(argv: string[]): number {
  const args = argv.slice(2);
  if (args.length === 0) {
    if (!process.stdin.isTTY) return hookMain();
    return runTui();
  }
  const cmd = args[0]!;
  if (cmd === "--version" || cmd === "-v" || cmd === "version") {
    printVersion();
    return 0;
  }
  if (cmd === "--help" || cmd === "-h" || cmd === "help") {
    usage();
    return 0;
  }
  switch (cmd) {
    case "status-line":
    case "statusline":
      return cmdStatusLine(args);
    case "hook":
      return cmdHook(args);
    case "install":
      return cmdInstall(args);
    case "uninstall":
    case "remove":
      return cmdUninstall();
    case "install-ui": {
      const r = installUiBridge();
      out(r.message);
      return r.ok ? 0 : 1;
    }
    case "uninstall-ui": {
      const r = uninstallUiBridge();
      out(r.message);
      return r.ok ? 0 : 1;
    }
    case "ui-status": {
      const r = uiBridgeStatus();
      out(r.message);
      return r.ok ? 0 : 1;
    }
    case "status":
      return cmdStatus(args);
    case "doctor":
      return cmdDoctor();
    case "preview":
    case "test":
      return cmdPreview(args);
    case "render":
      return cmdRender(args);
    case "show":
      return cmdShow(args);
    case "widgets":
    case "list":
      return cmdWidgets(args);
    case "config":
      return cmdConfig(args.slice(1));
    case "tui":
    case "configure":
      return runTui(argValue(args, "--config"));
    default:
      err(`Unknown command: ${cmd}`);
      usage();
      return 1;
  }
}

if (import.meta.main) {
  process.exitCode = main(process.argv);
}
