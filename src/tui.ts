// Interactive configuration TUI modelled on ccstatusline: live preview, Edit Lines,
// Edit Colors, Powerline Setup, Terminal Options, Global Overrides, Export/Import Config,
// hook install/uninstall and Save & Exit. No dependencies.

import * as fs from "node:fs";
import { defaultSettings, loadSettings, ownConfigPath, saveSettings } from "./config.ts";
import {
  applyImport,
  defaultExportPath,
  exportConfig,
  previewImportChanges,
  validateImportFile,
  type ImportValidation,
} from "./config-io.ts";
import { packageVersion, installFreehandHook, statusReport, uninstallFreehandHook } from "./install.ts";
import { sampleStatusData } from "./freehand.ts";
import { renderAllLines } from "./renderer.ts";
import { getWidget, widgetTypes } from "./widgets/index.ts";
import { COLOR_MAP, GRADIENT_PRESETS } from "./utils/colors.ts";
import { truncateStyledText } from "./utils/ansi.ts";
import type { RenderContext, Settings, WidgetItem } from "./types.ts";

type TextField = "customText" | "character" | "commandPath" | "metadata" | "customSymbol";

type Screen =
  | { name: "main" }
  | { name: "lines" }
  | { name: "line"; lineIndex: number }
  | { name: "widget"; lineIndex: number; widgetIndex: number }
  | { name: "add-widget"; lineIndex: number; filter: string }
  | { name: "colors" }
  | { name: "powerline" }
  | { name: "terminal" }
  | { name: "globals" }
  | { name: "export"; value: string }
  | { name: "import"; value: string }
  | { name: "import-preview"; validation: ImportValidation }
  | { name: "edit-text"; field: TextField; value: string; lineIndex?: number; widgetIndex?: number; key?: string }
  | { name: "confirm"; title: string; text: string; yes: () => void };

interface MenuItem {
  label: string;
  hint?: string;
  action?: () => void;
  disabled?: boolean;
  separator?: boolean;
  color?: string;
}

const FLEX_MODES = ["full-minus-40", "full", "full-until-compact"] as const;
const SEPARATORS = ["|", " ", ",", "-", "│", "┃", "•", "∙", "·", "◆", ""];
const PADDING_SIDES = ["both", "left", "right"] as const;
const COLOR_LEVELS = ["ansi16", "ansi256", "truecolor"] as const;
const POWERLINE_THEMES = ["custom", "nord", "nord-aurora", "monokai", "solarized", "minimal", "dracula", "catppuccin", "gruvbox", "onedark", "tokyonight"];
const POWERLINE_SEPS = ["", "", "❯", "▶", "›"];
const START_CAPS = ["", "", "", "◀"];
const END_CAPS = ["", "", "", "▶"];
const GRADIENTS = Object.keys(GRADIENT_PRESETS).map((g) => `gradient:${g}`);
const CYCLABLE_COLORS = [undefined, ...COLOR_MAP.filter((c) => !c.isBackground).map((c) => c.name), ...GRADIENTS];
const BG_COLORS = [undefined, ...COLOR_MAP.filter((c) => c.isBackground).map((c) => c.name)];

const ESC = "\x1B";
const RESET = `${ESC}[0m`;
const BOLD = `${ESC}[1m`;
const DIM = `${ESC}[2m`;
const CYAN = `${ESC}[36m`;
const GREEN = `${ESC}[32m`;
const YELLOW = `${ESC}[33m`;
const RED = `${ESC}[31m`;
const CLEAR = `${ESC}[2J${ESC}[H`;
const HIDE_CURSOR = `${ESC}[?25l`;
const SHOW_CURSOR = `${ESC}[?25h`;

function cycle<T>(list: readonly T[], current: T | undefined, step = 1): T {
  const i = list.indexOf(current as T);
  const base = i < 0 ? 0 : i;
  return list[(base + step + list.length) % list.length]!;
}

