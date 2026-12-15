// Interactive configuration TUI (ccstatusline-style): live preview, multi-line widget
// editing, colors, global settings and hook installation. No dependencies.

import { defaultSettings, loadSettings, ownConfigPath, saveSettings, ccstatuslineConfigPath } from "./config.ts";
import { sampleStatusData } from "./freehand.ts";
import { renderAllLines } from "./renderer.ts";
import { installFreehandHook, isHookInstalled, statusReport, uninstallFreehandHook } from "./install.ts";
import { getWidget, widgetTypes } from "./widgets/index.ts";
import { COLOR_MAP, GRADIENT_PRESETS } from "./utils/colors.ts";
import { getVisibleWidth, stripSgrCodes, truncateStyledText } from "./utils/ansi.ts";
import type { RenderContext, Settings, WidgetItem } from "./types.ts";

type Screen =
  | { name: "main" }
  | { name: "lines" }
  | { name: "line"; lineIndex: number }
  | { name: "widget"; lineIndex: number; widgetIndex: number }
  | { name: "add-widget"; lineIndex: number; filter: string }
  | { name: "globals" }
  | { name: "display" }
  | { name: "colors"; lineIndex: number; widgetIndex: number }
  | { name: "edit-text"; lineIndex: number; widgetIndex: number; field: "customText" | "character" | "commandPath" | "metadata"; key?: string; value: string };

const FLEX_MODES = ["full-minus-40", "full", "full-until-compact"] as const;
const SEPARATORS = ["|", " ", ",", "-", "│", "┃", "•", "∙", "·", "◆", ""];
const PADDING_SIDES = ["both", "left", "right"] as const;
const COLOR_LEVELS = ["ansi16 (1)", "ansi256 (2)", "truecolor (3)"];
const POWERLINE_THEMES = ["custom", "nord", "nord-aurora", "monokai", "solarized", "minimal", "dracula", "catppuccin", "gruvbox", "onedark", "tokyonight"];
const CYCLABLE_COLORS = [
  undefined,
  ...COLOR_MAP.filter((c) => !c.isBackground).map((c) => c.name),
  ...Object.keys(GRADIENT_PRESETS).map((g) => `gradient:${g}`),
];
const BG_COLORS = [undefined, ...COLOR_MAP.filter((c) => c.isBackground).map((c) => c.name)];

const ESC = "\x1B";
const RESET = `${ESC}[0m`;
const REV = `${ESC}[7m`;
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
  const res = renderAllLines(settings, ctx);
  return res.lines;
}

function fit(text: string, width: number): string {
  return truncateStyledText(text, width, { ellipsis: true });
}

function sep() {
  return `${DIM}${"─".repeat(Math.max(10, (process.stdout.columns || 100) - 1))}${RESET}`;
}

class Tui {
  settings: Settings;
  stack: Screen[] = [{ name: "main" }];
  cursor = 0;
  message = "";
  private rl: readline.Interface | null = null;
  private saved = false;
  private configPath: string | undefined;

  constructor(explicitConfig?: string) {
    this.configPath = explicitConfig;
    this.settings = loadSettings(explicitConfig).settings;
  }

  private get screen(): Screen {
    return this.stack[this.stack.length - 1]!;
  }

  private push(s: Screen) {
    this.stack.push(s);
    this.cursor = 0;
  }

  private pop() {
    if (this.stack.length > 1) this.stack.pop();
    this.cursor = 0;
  }

  private save() {
    saveSettings(this.settings, this.configPath);
    this.saved = true;
  }

  private width(): number {
    return Math.max(60, (process.stdout.columns || 110) - 1);
  }

  private draw() {
    const w = this.width();
    const lines: string[] = [];
    lines.push(`${BOLD}${CYAN} freehand-statusline${RESET} ${DIM}${ownConfigPath()}${RESET}${this.saved ? ` ${GREEN}✓ saved${RESET}` : ""}`);
    lines.push(sep());
    const pv = preview(this.settings, Math.min(w - 4, 120));
    lines.push(`${DIM} Preview${RESET}`);
    for (const l of pv) lines.push(`  ${fit(l, w - 4)}`);
    lines.push(sep());

    const body = this.body(w - 2);
    for (const l of body) lines.push(` ${fit(l, w - 2)}`);
    lines.push(sep());
    if (this.message) lines.push(` ${YELLOW}${this.message}${RESET}`);
    const hint = this.hint();
    lines.push(`${DIM} ${hint}${RESET}`);

    process.stdout.write(CLEAR + lines.join("\n") + "\n");
  }

