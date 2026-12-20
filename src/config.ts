// Settings: freehand-statusline's own config, with automatic fallback to an existing
// ccstatusline settings.json so a current setup works unchanged.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { DisplayConfig, PowerlineConfig, Settings, WidgetItem } from "./types.ts";

export const CURRENT_VERSION = 3;
export const APP_NAME = "freehand-statusline";
/** Rows Freehand's status-line command can print at once (FreeHand #862 clamps footer_command.max_lines). */
export const NATIVE_LINES_MAX = 10;

export function homeDir(): string {
  return process.env.HOME || os.homedir();
}

export function freehandHome(): string {
  return process.env.FREEHAND_HOME || path.join(homeDir(), ".freehand");
}

export function xdgConfigHome(): string {
  return process.env.XDG_CONFIG_HOME || path.join(homeDir(), ".config");
}

export function xdgCacheHome(): string {
  return process.env.XDG_CACHE_HOME || path.join(homeDir(), ".cache");
}

export function xdgStateHome(): string {
  return process.env.XDG_STATE_HOME || path.join(homeDir(), ".local", "state");
}

export function ownConfigPath(): string {
  return process.env.FREEHAND_STATUSLINE_CONFIG || path.join(xdgConfigHome(), APP_NAME, "settings.json");
}

export function ccstatuslineConfigPath(): string {
  return path.join(xdgConfigHome(), "ccstatusline", "settings.json");
}

export function cacheDir(): string {
  return path.join(xdgCacheHome(), APP_NAME);
}

export function stateDir(): string {
  return path.join(xdgStateHome(), APP_NAME);
}

export const DEFAULT_DISPLAY: DisplayConfig = {
  title: true,
  titleAllLines: true,
  titleMaxWidth: 180,
  tmux: false,
  cache: true,
  ui: true,
  uiMaxLines: 0,
  nativeJoin: " · ",
  nativeLines: 0,
};

export const DEFAULT_POWERLINE: PowerlineConfig = {
  enabled: false,
  separators: [""],
  separatorInvertBackground: [false],
  startCaps: [],
  endCaps: [],
  autoAlign: false,
  continueThemeAcrossLines: false,
};

export function defaultLines(): WidgetItem[][] {
  // The emoji layout: one emoji prefix per value, raw values, colored widgets.
  // ccstatusline-only widgets (sandbox-status, session-usage, weekly-usage,
  // weekly-reset-timer) render nothing without data and their prefixes are hidden
  // with metadata.hide = "merge-target-hidden".
  return [
    [
      { id: "emo-1", type: "custom-text", customText: "🤖 ", merge: "no-padding" },
      { id: "1", type: "model", color: "brightCyan", bold: true, rawValue: true },
      { id: "emo-2", type: "custom-text", customText: "🧠 ", merge: "no-padding" },
      { id: "2", type: "thinking-effort", color: "yellow", rawValue: true },
      { id: "emo-3", type: "custom-text", color: "green", customText: "🔒 Sandbox: ", merge: "no-padding", metadata: { hide: "merge-target-hidden" } },
      { id: "3", type: "sandbox-status", color: "green", rawValue: true },
      { id: "emo-4", type: "custom-text", customText: "🆔 ", merge: "no-padding" },
      { id: "4", type: "freehand-session", color: "white", rawValue: true },
    ],
    [
      { id: "emo-5", type: "custom-text", customText: "📊 ", merge: "no-padding" },
      { id: "5", type: "context-bar", color: "brightCyan", rawValue: true },
      { id: "emo-6", type: "custom-text", customText: "🪙 ", merge: "no-padding" },
      { id: "6", type: "tokens-total", color: "white", rawValue: true },
      { id: "emo-7", type: "custom-text", customText: "📤 ", merge: "no-padding" },
      { id: "7", type: "tokens-output", color: "white", rawValue: true },
      { id: "emo-8", type: "custom-text", customText: "🎯 ", merge: "no-padding" },
      { id: "8", type: "cache-hit-rate", color: "green", rawValue: true },
    ],
    [
      { id: "emo-9", type: "custom-text", customText: "📁 ", merge: "no-padding" },
      { id: "9", type: "current-working-dir", color: "brightBlue", bold: true, rawValue: true },
      { id: "10", type: "git-branch", color: "green", rawValue: true },
      { id: "emo-10", type: "custom-text", customText: "📝 ", merge: "no-padding" },
      { id: "11", type: "git-changes", color: "yellow", rawValue: true },
    ],
    [
      { id: "emo-11", type: "custom-text", customText: "🕐 ", merge: "no-padding" },
      { id: "12", type: "session-clock", color: "white", rawValue: true },
      { id: "emo-12", type: "custom-text", customText: "💾 ", merge: "no-padding" },
      { id: "13", type: "free-memory", color: "white", rawValue: true },
    ],
    [
      { id: "emo-13", type: "custom-text", customText: "⏳ ", merge: "no-padding", metadata: { hide: "merge-target-hidden" } },
      { id: "14", type: "session-usage", color: "brightGreen", metadata: { display: "progress-short", cursor: "true", hide: "no-data" } },
      { id: "emo-14", type: "custom-text", customText: "📅 ", merge: "no-padding", metadata: { hide: "merge-target-hidden" } },
      { id: "15", type: "weekly-usage", color: "brightGreen", metadata: { display: "progress-short", cursor: "true", hide: "no-data" } },
      { id: "emo-15", type: "custom-text", customText: "🔄 ", merge: "no-padding", metadata: { hide: "merge-target-hidden" } },
      { id: "16", type: "weekly-reset-timer", color: "white", rawValue: true, metadata: { hide: "no-data" } },
    ],
  ];
}