function uid(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function preview(settings: Settings, width: number): string[] {
  const data = sampleStatusData();
  const ctx: RenderContext = { data, terminalWidth: width, isPreview: true, gitCacheTtlSeconds: 0, freehand: data.freehand };
  return renderAllLines(settings, ctx).lines;
}

function fit(text: string, width: number): string {
  return truncateStyledText(text, width, { ellipsis: true });
}

function dim(t: string) {
  return `${DIM}${t}${RESET}`;
}
function cyan(t: string) {
  return `${CYAN}${t}${RESET}`;
}
function green(t: string) {
  return `${GREEN}${t}${RESET}`;
}
function yellow(t: string) {
  return `${YELLOW}${t}${RESET}`;
}
function red(t: string) {
  return `${RED}${t}${RESET}`;
}
function bold(t: string) {
  return `${BOLD}${t}${RESET}`;
}

class Tui {
  settings: Settings;
  original: string;
  stack: Screen[] = [{ name: "main" }];
  selected = 0;
  message = "";
  private configPath: string | undefined;
  private messageColor: "info" | "ok" | "err" = "info";

  constructor(explicitConfig?: string) {
    this.configPath = explicitConfig;
    this.settings = loadSettings(explicitConfig).settings;
    this.original = JSON.stringify(this.settings);
  }

  private get screen(): Screen {
    return this.stack[this.stack.length - 1]!;
  }

  private get dirty(): boolean {
    return JSON.stringify(this.settings) !== this.original;
  }

  private push(s: Screen) {
    this.stack.push(s);
    this.selected = 0;
  }

  private pop() {
    if (this.stack.length > 1) this.stack.pop();
    this.selected = 0;
  }

  private save() {
    const clean = { ...this.settings };
    delete clean.source;
    saveSettings(clean, this.configPath);
    this.original = JSON.stringify(this.settings);
  }

  private say(text: string, color: "info" | "ok" | "err" = "info") {
    this.message = text;
    this.messageColor = color;
  }

  private width(): number {
    return Math.max(60, (process.stdout.columns || 110) - 1);
  }

  // ---- drawing ------------------------------------------------------------------------------------------------ //

  private draw() {
    const w = this.width();
    const out: string[] = [];
    const titleState = this.dirty ? ` ${yellow("● unsaved")}` : "";
    out.push(`${BOLD}${CYAN} freehand-statusline${RESET} ${dim(packageVersion())} ${dim("·")} ${dim(ownConfigPath())}${titleState}`);
    out.push(`${DIM}${"─".repeat(w)}${RESET}`);
    out.push(dim(" Preview"));
    for (const l of preview(this.settings, Math.min(w - 4, 120))) out.push(`  ${fit(l, w - 4)}`);
    out.push(`${DIM}${"─".repeat(w)}${RESET}`);
    for (const l of this.body(w - 2)) out.push(` ${fit(l, w - 2)}`);
    out.push(`${DIM}${"─".repeat(w)}${RESET}`);
    if (this.message) {
      const color = this.messageColor === "ok" ? GREEN : this.messageColor === "err" ? RED : YELLOW;
      out.push(` ${color}${this.message}${RESET}`);
    }
    out.push(`${DIM} ${this.hint()}${RESET}`);
    process.stdout.write(CLEAR + out.join("\n") + "\n");
  }

  private hint(): string {
    switch (this.screen.name) {
      case "main":
        return "↑↓ move · Enter select · q quit";
      case "lines":
        return "↑↓ move · Enter open · a add line · d delete line · → ← reorder · Esc back";
      case "line":
        return "↑↓ move · Enter edit · a add widget · d remove · → ← reorder · Esc back";
      case "add-widget":
        return "type to search · ↑↓ move · Enter add · Esc cancel";
      case "widget":
        return "↑↓ move · Enter change · Esc back";
      case "colors":
        return "↑↓ pick widget · Enter edit colors · Esc back";
      case "powerline":
      case "terminal":
      case "globals":
        return "↑↓ move · ←→ change · Enter toggle/edit · Esc back";
      case "export":
      case "import":
        return "type path · Enter confirm · Esc cancel";
      case "import-preview":
        return "↑↓ choose · Enter apply · Esc cancel";
      case "edit-text":
        return "type value · Enter save · Esc cancel";
      case "confirm":
        return "y confirm · n / Esc cancel";
    }
  }

  private menu(lines: MenuItem[]): { lines: string[]; index: number } {
    const selectable = lines.map((it, i) => (!it.separator && !it.disabled ? i : -1)).filter((i) => i >= 0);
    if (this.selected >= selectable.length) this.selected = Math.max(0, selectable.length - 1);
    if (this.selected < 0) this.selected = 0;
    const active = selectable[this.selected];
    const out = lines.map((it, i) => {
      if (it.separator) return dim("─".repeat(30));
      const cursor = i === active ? `${CYAN}❯ ` : "  ";
      const label = it.disabled ? dim(it.label) : it.color ? `${it.color}${it.label}${RESET}` : it.label;
      const hint = it.hint ? ` ${dim(it.hint)}` : "";
      return `${cursor}${label}${hint}`;
    });
    return { lines: out, index: this.selected };
  }

  private selectedMenuItem(): MenuItem | undefined {
    const items = this.items();
    const selectable = items.filter((it) => !it.separator && !it.disabled);
    return selectable[this.selected];
  }

  private body(w: number): string[] {
    const s = this.screen;
    if (!s) return [];
    if (s.name === "main") return this.mainBody();
    if (s.name === "lines") return this.linesBody();
    if (s.name === "line") return this.lineBody(s.lineIndex);
    if (s.name === "widget") return this.widgetBody(s);
    if (s.name === "add-widget") return this.addWidgetBody(s);
    if (s.name === "colors") return this.colorsBody();
    if (s.name === "powerline" || s.name === "terminal" || s.name === "globals") return this.menu(this.items()).lines;
    if (s.name === "export" || s.name === "import") {
      const what = s.name === "export" ? "Export Config" : "Import Config";
      const desc = s.name === "export"
        ? "Enter the file path to export your configuration to:"
        : "Enter the file path to import configuration from:";
      return [bold(what), dim(desc), "", `Path: ${s.value}${ESC}[7m ${RESET}`, "", dim("Enter to confirm, Escape to cancel")];
    }
    if (s.name === "import-preview") return this.importPreviewBody(s.validation);
    if (s.name === "edit-text") {
      const label = s.key ? `${s.field}.${s.key}` : s.field;
      return [bold(`Edit ${label}`), "", `> ${s.value}${ESC}[7m ${RESET}`, "", dim("Enter to save, Escape to cancel")];
    }
    if (s.name === "confirm") return [bold(s.title), "", s.text, "", dim("y confirm · n / Esc cancel")];
    return [];
  }

  private mainBody(): string[] {
    const r = statusReport();
    const installed = r.installed ? green(`installed (${r.events.join(", ")})`) : yellow("not installed");
    const items = this.items();
    return [`${dim("Hook:")} ${installed}`, ...this.menu(items).lines];
  }

  private linesBody(): string[] {
    const items: MenuItem[] = this.settings.lines.map((line, i) => ({
      label: `Line ${i + 1}: ${line.map((w) => w.type).join(" · ") || "(empty)"}`,
      action: () => this.push({ name: "line", lineIndex: i }),
    }));
    items.push({ label: "+ Add line", color: GREEN, action: () => { this.settings.lines.push([]); this.selected = this.settings.lines.length - 1; } });
    return this.menu(items).lines;
  }

  private lineBody(lineIndex: number): string[] {
    const line = this.settings.lines[lineIndex] ?? [];
    if (line.length === 0) return [dim("(empty line — press a to add a widget)")];
    const items: MenuItem[] = line.map((item, i) => {
      const impl = getWidget(item.type);
      const name = impl ? `${impl.displayName} ${dim(`[${item.type}]`)}` : red(`unknown [${item.type}]`);
      const flags = [
        item.color ? `color:${item.color}` : "",
        item.backgroundColor ? `bg:${item.backgroundColor}` : "",
        item.rawValue ? "raw" : "",
        item.bold ? "bold" : "",
        item.dim === true ? "dim" : item.dim === "parens" ? "dim:parens" : "",
        item.character ? `glyph:${item.character}` : "",
        item.customText ? `text:${item.customText}` : "",
      ].filter(Boolean).join(" ");
      return { label: `${name}${flags ? ` ${dim(`(${flags})`)}` : ""}`, action: () => this.push({ name: "widget", lineIndex, widgetIndex: i }) };
    });
    return this.menu(items).lines;
  }

  private widgetBody(s: Extract<Screen, { name: "widget" }>): string[] {
    const item = this.settings.lines[s.lineIndex]?.[s.widgetIndex];
    if (!item) return ["", dim("(widget is gone)")];
    const impl = getWidget(item.type);
    const rows: MenuItem[] = [
      { label: `type: ${item.type}${impl ? ` (${impl.displayName})` : ""}`, disabled: true },
      { label: `color: ${item.color ?? `default (${impl?.defaultColor ?? "white"})`}`, action: () => { item.color = cycle(CYCLABLE_COLORS, item.color, 1); } },
      { label: `background: ${item.backgroundColor ?? "(none)"}`, action: () => { item.backgroundColor = cycle(BG_COLORS, item.backgroundColor, 1); } },
      { label: `raw value: ${item.rawValue ? "yes" : "no"}`, action: () => { item.rawValue = !item.rawValue; } },
      { label: `bold: ${item.bold ? "yes" : "no"}`, action: () => { item.bold = !item.bold; } },
      { label: `dim: ${item.dim === true ? "all" : item.dim === "parens" ? "parens" : "no"}`, action: () => { item.dim = item.dim === true ? false : item.dim === "parens" ? true : "parens"; } },
      { label: `merge: ${item.merge === "no-padding" ? "no-padding" : item.merge ? "yes" : "no"}`, action: () => { item.merge = item.merge === "no-padding" ? false : item.merge ? "no-padding" : true; } },
      { label: `glyph: ${item.character ?? "(default)"}`, action: () => this.push({ name: "edit-text", field: "character", value: item.character ?? "", lineIndex: s.lineIndex, widgetIndex: s.widgetIndex }) },
      { label: `custom text: ${item.customText ?? "(none)"}`, action: () => this.push({ name: "edit-text", field: "customText", value: item.customText ?? "", lineIndex: s.lineIndex, widgetIndex: s.widgetIndex }) },
      { label: `custom symbol: ${item.customSymbol ?? "(none)"}`, action: () => this.push({ name: "edit-text", field: "customSymbol", value: item.customSymbol ?? "", lineIndex: s.lineIndex, widgetIndex: s.widgetIndex }) },
      { label: `custom command: ${item.commandPath ?? "(none)"}`, action: () => this.push({ name: "edit-text", field: "commandPath", value: item.commandPath ?? "", lineIndex: s.lineIndex, widgetIndex: s.widgetIndex }) },
      { label: `timeout ms: ${item.timeout ?? 1000}`, action: () => { item.timeout = cycle([500, 1000, 2000, 5000], item.timeout ?? 1000, 1); } },
      { label: `max width: ${item.maxWidth ?? "(none)"}`, action: () => { item.maxWidth = cycle([undefined, 10, 20, 30, 40, 60], item.maxWidth, 1); } },
      { label: `metadata: ${item.metadata ? JSON.stringify(item.metadata) : "(none)"}`, action: () => this.push({ name: "edit-text", field: "metadata", value: item.metadata ? JSON.stringify(item.metadata) : "{}", lineIndex: s.lineIndex, widgetIndex: s.widgetIndex }) },
      { separator: true, label: "" },
      { label: "Remove widget", color: RED, action: () => { this.settings.lines[s.lineIndex]!.splice(s.widgetIndex, 1); this.pop(); } },
      { label: "Back", color: YELLOW, action: () => this.pop() },
    ];
    return this.menu(rows).lines;
  }

  private addWidgetBody(s: Extract<Screen, { name: "add-widget" }>): string[] {
    const filter = s.filter.toLowerCase();
    const types = widgetTypes().filter((t) => {
      const w = getWidget(t)!;
      return !filter || t.includes(filter) || w.displayName.toLowerCase().includes(filter) || w.category.toLowerCase().includes(filter);
    });
    if (types.length === 0) return [`${dim(`Search: ${s.filter}`)}`, "", dim(`No widgets match "${s.filter}"`)];
    const items: MenuItem[] = types.map((t) => {
      const w = getWidget(t)!;
      return { label: `${w.category.padEnd(12)} ${t} ${dim(`— ${w.displayName}`)}`, action: () => this.addWidget(t) };
    });
    return [`${dim("Search:")} ${s.filter}${ESC}[7m ${RESET}`, "", ...this.menu(items).lines];
  }

  private addWidget(type: string) {
    const s = this.screen;
    if (s.name !== "add-widget") return;
    const line = this.settings.lines[s.lineIndex]!;
    const item: WidgetItem = { id: uid(), type };
    if (type === "custom-text") item.customText = "text";
    if (type === "custom-symbol") item.customSymbol = "★";
    if (type === "custom-command") item.commandPath = "echo hello";
    if (type === "separator") item.character = this.settings.defaultSeparator ?? "|";
    if (type === "link") item.metadata = { url: "https://github.com/wray-lee/freehand-statusline", text: "link" };
    line.push(item);
    this.pop();
    this.selected = line.length - 1;
  }

  private colorsBody(): string[] {
    const items: MenuItem[] = [];
    this.settings.lines.forEach((line, li) => {
      line.forEach((item, wi) => {
        const impl = getWidget(item.type);
        const label = `L${li + 1} · ${impl?.displayName ?? item.type}`;
        const color = item.color ? `fg:${item.color}` : dim("fg:default");
        const bg = item.backgroundColor ? ` bg:${item.backgroundColor}` : "";
        items.push({
          label: `${label.padEnd(26)} ${color}${bg}`,
          action: () => {
            item.color = cycle(CYCLABLE_COLORS, item.color, 1);
          },
        });
        void wi;
      });
    });
    if (items.length === 0) return [dim("No widgets configured.")];
    return this.menu(items).lines;
  }

  private importPreviewBody(v: ImportValidation): string[] {
    if (v.status !== "valid" || !v.data) return [red("Import failed"), "", v.reason ?? "unknown error"];
    const changes = previewImportChanges(this.settings, v, "merge");
    const out: string[] = [
      bold("Import Preview"),
      "",
      `File: ${v.filePath ?? ""}`,
      `Widgets: ${v.data.lines.flat().length} across ${v.data.lines.filter((l) => l.length).length} lines`,
      "",
      changes.length === 0 ? dim("No differences from the current settings.") : `Changes (${changes.length} keys):`,
    ];
    for (const c of changes.slice(0, 10)) out.push(`  ${yellow(c.key)}: ${dim(c.from)} → ${c.to}`);
    return out;
  }

  private items(): MenuItem[] {
    const s = this.screen;
    if (s.name === "main") {
      const r = statusReport();
      const items: MenuItem[] = [
        { label: "📝 Edit Lines", hint: "status lines and widgets", action: () => this.push({ name: "lines" }) },
        { label: "🎨 Edit Colors", hint: "foreground/background per widget", action: () => this.push({ name: "colors" }) },
        { label: "⚡ Powerline Setup", hint: "theme, separators, caps, auto-align", action: () => this.push({ name: "powerline" }) },
        { separator: true, label: "" },
        { label: "💻 Terminal Options", hint: "title, tmux, cache, git cache", action: () => this.push({ name: "terminal" }) },
        { label: "🌐 Global Overrides", hint: "padding, separators, color level, minimalist", action: () => this.push({ name: "globals" }) },
        { label: "📤 Export Config", hint: "save your configuration to a JSON file", action: () => this.push({ name: "export", value: defaultExportPath() }) },
        { label: "📥 Import Config", hint: "load configuration from a JSON file", action: () => this.push({ name: "import", value: "" }) },
        { separator: true, label: "" },
        r.installed
          ? { label: "🔌 Uninstall from Freehand", hint: "remove freehand-statusline hooks", disabled: false, action: () => { const res = uninstallFreehandHook(); this.say(res.messages.join(" "), "ok"); } }
          : { label: "📦 Install to Freehand", hint: "add freehand-statusline hooks to Freehand", action: () => { const res = installFreehandHook({ config: this.configPath }); this.say(res.ok ? `Hook installed into ${res.configPath}. Restart Freehand.` : res.messages.join(" "), res.ok ? "ok" : "err"); } },
        { label: "♻ Reset to defaults", hint: "replace all settings with defaults", action: () => this.push({ name: "confirm", title: "Reset settings", text: "Reset every setting to the defaults?", yes: () => { this.settings = defaultSettings(); this.say("Reset to defaults (unsaved).", "ok"); } }) },
        { separator: true, label: "" },
      ];
      if (this.dirty) {
        items.push({ label: "💾 Save & Exit", color: GREEN, action: () => { this.save(); this.quit(); } });
        items.push({ label: "❌ Exit without saving", color: RED, action: () => this.quit() });
      } else {
        items.push({ label: "🚪 Exit", action: () => this.quit() });
      }
      return items;
    }
    if (s.name === "powerline") {
      const pl = this.settings.powerline;
      return [
        { label: `powerline enabled: ${pl.enabled ? green("yes") : "no"}`, action: () => { pl.enabled = !pl.enabled; } },
        { label: `theme: ${pl.theme ?? "custom"}`, action: () => { pl.theme = cycle(POWERLINE_THEMES, pl.theme ?? "custom", 1); } },
        { label: `separator: ${JSON.stringify(pl.separators[0] ?? "")}`, action: () => { pl.separators = [cycle(POWERLINE_SEPS, pl.separators[0] ?? "", 1)]; } },
        { label: `separator invert background: ${pl.separatorInvertBackground[0] ? "yes" : "no"}`, action: () => { pl.separatorInvertBackground[0] = !pl.separatorInvertBackground[0]; } },
        { label: `start cap: ${JSON.stringify(pl.startCaps[0] ?? "")}`, action: () => { pl.startCaps = [cycle(START_CAPS, pl.startCaps[0] ?? "", 1)].filter(Boolean); } },
        { label: `end cap: ${JSON.stringify(pl.endCaps[0] ?? "")}`, action: () => { pl.endCaps = [cycle(END_CAPS, pl.endCaps[0] ?? "", 1)].filter(Boolean); } },
        { label: `auto align: ${pl.autoAlign ? "yes" : "no"}`, action: () => { pl.autoAlign = !pl.autoAlign; } },
        { label: `continue theme across lines: ${pl.continueThemeAcrossLines ? "yes" : "no"}`, action: () => { pl.continueThemeAcrossLines = !pl.continueThemeAcrossLines; } },
        { separator: true, label: "" },
        { label: "Back", color: YELLOW, action: () => this.pop() },
      ];
    }
    if (s.name === "terminal") {
      const d = this.settings.display;
      return [
        { label: `terminal title (OSC 2): ${d.title ? green("yes") : "no"}`, action: () => { d.title = !d.title; } },
        { label: `title: all lines: ${d.titleAllLines ? "yes" : "no"}`, action: () => { d.titleAllLines = !d.titleAllLines; } },
        { label: `title max width: ${d.titleMaxWidth || "(unlimited)"}`, action: () => { d.titleMaxWidth = cycle([80, 120, 160, 180, 240, 0], d.titleMaxWidth, 1); } },
        { label: `tmux user options: ${d.tmux ? green("yes") : "no"}`, action: () => { d.tmux = !d.tmux; } },
        { label: `cache files (latest.txt/json): ${d.cache ? green("yes") : "no"}`, action: () => { d.cache = !d.cache; } },
        { label: `freehand footer status line: ${d.ui ? green("yes") : "no"}`, action: () => { d.ui = !d.ui; } },
        { label: `footer status lines shown: ${d.uiMaxLines || "all"}`, action: () => { d.uiMaxLines = cycle([0, 1, 2, 3, 4], d.uiMaxLines, 1); } },
        { label: `above-footer rows (nativeLines): ${d.nativeLines || "joined"}`, action: () => { d.nativeLines = cycle([0, 1, 2, 3, 4, 5], d.nativeLines, 1); } },
        { label: `git cache ttl seconds: ${this.settings.gitCacheTtlSeconds}`, action: () => { this.settings.gitCacheTtlSeconds = cycle([0, 1, 5, 10, 30], this.settings.gitCacheTtlSeconds, 1); } },
        { separator: true, label: "" },
        { label: "Back", color: YELLOW, action: () => this.pop() },
      ];
    }
    if (s.name === "globals") {
      const st = this.settings;
      return [
        { label: `flex mode: ${st.flexMode}`, action: () => { st.flexMode = cycle(FLEX_MODES, st.flexMode, 1); } },
        { label: `compact threshold %: ${st.compactThreshold}`, action: () => { st.compactThreshold = cycle([40, 50, 60, 70, 80, 90], st.compactThreshold, 1); } },
        { label: `color level: ${COLOR_LEVELS[Math.max(0, Math.min(2, st.colorLevel - 1))]}`, action: () => { st.colorLevel = (st.colorLevel % 3) + 1; } },
        { label: `default separator: ${JSON.stringify(st.defaultSeparator ?? "")}`, action: () => { st.defaultSeparator = cycle(SEPARATORS, st.defaultSeparator, 1); } },
        { label: `default padding: ${JSON.stringify(st.defaultPadding ?? "")}`, action: () => { st.defaultPadding = cycle([undefined, "", " ", "  "], st.defaultPadding, 1); } },
        { label: `padding side: ${st.defaultPaddingSide}`, action: () => { st.defaultPaddingSide = cycle(PADDING_SIDES, st.defaultPaddingSide, 1); } },
        { label: `inherit separator colors: ${st.inheritSeparatorColors ? "yes" : "no"}`, action: () => { st.inheritSeparatorColors = !st.inheritSeparatorColors; } },
        { label: `global bold: ${st.globalBold ? "yes" : "no"}`, action: () => { st.globalBold = !st.globalBold; } },
        { label: `minimalist mode (raw values, no labels): ${st.minimalistMode ? green("yes") : "no"}`, action: () => { st.minimalistMode = !st.minimalistMode; } },
        { label: `override foreground: ${st.overrideForegroundColor ?? "(none)"}`, action: () => { st.overrideForegroundColor = cycle([undefined, ...GRADIENTS, "none"], st.overrideForegroundColor, 1); } },
        { label: `override background: ${st.overrideBackgroundColor ?? "(none)"}`, action: () => { st.overrideBackgroundColor = cycle(BG_COLORS, st.overrideBackgroundColor, 1); } },
        { separator: true, label: "" },
        { label: "Back", color: YELLOW, action: () => this.pop() },
      ];
    }
    if (s.name === "import-preview") {
      return [
        { label: "Replace all settings with the imported config", action: () => this.applyImport("replace") },
        { label: "Merge only the fields present in the file", action: () => this.applyImport("merge") },
        { label: "Cancel", color: RED, action: () => this.pop() },
      ];
    }
    if (s.name === "confirm") {
      return [
        { label: "Yes", color: GREEN, action: () => { s.yes(); this.pop(); } },
        { label: "No", color: RED, action: () => this.pop() },
      ];
    }
    return [];
  }

  private applyImport(mode: "replace" | "merge") {
    const s = this.screen;
    if (s.name !== "import-preview" || s.validation.status !== "valid" || !s.validation.data) return;
    this.settings = applyImport(this.settings, s.validation.data, mode, s.validation.presentKeys);
    this.stack.pop(); // back to main (the import path screen was replaced by the preview)
    this.say(`Config imported (${mode}) — review and Save & Exit.`, "ok");
  }

  // ---- input handling ----------------------------------------------------------------------------------------- //

  private dispatchKey(name: string, input: string) {
    if (name === "ctrl-c") { this.quit(); return; }

    if (this.screen.name === "export" || this.screen.name === "import") {
      const s = this.screen;
      if (name === "escape") { this.pop(); return; }
      if (name === "return") {
        if (s.name === "export") {
          try {
            const path = exportConfig(this.settings, s.value, packageVersion());
            this.pop();
            this.say(`Config exported to ${path}`, "ok");
          } catch (err) {
            this.say(`Export failed: ${err instanceof Error ? err.message : String(err)}`, "err");
          }
        } else {
          const path = s.value.trim();
          if (!path) { this.say("Enter a file path.", "err"); return; }
          const v = validateImportFile(path);
          if (v.status === "invalid") { this.pop(); this.say(`Import failed: ${v.reason}`, "err"); return; }
          this.stack.pop();
          this.push({ name: "import-preview", validation: v });
        }
        return;
      }
      if (name === "backspace") { s.value = s.value.slice(0, -1); return; }
      if (name === "char") { s.value += input; return; }
      // paste: multiple chars arrive as separate char events, handled above
      return;
    }

    if (this.screen.name === "edit-text") {
      const s = this.screen;
      if (name === "escape") { this.pop(); return; }
      if (name === "return") {
        this.commitText(s.field, s.value, s.lineIndex, s.widgetIndex, s.key);
        this.pop();
        return;
      }
      if (name === "backspace") { s.value = s.value.slice(0, -1); return; }
      if (name === "char") { s.value += input; return; }
      return;
    }

    if (this.screen.name === "confirm") {
      if (name === "y" || name === "Y") { this.screen.yes(); this.pop(); return; }
      if (name === "n" || name === "N" || name === "escape") { this.pop(); return; }
      return;
    }

    if (this.screen.name === "add-widget") {
      const s = this.screen;
      if (name === "escape") { this.pop(); return; }
      if (name === "up") { this.moveCursor(-1); return; }
      if (name === "down") { this.moveCursor(1); return; }
      if (name === "return") { this.selectedMenuItem()?.action?.(); return; }
      if (name === "backspace") { s.filter = s.filter.slice(0, -1); this.selected = 0; return; }
      if (name === "char") { s.filter += input; this.selected = 0; return; }
      return;
    }

    if (this.screen.name === "import-preview") {
      if (name === "escape") { this.pop(); return; }
      if (name === "up") { this.moveCursor(-1); return; }
      if (name === "down") { this.moveCursor(1); return; }
      if (name === "return") { this.selectedMenuItem()?.action?.(); return; }
      return;
    }

    // generic menus
    if (name === "up") { this.moveCursor(-1); return; }
    if (name === "down") { this.moveCursor(1); return; }
    if (name === "escape") { this.pop(); return; }
    if (name === "return") { this.selectedMenuItem()?.action?.(); return; }
    if (name === "q" && this.screen.name === "main") { this.quit(); return; }

    // screen hotkeys
    if (this.screen.name === "lines") {
      const s = this.screen;
      if (name === "a") { this.settings.lines.push([]); this.selected = this.settings.lines.length - 1; return; }
      if (name === "d") {
        const idx = this.selectedItemIndex();
        if (idx !== undefined && idx < this.settings.lines.length) { this.settings.lines.splice(idx, 1); this.selected = Math.max(0, this.selected - 1); }
        return;
      }
      if (name === "left" || name === "right") { void s; return; }
    }
    if (this.screen.name === "line") {
      const s = this.screen;
      const line = this.settings.lines[s.lineIndex]!;
      if (name === "a") { this.push({ name: "add-widget", lineIndex: s.lineIndex, filter: "" }); return; }
      if (name === "d") {
        if (this.selected < line.length) { line.splice(this.selected, 1); this.selected = Math.max(0, this.selected - 1); }
        return;
      }
      if (name === "left" && this.selected > 0) {
        const [x] = line.splice(this.selected, 1);
        line.splice(this.selected - 1, 0, x!);
        this.selected--;
        return;
      }
      if (name === "right" && this.selected < line.length - 1) {
        const [x] = line.splice(this.selected, 1);
        line.splice(this.selected + 1, 0, x!);
        this.selected++;
        return;
      }
    }
    if (this.screen.name === "colors" && (name === "left" || name === "right")) {
      const dir = name === "right" ? 1 : -1;
      const target = this.selectedItemIndex();
      let idx = 0;
      outer: for (let li = 0; li < this.settings.lines.length; li++) {
        for (let wi = 0; wi < this.settings.lines[li]!.length; wi++) {
          if (idx === target) {
            const item = this.settings.lines[li]![wi]!;
            item.color = cycle(CYCLABLE_COLORS, item.color, dir);
            break outer;
          }
          idx++;
        }
      }
      return;
    }
    if (["powerline", "terminal", "globals"].includes(this.screen.name) && (name === "left" || name === "right")) {
      const dir = name === "right" ? 1 : -1;
      this.stepSetting(dir);
      return;
    }
  }

  private commitText(field: TextField, value: string, li?: number, wi?: number, _key?: string) {
    if (li === undefined || wi === undefined) return;
    const item = this.settings.lines[li]?.[wi];
    if (!item) return;
    if (field === "customText") item.customText = value;
    else if (field === "character") item.character = value || undefined;
    else if (field === "customSymbol") item.customSymbol = value || undefined;
    else if (field === "commandPath") item.commandPath = value;
    else if (field === "metadata") {
      try {
        const parsed = JSON.parse(value || "{}");
        item.metadata = parsed && typeof parsed === "object" ? parsed : undefined;
      } catch {
        this.say("Invalid JSON; metadata not changed.", "err");
      }
    }
  }

  /** Left/right changes the setting under the cursor on the current options screen. */
  private stepSetting(dir: 1 | -1) {
    const idx = this.selectedItemIndex();
    if (idx === undefined) return;
    const items = this.items().filter((it) => !it.separator && !it.disabled);
    const item = items[idx];
    if (!item) return;
    const label = item.label;
    const s = this.settings;
    if (this.screen.name === "globals") {
      if (label.startsWith("flex mode")) s.flexMode = cycle(FLEX_MODES, s.flexMode, dir);
      else if (label.startsWith("compact threshold")) s.compactThreshold = cycle([40, 50, 60, 70, 80, 90], s.compactThreshold, dir);
      else if (label.startsWith("color level")) s.colorLevel = ((s.colorLevel - 1 + dir + 3) % 3) + 1;
      else if (label.startsWith("default separator")) s.defaultSeparator = cycle(SEPARATORS, s.defaultSeparator, dir);
      else if (label.startsWith("default padding")) s.defaultPadding = cycle([undefined, "", " ", "  "], s.defaultPadding, dir);
      else if (label.startsWith("padding side")) s.defaultPaddingSide = cycle(PADDING_SIDES, s.defaultPaddingSide, dir);
      else if (label.startsWith("override foreground")) s.overrideForegroundColor = cycle([undefined, ...GRADIENTS, "none"], s.overrideForegroundColor, dir);
      else if (label.startsWith("override background")) s.overrideBackgroundColor = cycle(BG_COLORS, s.overrideBackgroundColor, dir);
    } else if (this.screen.name === "powerline") {
      const pl = s.powerline;
      if (label.startsWith("theme")) pl.theme = cycle(POWERLINE_THEMES, pl.theme ?? "custom", dir);
      else if (label.startsWith("separator:")) pl.separators = [cycle(POWERLINE_SEPS, pl.separators[0] ?? "", dir)];
      else if (label.startsWith("start cap")) pl.startCaps = [cycle(START_CAPS, pl.startCaps[0] ?? "", dir)].filter(Boolean);
      else if (label.startsWith("end cap")) pl.endCaps = [cycle(END_CAPS, pl.endCaps[0] ?? "", dir)].filter(Boolean);
    } else if (this.screen.name === "terminal") {
      const d = s.display;
      if (label.startsWith("title max width")) d.titleMaxWidth = cycle([80, 120, 160, 180, 240, 0], d.titleMaxWidth, dir);
      else if (label.startsWith("above-footer rows")) d.nativeLines = cycle([0, 1, 2, 3, 4, 5], d.nativeLines, dir);
      else if (label.startsWith("footer status lines")) d.uiMaxLines = cycle([0, 1, 2, 3, 4], d.uiMaxLines, dir);
      else if (label.startsWith("git cache ttl")) s.gitCacheTtlSeconds = cycle([0, 1, 5, 10, 30], s.gitCacheTtlSeconds, dir);
    }
    // Rebuild items so the label stays in sync; selection is unchanged.
  }

  private moveCursor(step: number) {
    const items = this.items().filter((it) => !it.separator && !it.disabled);
    if (items.length === 0) { this.selected = 0; return; }
    this.selected = Math.max(0, Math.min(items.length - 1, this.selected + step));
  }

  private selectedItemIndex(): number {
    const items = this.items().filter((it) => !it.separator && !it.disabled);
    return this.selected >= 0 && this.selected < items.length ? this.selected : undefined;
  }

  private quit() {
    this.cleanup();
    process.stdout.write(SHOW_CURSOR + RESET + "\n");
    process.exit(0);
  }

  private cleanup() {
    try {
      if (process.stdin.isTTY) process.stdin.setRawMode(false);
      process.stdin.pause();
    } catch {
      // ignore
    }
  }

  start() {
    if (process.stdin.isTTY) process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding("utf-8");
    process.stdout.write(HIDE_CURSOR);
    this.draw();
    let pending = "";
    let timer: ReturnType<typeof setTimeout> | null = null;

    const flush = () => {
      timer = null;
      const keys = parseKeys(pending);
      pending = "";
      for (const k of keys) {
        try {
          this.dispatchKey(k.name, k.input);
        } catch (err) {
          this.say(`error: ${err instanceof Error ? err.message : String(err)}`, "err");
        }
      }
      this.draw();
    };

    process.stdin.on("data", (chunk: string) => {
      if (chunk === "\x03") { this.quit(); return; }
      pending += chunk;
      const isPrefix = pending === "\x1b" || pending === "\x1b[" || pending === "\x1bO";
      if (isPrefix) {
        if (timer) clearTimeout(timer);
        timer = setTimeout(flush, 40);
        return;
      }
      if (timer) clearTimeout(timer);
      flush();
    });
    process.on("SIGINT", () => this.quit());
    process.on("SIGTERM", () => {
      this.cleanup();
      process.stdout.write(SHOW_CURSOR + RESET + "\n");
      process.exit(0);
    });
    process.stdout.on("resize", () => this.draw());
  }
}

interface ParsedKey {
  name: string;
  input: string;
}

/** Minimal terminal key parser for raw stdin. */
export function parseKeys(data: string): ParsedKey[] {
  const keys: ParsedKey[] = [];
  let i = 0;
  while (i < data.length) {
    const ch = data[i]!;
    if (ch === "\x1b") {
      const seqs: Array<[string, string]> = [
        ["\x1b[A", "up"], ["\x1b[B", "down"], ["\x1b[C", "right"], ["\x1b[D", "left"],
        ["\x1bOA", "up"], ["\x1bOB", "down"], ["\x1bOC", "right"], ["\x1bOD", "left"],
        ["\x1b[H", "home"], ["\x1b[F", "end"], ["\x1b[5~", "pageup"], ["\x1b[6~", "pagedown"],
      ];
      let matched = false;
      for (const [seq, name] of seqs) {
        if (data.startsWith(seq, i)) {
          keys.push({ name, input: "" });
          i += seq.length;
          matched = true;
          break;
        }
      }
      if (!matched) {
        if (data.startsWith("\x1b[", i) || data.startsWith("\x1bO", i)) {
          let j = i + 2;
          while (j < data.length && !(data.charCodeAt(j) >= 0x40 && data.charCodeAt(j) <= 0x7e)) j++;
          keys.push({ name: "unknown", input: "" });
          i = j + 1;
        } else {
          keys.push({ name: "escape", input: "" });
          i++;
        }
      }
      continue;
    }
    if (ch === "\r" || ch === "\n") { keys.push({ name: "return", input: "" }); i++; continue; }
    if (ch === "\x7f" || ch === "\x08") { keys.push({ name: "backspace", input: "" }); i++; continue; }
    if (ch === "\x03") { keys.push({ name: "ctrl-c", input: "" }); i++; continue; }
    if (ch === "\t") { keys.push({ name: "tab", input: "" }); i++; continue; }
    const cp = data.codePointAt(i)!;
    const s = String.fromCodePoint(cp);
    keys.push({ name: "char", input: s });
    i += s.length;
  }
  return keys;
}

export function runTui(explicitConfig?: string): number {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write(
      "The configuration TUI needs an interactive terminal. Try `freehand-statusline preview` or edit the settings JSON directly.\n",
    );
    return 1;
  }
  const tui = new Tui(explicitConfig);
  tui.start();
  return 0;
}