  private hint(): string {
    switch (this.screen.name) {
      case "main":
        return "↑↓ move · enter select · q quit";
      case "lines":
        return "↑↓ move · enter open · a add line · d delete line · esc back";
      case "line":
        return "↑↓ move · a add widget · d remove · ←→ reorder · enter edit · esc back";
      case "add-widget":
        return "type to filter · ↑↓ move · enter add · esc cancel";
      case "widget":
        return "↑↓ move · enter toggle/cycle/edit · esc back";
      case "colors":
        return "↑↓ move · ←→ cycle · esc back";
      case "globals":
        return "↑↓ move · ←→ change · enter toggle/edit · esc back";
      case "display":
        return "↑↓ move · ←→ change · enter toggle · esc back";
      case "edit-text":
        return "type value · enter save · esc cancel";
    }
  }

  private body(w: number): string[] {
    const s = this.screen;
    if (s.name === "main") return this.mainBody();
    if (s.name === "lines") return this.linesBody();
    if (s.name === "line") return this.lineBody(s.lineIndex, w);
    if (s.name === "widget") return this.widgetBody(s);
    if (s.name === "add-widget") return this.addWidgetBody(s);
    if (s.name === "colors") return this.colorsBody(s);
    if (s.name === "globals") return this.globalsBody();
    if (s.name === "display") return this.displayBody();
    if (s.name === "edit-text") return [`${BOLD}${s.key ?? s.field}${RESET}`, `> ${s.value}${REV} ${RESET}`];
  }

  private selectable(items: string[]): string[] {
    if (this.cursor >= items.length) this.cursor = Math.max(0, items.length - 1);
    if (this.cursor < 0) this.cursor = 0;
    return items.map((t, i) => `${i === this.cursor ? `${CYAN}❯ ` : "  "}${t}${RESET}`);
  }

  private mainBody(): string[] {
    const r = statusReport();
    const installed = r.installed ? `${GREEN}installed${RESET} (${r.events.join(", ")})` : `${YELLOW}not installed${RESET}`;
    const widgets = this.settings.lines.flat().filter((i) => i.type !== "separator" && i.type !== "flex-separator").length;
    const lines = this.settings.lines.filter((l) => l.length).length;
    const items = [
      `Install / reinstall Freehand hook`,
      `Uninstall Freehand hook`,
      `Edit status lines (${lines} lines, ${widgets} widgets)`,
      `Global settings (separator, padding, color level, powerline)`,
      `Display output (title, tmux, cache)`,
      `Reset to default settings`,
      `Quit`,
    ];
    return [`${DIM}Hook:${RESET} ${installed}`, ...this.selectable(items)];
  }

  private linesBody(): string[] {
    const items: string[] = [];
    this.settings.lines.forEach((line, i) => {
      const names = line.map((w) => w.type).join(" · ") || "(empty)";
      items.push(`Line ${i + 1}: ${names}`);
    });
    items.push(`${GREEN}+ Add line${RESET}`);
    return this.selectable(items);
  }

  private lineBody(lineIndex: number, w: number): string[] {
    const line = this.settings.lines[lineIndex] ?? [];
    if (line.length === 0) return [`${DIM}(empty line — press a to add a widget)${RESET}`];
    return this.selectable(
      line.map((item, i) => {
        const impl = getWidget(item.type);
        const name = impl ? `${impl.displayName} [${item.type}]` : `${RED}unknown [${item.type}]${RESET}`;
        const flags = [
          item.color ? `color:${item.color}` : "",
          item.rawValue ? "raw" : "",
          item.bold ? "bold" : "",
          item.dim === true ? "dim" : item.dim === "parens" ? "dim:parens" : "",
          item.character ? `char:${item.character}` : "",
          item.customText ? `text:${item.customText}` : "",
        ].filter(Boolean).join(" ");
        return `${name}${flags ? ` ${DIM}(${flags})${RESET}` : ""}`;
      }),
    );
  }