export function defaultSettings(): Settings {
  return {
    version: CURRENT_VERSION,
    lines: defaultLines(),
    flexMode: "full-minus-40",
    compactThreshold: 60,
    colorLevel: 2,
    defaultSeparator: " │ ",
    defaultPadding: undefined,
    defaultPaddingSide: "both",
    inheritSeparatorColors: false,
    globalBold: false,
    minimalistMode: false,
    gitCacheTtlSeconds: 5,
    terminalWidthCacheTtlSeconds: 5,
    customCommandCacheTtlSeconds: 0,
    powerline: { ...DEFAULT_POWERLINE },
    display: { ...DEFAULT_DISPLAY },
  };
}

const VALID_FLEX = new Set(["full", "full-minus-40", "full-until-compact"]);

function guid(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function normalizeLines(raw: unknown): WidgetItem[][] | null {
  if (!Array.isArray(raw)) return null;
  const lines: WidgetItem[][] = [];
  for (const line of raw) {
    if (!Array.isArray(line)) continue;
    const items: WidgetItem[] = [];
    for (const item of line) {
      if (!isObj(item) || typeof item.type !== "string") continue;
      items.push({ ...(item as unknown as WidgetItem), id: String(item.id ?? guid()) });
    }
    lines.push(items);
  }
  return lines.length > 0 ? lines : null;
}

/** Merge a parsed object into a full Settings, applying defaults and migrating v1/v2. */
export function normalizeSettings(raw: unknown, source?: string): Settings {
  const base = defaultSettings();
  if (!isObj(raw)) return { ...base, source };

  const out: Settings = { ...base };
  const lines = normalizeLines(raw.lines);
  if (lines) out.lines = lines;
  if (typeof raw.flexMode === "string" && VALID_FLEX.has(raw.flexMode)) {
    out.flexMode = raw.flexMode as Settings["flexMode"];
  }
  if (typeof raw.compactThreshold === "number") out.compactThreshold = raw.compactThreshold;
  if (typeof raw.colorLevel === "number") out.colorLevel = raw.colorLevel;
  if (typeof raw.defaultSeparator === "string") out.defaultSeparator = raw.defaultSeparator;
  if (typeof raw.defaultPadding === "string") out.defaultPadding = raw.defaultPadding;
  if (raw.defaultPaddingSide === "both" || raw.defaultPaddingSide === "left" || raw.defaultPaddingSide === "right") {
    out.defaultPaddingSide = raw.defaultPaddingSide;
  }
  if (typeof raw.inheritSeparatorColors === "boolean") out.inheritSeparatorColors = raw.inheritSeparatorColors;
  if (typeof raw.overrideBackgroundColor === "string") out.overrideBackgroundColor = raw.overrideBackgroundColor;
  if (typeof raw.overrideForegroundColor === "string") out.overrideForegroundColor = raw.overrideForegroundColor;
  if (typeof raw.globalBold === "boolean") out.globalBold = raw.globalBold;
  if (typeof raw.minimalistMode === "boolean") out.minimalistMode = raw.minimalistMode;
  if (typeof raw.gitCacheTtlSeconds === "number") out.gitCacheTtlSeconds = raw.gitCacheTtlSeconds;
  // ccstatusline v4 fields: keep them so an export round-trips.
  if (typeof raw.terminalWidthCacheTtlSeconds === "number") out.terminalWidthCacheTtlSeconds = raw.terminalWidthCacheTtlSeconds;
  if (typeof raw.customCommandCacheTtlSeconds === "number") out.customCommandCacheTtlSeconds = raw.customCommandCacheTtlSeconds;
  if (isObj(raw.powerline)) {
    const p = raw.powerline;
    out.powerline = {
      enabled: Boolean(p.enabled),
      separators: Array.isArray(p.separators) && p.separators.length > 0
        ? p.separators.map(String)
        : [...DEFAULT_POWERLINE.separators],
      separatorInvertBackground: Array.isArray(p.separatorInvertBackground)
        ? p.separatorInvertBackground.map(Boolean)
        : [false],
      startCaps: Array.isArray(p.startCaps) ? p.startCaps.map(String) : [],
      endCaps: Array.isArray(p.endCaps) ? p.endCaps.map(String) : [],
      theme: typeof p.theme === "string" ? p.theme : undefined,
      autoAlign: Boolean(p.autoAlign),
      continueThemeAcrossLines: Boolean(p.continueThemeAcrossLines),
    };
  }
  if (isObj(raw.display)) {
    const d = raw.display;
    out.display = {
      title: d.title === undefined ? DEFAULT_DISPLAY.title : Boolean(d.title),
      titleAllLines: d.titleAllLines === undefined ? DEFAULT_DISPLAY.titleAllLines : Boolean(d.titleAllLines),
      titleMaxWidth: typeof d.titleMaxWidth === "number" && d.titleMaxWidth > 0
        ? d.titleMaxWidth
        : DEFAULT_DISPLAY.titleMaxWidth,
      tmux: d.tmux === undefined ? DEFAULT_DISPLAY.tmux : Boolean(d.tmux),
      cache: d.cache === undefined ? DEFAULT_DISPLAY.cache : Boolean(d.cache),
      ui: d.ui === undefined ? DEFAULT_DISPLAY.ui : Boolean(d.ui),
      uiMaxLines: typeof d.uiMaxLines === "number" && d.uiMaxLines >= 0 ? d.uiMaxLines : DEFAULT_DISPLAY.uiMaxLines,
      nativeJoin: typeof d.nativeJoin === "string" ? d.nativeJoin : DEFAULT_DISPLAY.nativeJoin,
      nativeLines: typeof d.nativeLines === "number" && Number.isFinite(d.nativeLines) && d.nativeLines > 0
        ? Math.min(Math.floor(d.nativeLines), NATIVE_LINES_MAX)
        : DEFAULT_DISPLAY.nativeLines,
    };
  }
  if (isObj(raw.installation)) out.installation = raw.installation;
  out.version = CURRENT_VERSION;
  if (source) out.source = source;
  return out;
}

export interface LoadedConfig {
  settings: Settings;
  path: string;
  source: "own" | "ccstatusline" | "default";
  error?: string;
}

export function loadSettings(explicitPath?: string): LoadedConfig {
  const candidates: Array<{ p: string; source: "own" | "ccstatusline" | "default" }> = explicitPath
    ? [{ p: explicitPath, source: "own" }]
    : [
        { p: ownConfigPath(), source: "own" },
        { p: ccstatuslineConfigPath(), source: "ccstatusline" },
      ];
  for (const c of candidates) {
    try {
      const text = fs.readFileSync(c.p, "utf-8");
      const parsed = JSON.parse(text);
      return { settings: normalizeSettings(parsed, c.p), path: c.p, source: c.source };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") continue;
      // Invalid own config: keep defaults in memory rather than crashing the hook.
      const msg = err instanceof Error ? err.message : String(err);
      return { settings: normalizeSettings({}, c.p), path: c.p, source: "default", error: msg };
    }
  }
  return { settings: normalizeSettings({}), path: ownConfigPath(), source: "default" };
}

export function saveSettings(settings: Settings, targetPath?: string): string {
  const pathTo = targetPath || ownConfigPath();
  fs.mkdirSync(path.dirname(pathTo), { recursive: true, mode: 0o700 });
  const clean: Record<string, unknown> = { ...settings, version: CURRENT_VERSION };
  delete clean.source;
  const tmp = `${pathTo}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(clean, null, 2) + "\n", { encoding: "utf-8", mode: 0o600 });
  fs.renameSync(tmp, pathTo);
  return pathTo;
}

export function resetSettings(targetPath?: string): string {
  const s = defaultSettings();
  return saveSettings(s, targetPath);
}

export function configExists(targetPath?: string): boolean {
  return fs.existsSync(targetPath || ownConfigPath());
}