  private widgetBody(s: Extract<Screen, { name: "widget" }>): string[] {
    const item = this.settings.lines[s.lineIndex]?.[s.widgetIndex];
    if (!item) return ["", "(widget is gone)"];
    const impl = getWidget(item.type);
    const rows = [
      `type: ${item.type}${impl ? ` (${impl.displayName})` : ""}`,
      `color: ${item.color ?? `default (${impl?.defaultColor ?? "white"})`}`,
      `background: ${item.backgroundColor ?? "(none)"}`,
      `raw value: ${item.rawValue ? "yes" : "no"}`,
      `bold: ${item.bold ? "yes" : "no"}`,
      `dim: ${item.dim === true ? "all" : item.dim === "parens" ? "parens" : "no"}`,
      `merge: ${item.merge === "no-padding" ? "no-padding" : item.merge ? "yes" : "no"}`,
      `character/glyph: ${item.character ?? "(default)"}`,
      `custom text: ${item.customText ?? "(none)"}`,
      `custom command: ${item.commandPath ?? "(none)"}`,
      `timeout ms: ${item.timeout ?? 1000}`,
      `max width: ${item.maxWidth ?? "(none)"}`,
      `metadata: ${item.metadata ? JSON.stringify(item.metadata) : "(none)"}`,
      `${RED}Remove widget${RESET}`,
      `${YELLOW}Back${RESET}`,
    ];
    return this.selectable(rows);
  }

  private addWidgetBody(s: Extract<Screen, { name: "add-widget" }>): string[] {
    const filter = s.filter.toLowerCase();
    const types = widgetTypes().filter((t) => {
      const w = getWidget(t)!;
      return !filter || t.includes(filter) || w.displayName.toLowerCase().includes(filter) || w.category.toLowerCase().includes(filter);
    });
    if (types.length === 0) return [`${DIM}No widgets match "${s.filter}"${RESET}`];
    return this.selectable(types.map((t) => {
      const w = getWidget(t)!;
      return `${w.category.padEnd(12)} ${t} ${DIM}— ${w.displayName}${RESET}`;
    }));
  }

  private colorsBody(s: Extract<Screen, { name: "colors" }>): string[] {
    const item = this.settings.lines[s.lineIndex]?.[s.widgetIndex];
    if (!item) return ["(widget is gone)"];
    return this.selectable([
      `foreground: ${item.color ?? "(default)"}`,
      `background: ${item.backgroundColor ?? "(none)"}`,
      `bold: ${item.bold ? "yes" : "no"}`,
      `dim: ${item.dim === true ? "all" : item.dim === "parens" ? "parens" : "no"}`,
    ]);
  }

  private globalsBody(): string[] {
    const st = this.settings;
    return this.selectable([
      `flex mode: ${st.flexMode}`,
      `compact threshold %: ${st.compactThreshold}`,
      `color level: ${COLOR_LEVELS[Math.max(0, Math.min(2, st.colorLevel - 1))]}`,
      `default separator: ${JSON.stringify(st.defaultSeparator ?? "")}`,
      `default padding: ${JSON.stringify(st.defaultPadding ?? "")}`,
      `padding side: ${st.defaultPaddingSide}`,
      `inherit separator colors: ${st.inheritSeparatorColors ? "yes" : "no"}`,
      `global bold: ${st.globalBold ? "yes" : "no"}`,
      `minimalist mode (no labels): ${st.minimalistMode ? "yes" : "no"}`,
      `override foreground: ${st.overrideForegroundColor ?? "(none)"}`,
      `override background: ${st.overrideBackgroundColor ?? "(none)"}`,
      `powerline: ${st.powerline.enabled ? "enabled" : "disabled"}`,
      `powerline theme: ${st.powerline.theme ?? "custom"}`,
      `powerline separator: ${JSON.stringify(st.powerline.separators[0] ?? "")}`,
      `powerline start cap: ${JSON.stringify(st.powerline.startCaps[0] ?? "")}`,
      `powerline end cap: ${JSON.stringify(st.powerline.endCaps[0] ?? "")}`,
      `powerline auto align: ${st.powerline.autoAlign ? "yes" : "no"}`,
    ]);
  }

  private displayBody(): string[] {
    const d = this.settings.display;
    return this.selectable([
      `terminal title (OSC 2): ${d.title ? "yes" : "no"}`,
      `title: all lines: ${d.titleAllLines ? "yes" : "no"}`,
      `title max width: ${d.titleMaxWidth}`,
      `tmux user options: ${d.tmux ? "yes" : "no"}`,
      `cache files (latest.txt/json): ${d.cache ? "yes" : "no"}`,
      `git cache ttl seconds: ${this.settings.gitCacheTtlSeconds}`,
    ]);
  }

  private openText(field: "customText" | "character" | "commandPath" | "metadata", value: string, key?: string) {
    const s = this.screen as any;
    this.push({ name: "edit-text", lineIndex: s.lineIndex, widgetIndex: s.widgetIndex, field, key, value });
  }

  private activate() {
    const s = this.screen;
    const getItem = (si: number, wi: number) => this.settings.lines[si]?.[wi];
    if (s.name === "main") {
      const idx = this.cursor;
      if (idx === 0) {
        const res = installFreehandHook({ config: this.configPath });
        this.message = res.ok ? "Hook installed into ~/.freehand/config.json. Restart Freehand." : res.messages.join(" ");
        this.cursor = 0;
      } else if (idx === 1) {
        const res = uninstallFreehandHook();
        this.message = res.messages.join(" ");
        this.cursor = 0;
      } else if (idx === 2) this.push({ name: "lines" });
      else if (idx === 3) this.push({ name: "globals" });
      else if (idx === 4) this.push({ name: "display" });
      else if (idx === 5) {
        this.settings = defaultSettings();
        this.save();
        this.message = "Reset to defaults.";
      } else if (idx === 6) this.quit();
      return;
    }
    if (s.name === "lines") {
      if (this.cursor < this.settings.lines.length) {
        this.push({ name: "line", lineIndex: this.cursor });
      } else {
        this.settings.lines.push([]);
        this.save();
        this.cursor = this.settings.lines.length - 1;
        this.push({ name: "line", lineIndex: this.cursor });
      }
      return;
    }
    if (s.name === "line") {
      const line = this.settings.lines[s.lineIndex];
      if (!line) return;
      if (this.cursor < line.length) {
        this.push({ name: "widget", lineIndex: s.lineIndex, widgetIndex: this.cursor });
      }
      return;
    }
    if (s.name === "add-widget") {
      const filter = s.filter.toLowerCase();
      const types = widgetTypes().filter((t) => {
        const w = getWidget(t)!;
        return !filter || t.includes(filter) || w.displayName.toLowerCase().includes(filter) || w.category.toLowerCase().includes(filter);
      });
      const type = types[this.cursor];
      if (!type) return;
      const line = this.settings.lines[s.lineIndex]!;
      const newItem: WidgetItem = { id: uid(), type };
      const impl = getWidget(type);
      if (type === "custom-text") newItem.customText = "text";
      if (type === "custom-symbol") newItem.customSymbol = "★";
      if (type === "custom-command") newItem.commandPath = "echo hello";
      if (type === "separator") newItem.character = this.settings.defaultSeparator ?? "|";
      if (type === "link") newItem.metadata = { url: "https://github.com/shannonsara", text: "link" };
      void impl;
      line.push(newItem);
      this.save();
      this.pop();
      this.cursor = line.length - 1;
      return;
    }
    if (s.name === "widget") {
      const item = getItem(s.lineIndex, s.widgetIndex);
      if (!item) return;
      const idx = this.cursor;
      if (idx === 1) this.push({ name: "colors", lineIndex: s.lineIndex, widgetIndex: s.widgetIndex });
      else if (idx === 3) { item.rawValue = !item.rawValue; this.save(); }
      else if (idx === 4) { item.bold = !item.bold; this.save(); }
      else if (idx === 5) { item.dim = item.dim === true ? false : item.dim === "parens" ? true : "parens"; this.save(); }
      else if (idx === 6) { item.merge = item.merge === "no-padding" ? false : item.merge ? "no-padding" : true; this.save(); }
      else if (idx === 7) this.openText("character", item.character ?? "");
      else if (idx === 8) this.openText("customText", item.customText ?? "");
      else if (idx === 9) this.openText("commandPath", item.commandPath ?? "");
      else if (idx === 11) this.openText("metadata", item.metadata ? JSON.stringify(item.metadata) : "{}");
      else if (idx === 12) {
        this.settings.lines[s.lineIndex]!.splice(s.widgetIndex, 1);
        this.save();
        this.pop();
      } else if (idx === 13) this.pop();
      return;
    }
    if (s.name === "colors") {
      const item = getItem(s.lineIndex, s.widgetIndex);
      if (!item) return;
      if (this.cursor === 0) item.color = cycle(CYCLABLE_COLORS, item.color, 1);
      else if (this.cursor === 1) item.backgroundColor = cycle(BG_COLORS, item.backgroundColor, 1);
      else if (this.cursor === 2) item.bold = !item.bold;
      else if (this.cursor === 3) item.dim = item.dim === true ? false : item.dim === "parens" ? true : "parens";
      this.save();
      return;
    }
    if (s.name === "globals") {
      const st = this.settings;
      const idx = this.cursor;
      if (idx === 0) st.flexMode = cycle(FLEX_MODES, st.flexMode, 1);
      else if (idx === 2) st.colorLevel = ((st.colorLevel - 1 + 1) % 3) + 1;
      else if (idx === 3) st.defaultSeparator = cycle(SEPARATORS, st.defaultSeparator, 1);
      else if (idx === 4) st.defaultPadding = cycle(["", " ", "  "], st.defaultPadding, 1);
      else if (idx === 5) st.defaultPaddingSide = cycle(PADDING_SIDES, st.defaultPaddingSide, 1);
      else if (idx === 6) st.inheritSeparatorColors = !st.inheritSeparatorColors;
      else if (idx === 7) st.globalBold = !st.globalBold;
      else if (idx === 8) st.minimalistMode = !st.minimalistMode;
      else if (idx === 9) st.overrideForegroundColor = cycle([undefined, ...Object.keys(GRADIENT_PRESETS).map((g) => `gradient:${g}`), "none"], st.overrideForegroundColor, 1);
      else if (idx === 10) st.overrideBackgroundColor = cycle([undefined, ...BG_COLORS.filter(Boolean)], st.overrideBackgroundColor, 1);
      else if (idx === 11) st.powerline.enabled = !st.powerline.enabled;
      else if (idx === 12) st.powerline.theme = cycle(POWERLINE_THEMES, st.powerline.theme ?? "custom", 1);
      else if (idx === 13) st.powerline.separators = [cycle(["", "", "❯", "▶", "›"], st.powerline.separators[0] ?? "", 1)];
      else if (idx === 14) st.powerline.startCaps = [cycle(["", "", "", "◀"], st.powerline.startCaps[0] ?? "", 1)].filter(Boolean);
      else if (idx === 15) st.powerline.endCaps = [cycle(["", "", "", "▶"], st.powerline.endCaps[0] ?? "", 1)].filter(Boolean);
      else if (idx === 16) st.powerline.autoAlign = !st.powerline.autoAlign;
      this.save();
      return;
    }
    if (s.name === "display") {
      const d = this.settings.display;
      const idx = this.cursor;
      if (idx === 0) d.title = !d.title;
      else if (idx === 1) d.titleAllLines = !d.titleAllLines;
      else if (idx === 2) d.titleMaxWidth = cycle([80, 120, 160, 180, 240, 0], d.titleMaxWidth, 1);
      else if (idx === 3) d.tmux = !d.tmux;
      else if (idx === 4) d.cache = !d.cache;
      else if (idx === 5) this.settings.gitCacheTtlSeconds = cycle([0, 1, 5, 10, 30], this.settings.gitCacheTtlSeconds, 1);
      this.save();
    }
  }

  private handleKey(key: string, input: string) {
    if (this.screen.name === "edit-text") {
      const s = this.screen;
      const item = this.settings.lines[s.lineIndex]?.[s.widgetIndex];
      if (!item) { this.pop(); return; }
      if (key === "escape") { this.pop(); return; }
      if (key === "return" || key === "enter") {
        if (s.field === "customText") item.customText = s.value;
        else if (s.field === "character") item.character = s.value || undefined;
        else if (s.field === "commandPath") item.commandPath = s.value;
        else if (s.field === "metadata") {
          try {
            const parsed = JSON.parse(s.value || "{}");
            item.metadata = parsed && typeof parsed === "object" ? parsed : undefined;
            this.message = "";
          } catch {
            this.message = "Invalid JSON; metadata not changed.";
          }
        }
        this.save();
        this.pop();
        return;
      }
      if (key === "backspace" || key === "backspace2" || input === "\x7f") s.value = s.value.slice(0, -1);
      else if (input && input.length === 1 && input >= " ") s.value += input;
      return;
    }
    if (this.screen.name === "add-widget") {
      const s = this.screen;
      if (key === "escape") { this.pop(); return; }
      if (key === "backspace" || key === "backspace2") { s.filter = s.filter.slice(0, -1); this.cursor = 0; return; }
    }
    if (key === "q" && this.screen.name === "main") { this.quit(); return; }
    if (key === "up" || key === "k") { this.cursor = Math.max(0, this.cursor - 1); return; }
    if (key === "down" || key === "j") { this.cursor++; return; }
    if (key === "escape") {
      this.pop();
      return;
    }
    if (key === "return" || key === "enter") {
      this.activate();
      return;
    }
    if (this.screen.name === "main") return;
    if (this.screen.name === "lines") {
      if (key === "d" && this.cursor < this.settings.lines.length) {
        this.settings.lines.splice(this.cursor, 1);
        this.save();
      }
      return;
    }
    if (this.screen.name === "line") {
      const line = this.settings.lines[this.screen.lineIndex]!;
      if (key === "a") {
        this.push({ name: "add-widget", lineIndex: this.screen.lineIndex, filter: "" });
      } else if (key === "d" && line[this.cursor]) {
        line.splice(this.cursor, 1);
        this.save();
      } else if (key === "left" && this.cursor > 0) {
        const [x] = line.splice(this.cursor, 1);
        line.splice(this.cursor - 1, 0, x!);
        this.cursor--;
        this.save();
      } else if (key === "right" && this.cursor < line.length - 1) {
        const [x] = line.splice(this.cursor, 1);
        line.splice(this.cursor + 1, 0, x!);
        this.cursor++;
        this.save();
      }
      return;
    }
    if (this.screen.name === "colors") {
      const item = this.settings.lines[this.screen.lineIndex]?.[this.screen.widgetIndex];
      if (!item) return;
      if (key === "left" || key === "right") {
        const dir = key === "right" ? 1 : -1;
        if (this.cursor === 0) item.color = cycle(CYCLABLE_COLORS, item.color, dir);
        else if (this.cursor === 1) item.backgroundColor = cycle(BG_COLORS, item.backgroundColor, dir);
        else if (this.cursor === 2) item.bold = !item.bold;
        else if (this.cursor === 3) item.dim = item.dim === true ? false : item.dim === "parens" ? true : "parens";
        this.save();
      }
      return;
    }
    if (this.screen.name === "globals") {
      const st = this.settings;
      if (key === "left" || key === "right") {
        const dir = (key === "right" ? 1 : -1) as 1 | -1;
        const idx = this.cursor;
        if (idx === 0) st.flexMode = cycle(FLEX_MODES, st.flexMode, dir);
        else if (idx === 2) st.colorLevel = ((st.colorLevel - 1 + dir + 3) % 3) + 1;
        else if (idx === 3) st.defaultSeparator = cycle(SEPARATORS, st.defaultSeparator, dir);
        else if (idx === 4) st.defaultPadding = cycle(["", " ", "  "], st.defaultPadding, dir);
        else if (idx === 5) st.defaultPaddingSide = cycle(PADDING_SIDES, st.defaultPaddingSide, dir);
        else if (idx === 9) st.overrideForegroundColor = cycle([undefined, ...Object.keys(GRADIENT_PRESETS).map((g) => `gradient:${g}`), "none"], st.overrideForegroundColor, dir);
        else if (idx === 10) st.overrideBackgroundColor = cycle([undefined, ...BG_COLORS.filter(Boolean)], st.overrideBackgroundColor, dir);
        else if (idx === 12) st.powerline.theme = cycle(POWERLINE_THEMES, st.powerline.theme ?? "custom", dir);
        else if (idx === 13) st.powerline.separators = [cycle(["", "", "❯", "▶", "›"], st.powerline.separators[0] ?? "", dir)];
        else if (idx === 14) st.powerline.startCaps = [cycle(["", "", "", "◀"], st.powerline.startCaps[0] ?? "", dir)].filter(Boolean);
        else if (idx === 15) st.powerline.endCaps = [cycle(["", "", "", "▶"], st.powerline.endCaps[0] ?? "", dir)].filter(Boolean);
        this.save();
      }
      return;
    }
    if (this.screen.name === "display") {
      const d = this.settings.display;
      if (key === "left" || key === "right") {
        const dir = key === "right" ? 1 : -1;
        if (this.cursor === 2) d.titleMaxWidth = cycle([80, 120, 160, 180, 240, 0], d.titleMaxWidth, dir);
        else if (this.cursor === 5) this.settings.gitCacheTtlSeconds = cycle([0, 1, 5, 10, 30], this.settings.gitCacheTtlSeconds, dir);
        this.save();
      }
      return;
    }
    if (this.screen.name === "add-widget") {
      const s = this.screen;
      if (input && input.length >= 1 && input >= " ") {
        s.filter += input;
        this.cursor = 0;
      }
    }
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
          this.message = `error: ${err instanceof Error ? err.message : String(err)}`;
        }
        if (k.name === "down" || k.name === "j") this.clampCursor();
        if ((k.name === "up" || k.name === "k") && this.cursor < 0) this.cursor = 0;
      }
      this.draw();
    };

    process.stdin.on("data", (chunk: string) => {
      if (chunk === "\x03") {
        this.quit();
        return;
      }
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

  private dispatchKey(name: string, input: string) {
    if (name === "ctrl-c") {
      this.quit();
      return;
    }
    if (this.screen.name === "add-widget" && name === "char") {
      const s = this.screen;
      s.filter += input;
      this.cursor = 0;
      return;
    }
    if (this.screen.name === "edit-text") {
      const s = this.screen;
      if (name === "escape") { this.pop(); return; }
      if (name === "return") {
        const item = this.settings.lines[s.lineIndex]?.[s.widgetIndex];
        if (item) {
          if (s.field === "customText") item.customText = s.value;
          else if (s.field === "character") item.character = s.value || undefined;
          else if (s.field === "commandPath") item.commandPath = s.value;
          else if (s.field === "metadata") {
            try {
              const parsed = JSON.parse(s.value || "{}");
              item.metadata = parsed && typeof parsed === "object" ? parsed : undefined;
              this.message = "";
            } catch {
              this.message = "Invalid JSON; metadata not changed.";
            }
          }
          this.save();
        }
        this.pop();
        return;
      }
      if (name === "backspace") { s.value = s.value.slice(0, -1); return; }
      if (name === "char") { s.value += input; return; }
      return;
    }
    if (name === "up") { this.cursor = Math.max(0, this.cursor - 1); return; }
    if (name === "down") { this.cursor++; return; }
    if (name === "escape") { this.pop(); return; }
    if (name === "return") { this.activate(); return; }
    if (this.screen.name === "main") {
      if (name === "q") this.quit();
      return;
    }
    if (name === "k") { this.cursor = Math.max(0, this.cursor - 1); return; }
    if (name === "j") { this.cursor++; return; }
    if (this.screen.name === "lines") {
      if (name === "d" && this.cursor < this.settings.lines.length) {
        this.settings.lines.splice(this.cursor, 1);
        this.save();
      }
      return;
    }
    if (this.screen.name === "line") {
      const line = this.settings.lines[this.screen.lineIndex]!;
      if (name === "a") {
        this.push({ name: "add-widget", lineIndex: this.screen.lineIndex, filter: "" });
      } else if (name === "d" && line[this.cursor]) {
        line.splice(this.cursor, 1);
        this.save();
      } else if (name === "left" && this.cursor > 0) {
        const [x] = line.splice(this.cursor, 1);
        line.splice(this.cursor - 1, 0, x!);
        this.cursor--;
        this.save();
      } else if (name === "right" && this.cursor < line.length - 1) {
        const [x] = line.splice(this.cursor, 1);
        line.splice(this.cursor + 1, 0, x!);
        this.cursor++;
        this.save();
      }
      return;
    }
    if (this.screen.name === "colors") {
      const item = this.settings.lines[this.screen.lineIndex]?.[this.screen.widgetIndex];
      if (!item) return;
      if (name === "left" || name === "right") {
        const dir = name === "right" ? 1 : -1;
        if (this.cursor === 0) item.color = cycle(CYCLABLE_COLORS, item.color, dir);
        else if (this.cursor === 1) item.backgroundColor = cycle(BG_COLORS, item.backgroundColor, dir);
        else if (this.cursor === 2) item.bold = !item.bold;
        else if (this.cursor === 3) item.dim = item.dim === true ? false : item.dim === "parens" ? true : "parens";
        this.save();
      }
      return;
    }
    if (this.screen.name === "globals") {
      const st = this.settings;
      if (name === "left" || name === "right") {
        const dir = (name === "right" ? 1 : -1) as 1 | -1;
        const idx = this.cursor;
        if (idx === 0) st.flexMode = cycle(FLEX_MODES, st.flexMode, dir);
        else if (idx === 2) st.colorLevel = ((st.colorLevel - 1 + dir + 3) % 3) + 1;
        else if (idx === 3) st.defaultSeparator = cycle(SEPARATORS, st.defaultSeparator, dir);
        else if (idx === 4) st.defaultPadding = cycle(["", " ", "  "], st.defaultPadding, dir);
        else if (idx === 5) st.defaultPaddingSide = cycle(PADDING_SIDES, st.defaultPaddingSide, dir);
        else if (idx === 9) st.overrideForegroundColor = cycle([undefined, ...Object.keys(GRADIENT_PRESETS).map((g) => `gradient:${g}`), "none"], st.overrideForegroundColor, dir);
        else if (idx === 10) st.overrideBackgroundColor = cycle([undefined, ...BG_COLORS.filter(Boolean)], st.overrideBackgroundColor, dir);
        else if (idx === 12) st.powerline.theme = cycle(POWERLINE_THEMES, st.powerline.theme ?? "custom", dir);
        else if (idx === 13) st.powerline.separators = [cycle(["", "", "❯", "▶", "›"], st.powerline.separators[0] ?? "", dir)];
        else if (idx === 14) st.powerline.startCaps = [cycle(["", "", "", "◀"], st.powerline.startCaps[0] ?? "", dir)].filter(Boolean);
        else if (idx === 15) st.powerline.endCaps = [cycle(["", "", "", "▶"], st.powerline.endCaps[0] ?? "", dir)].filter(Boolean);
        this.save();
      }
      return;
    }
    if (this.screen.name === "display") {
      const d = this.settings.display;
      if (name === "left" || name === "right") {
        const dir = name === "right" ? 1 : -1;
        if (this.cursor === 2) d.titleMaxWidth = cycle([80, 120, 160, 180, 240, 0], d.titleMaxWidth, dir);
        else if (this.cursor === 5) this.settings.gitCacheTtlSeconds = cycle([0, 1, 5, 10, 30], this.settings.gitCacheTtlSeconds, dir);
        this.save();
      }
      return;
    }
    if (this.screen.name === "widget") {
      if (name === "d") {
        this.settings.lines[this.screen.lineIndex]!.splice(this.screen.widgetIndex, 1);
        this.save();
        this.pop();
      }
      return;
    }
    if (this.screen.name === "add-widget") {
      if (name === "backspace") { this.screen.filter = this.screen.filter.slice(0, -1); this.cursor = 0; }
    }
  }

  private clampCursor() {
    const s = this.screen;
    let max = 0;
    if (s.name === "main") max = 6;
    else if (s.name === "lines") max = this.settings.lines.length;
    else if (s.name === "line") max = Math.max(0, (this.settings.lines[s.lineIndex]?.length ?? 1) - 1);
    else if (s.name === "widget") max = 13;
    else if (s.name === "globals") max = 16;
    else if (s.name === "display") max = 5;
    else if (s.name === "colors") max = 3;
    else if (s.name === "add-widget") {
      const f = s.filter.toLowerCase();
      const n = widgetTypes().filter((t) => {
        const w = getWidget(t)!;
        return !f || t.includes(f) || w.displayName.toLowerCase().includes(f) || w.category.toLowerCase().includes(f);
      }).length;
      max = Math.max(0, n - 1);
    }
    if (this.cursor > max) this.cursor = max;
    if (this.cursor < 0) this.cursor = 0;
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
        if (data[i + 1] && data[i + 1] !== "[" && data[i + 1] !== "O") {
          keys.push({ name: "escape", input: "" });
          i++;
        } else if (data.startsWith("\x1b[", i)) {
          // unknown CSI: skip to final byte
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
    // Unicode code point (may be multi-byte in JS string already decoded)
    const cp = data.codePointAt(i)!;
    const s = String.fromCodePoint(cp);
    keys.push({ name: "char", input: s });
    i += s.length;
  }
  return keys;
}

export function runTui(explicitConfig?: string): number {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write("The configuration TUI needs an interactive terminal. Try `freehand-statusline preview` or edit the settings JSON directly.\n");
    return 1;
  }
  const tui = new Tui(explicitConfig);
  tui.start();
  return 0;
}
