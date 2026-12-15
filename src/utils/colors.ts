// Color names, ANSI codes and gradients, matching ccstatusline's palette and OKLab sampling.

import {
  ESC,
  stripSgrCodes,
  parseEscapeSequence,
  getClusterWidth,
  graphemes,
  getVisibleWidth,
} from "./ansi.ts";

export type ColorLevel = "ansi16" | "ansi256" | "truecolor";

export interface RGB {
  r: number;
  g: number;
  b: number;
}

export interface ColorEntry {
  name: string;
  displayName: string;
  isBackground: boolean;
  ansi16: string;
  ansi256: string;
  truecolor: string;
}

const HEX_COLORS: Array<[string, string, string, string, boolean, string, number, string]> = [
  // name, displayName, ansi16 fg, ansi256, isBackground, hex, ansi256 code, ansi16 bg
  ["black", "Black", "\x1B[30m", "16", false, "#000000", 16, "\x1B[40m"],
  ["red", "Red", "\x1B[31m", "160", false, "#cc0000", 160, "\x1B[41m"],
  ["green", "Green", "\x1B[32m", "70", false, "#4e9a06", 70, "\x1B[42m"],
  ["yellow", "Yellow", "\x1B[33m", "178", false, "#c4a000", 178, "\x1B[43m"],
  ["blue", "Blue", "\x1B[34m", "26", false, "#3465a4", 26, "\x1B[44m"],
  ["magenta", "Magenta", "\x1B[35m", "96", false, "#75507b", 96, "\x1B[45m"],
  ["cyan", "Cyan", "\x1B[36m", "30", false, "#06989a", 30, "\x1B[46m"],
  ["white", "White", "\x1B[37m", "188", false, "#d3d7cf", 188, "\x1B[47m"],
  ["brightBlack", "Bright Black", "\x1B[90m", "59", false, "#555753", 59, "\x1B[100m"],
  ["brightRed", "Bright Red", "\x1B[91m", "203", false, "#ef2929", 203, "\x1B[101m"],
  ["brightGreen", "Bright Green", "\x1B[92m", "155", false, "#8ae234", 155, "\x1B[102m"],
  ["brightYellow", "Bright Yellow", "\x1B[93m", "227", false, "#fce94f", 227, "\x1B[103m"],
  ["brightBlue", "Bright Blue", "\x1B[94m", "111", false, "#729fcf", 111, "\x1B[104m"],
  ["brightMagenta", "Bright Magenta", "\x1B[95m", "140", false, "#ad7fa8", 140, "\x1B[105m"],
  ["brightCyan", "Bright Cyan", "\x1B[96m", "80", false, "#34e2e2", 80, "\x1B[106m"],
  ["brightWhite", "Bright White", "\x1B[97m", "231", false, "#eeeeec", 231, "\x1B[107m"],
];

function hexToRgb(hex: string): RGB | null {
  const clean = hex.startsWith("#") ? hex.slice(1) : hex;
  if (!/^[0-9A-Fa-f]{6}$/.test(clean)) return null;
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

export function rgbToAnsi256(rgb: RGB): number {
  if (rgb.r === rgb.g && rgb.g === rgb.b) {
    if (rgb.r < 8) return 16;
    if (rgb.r > 248) return 231;
    return Math.round(((rgb.r - 8) / 247) * 24) + 232;
  }
  return (
    16 +
    36 * Math.round((rgb.r / 255) * 5) +
    6 * Math.round((rgb.g / 255) * 5) +
    Math.round((rgb.b / 255) * 5)
  );
}

export const COLOR_MAP: ColorEntry[] = (() => {
  const list: ColorEntry[] = [];
  for (const [name, displayName, ansi16, ansi256, , hex, code] of HEX_COLORS) {
    const e = [ansi16, `\x1B[38;5;${code}m`, ansiCodeFromHex(hex, false)];
    list.push({
      name,
      displayName,
      isBackground: false,
      ansi16: e[0],
      ansi256: e[1],
      truecolor: e[2],
    });
  }
  for (const [name, displayName, , , , hex, code, bg16] of HEX_COLORS) {
    list.push({
      name: "bg" + name[0].toUpperCase() + name.slice(1),
      displayName,
      isBackground: true,
      ansi16: bg16,
      ansi256: `\x1B[48;5;${code}m`,
      truecolor: ansiCodeFromHex(hex, true),
    });
  }
  return list;
})();

function ansiCodeFromHex(hex: string, isBackground: boolean): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return "";
  return isBackground
    ? `\x1B[48;2;${rgb.r};${rgb.g};${rgb.b}m`
    : `\x1B[38;2;${rgb.r};${rgb.g};${rgb.b}m`;
}

export const GRADIENT_PRESETS: Record<string, string[]> = {
  atlas: ["#feac5e", "#c779d0", "#4bc0c8"],
  cristal: ["#bdfff3", "#4ac29a"],
  teen: ["#77a1d3", "#79cbca", "#e684ae"],
  mind: ["#473b7b", "#3584a7", "#30d2be"],
  morning: ["#ff5f6d", "#ffc371"],
  vice: ["#5ee7df", "#b490ca"],
  passion: ["#f43b47", "#453a94"],
  fruit: ["#ff4e50", "#f9d423"],
  instagram: ["#833ab4", "#fd1d1d", "#fcb045"],
  retro: [
    "#3f51b1", "#5a55ae", "#7b5fac", "#8f6aae", "#a86aa4",
    "#cc6b8e", "#f18271", "#f3a469", "#f7c978",
  ],
  summer: ["#fdbb2d", "#22c1c3"],
  rainbow: ["#ff0000", "#ffff00", "#00ff00", "#00ffff", "#0000ff", "#ff00ff", "#ff0000"],
  pastel: ["#aee9d8", "#cdeeb0", "#f6f0a8", "#f7c8a8", "#f3aecb", "#c3b6f0", "#aee9d8"],
};

export const GRADIENT_PREFIX = "gradient:";

export function isGradientSpec(value: string | undefined | null): boolean {
  return typeof value === "string" && value.startsWith(GRADIENT_PREFIX);
}

function resolveStopToRgb(stop: string): RGB | null {
  if (stop.startsWith("hex:")) return hexToRgb(stop.slice(4));
  if (stop.startsWith("#")) return hexToRgb(stop.slice(1));
  return hexToRgb(stop);
}

export function parseGradientSpec(value: string | undefined | null): RGB[] | null {
  if (!value || !value.startsWith(GRADIENT_PREFIX)) return null;
  const body = value.slice(GRADIENT_PREFIX.length).trim();
  if (!body) return null;
  const preset = GRADIENT_PRESETS[body.toLowerCase()];
  const rawStops = preset ?? body.split(body.includes(",") ? "," : "-");
  const stops = rawStops
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map(resolveStopToRgb)
    .filter((c): c is RGB => c !== null);
  return stops.length >= 2 ? stops : null;
}

function srgbToLinear(channel: number): number {
  const n = channel / 255;
  return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(channel: number): number {
  const v = channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, v)) * 255);
}

export function rgbToOklab(rgb: RGB): { L: number; a: number; b: number } {
  const lr = srgbToLinear(rgb.r);
  const lg = srgbToLinear(rgb.g);
  const lb = srgbToLinear(rgb.b);
  const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
  const m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
  const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;
  const lc = Math.cbrt(l);
  const mc = Math.cbrt(m);
  const sc = Math.cbrt(s);
  return {
    L: 0.2104542553 * lc + 0.793617785 * mc - 0.0040720468 * sc,
    a: 1.9779984951 * lc - 2.428592205 * mc + 0.4505937099 * sc,
    b: 0.0259040371 * lc + 0.7827717662 * mc - 0.808675766 * sc,
  };
}

export function oklabToRgb(lab: { L: number; a: number; b: number }): RGB {
  const lc = lab.L + 0.3963377774 * lab.a + 0.2158037573 * lab.b;
  const mc = lab.L - 0.1055613458 * lab.a - 0.0638541728 * lab.b;
  const sc = lab.L - 0.0894841775 * lab.a - 1.291485548 * lab.b;
  const l = lc ** 3;
  const m = mc ** 3;
  const s = sc ** 3;
  return {
    r: linearToSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: linearToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: linearToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  };
}

export function sampleGradient(stops: RGB[], t: number): RGB {
  const first = stops[0];
  if (!first) return { r: 0, g: 0, b: 0 };
  if (stops.length === 1) return first;
  const clamped = Math.min(1, Math.max(0, t));
  const scaled = clamped * (stops.length - 1);
  const lowerIndex = Math.min(stops.length - 2, Math.floor(scaled));
  const lower = stops[lowerIndex]!;
  const upper = stops[lowerIndex + 1]!;
  const fraction = scaled - lowerIndex;
  const labLower = rgbToOklab(lower);
  const labUpper = rgbToOklab(upper);
  return oklabToRgb({
    L: labLower.L + (labUpper.L - labLower.L) * fraction,
    a: labLower.a + (labUpper.a - labLower.a) * fraction,
    b: labLower.b + (labUpper.b - labLower.b) * fraction,
  });
}

export function gradientCodeAt(stops: RGB[], t: number, level: ColorLevel): string {
  const rgb = sampleGradient(stops, t);
  if (level === "truecolor") return `\x1B[38;2;${rgb.r};${rgb.g};${rgb.b}m`;
  return `\x1B[38;5;${rgbToAnsi256(rgb)}m`;
}

export function getColorAnsiCode(
  colorName: string | undefined | null,
  level: ColorLevel = "ansi16",
  isBackground = false,
): string {
  if (!colorName) return "";
  if (isGradientSpec(colorName)) {
    const stops = parseGradientSpec(colorName);
    const first = stops?.[0];
    if (!first || level === "ansi16") return "";
    if (level === "ansi256") {
      const code = rgbToAnsi256(first);
      return isBackground ? `\x1B[48;5;${code}m` : `\x1B[38;5;${code}m`;
    }
    return isBackground
      ? `\x1B[48;2;${first.r};${first.g};${first.b}m`
      : `\x1B[38;2;${first.r};${first.g};${first.b}m`;
  }
  if (colorName.startsWith("ansi256:")) {
    const code = parseInt(colorName.slice(8), 10);
    if (!Number.isNaN(code) && code >= 0 && code <= 255) {
      return isBackground ? `\x1B[48;5;${code}m` : `\x1B[38;5;${code}m`;
    }
    return "";
  }
  if (colorName.startsWith("hex:")) {
    return ansiCodeFromHex(colorName.slice(4), isBackground);
  }
  if (colorName.startsWith("#")) {
    return ansiCodeFromHex(colorName.slice(1), isBackground);
  }
  const entry = COLOR_MAP.find((c) => c.name === colorName);
  if (!entry) return "";
  if (level === "ansi256") return entry.ansi256;
  if (level === "truecolor") return entry.truecolor;
  return entry.ansi16;
}

export function applyParensDim(text: string, bold: boolean): string {
  const reset = bold ? "\x1B[22;1m" : "\x1B[22m";
  return text.replace(/\([^()]*\)/g, (span) => `\x1B[2m${span}${reset}`);
}

export interface ApplyColorsOptions {
  fg?: string;
  bg?: string;
  bold?: boolean;
  dim?: boolean | "parens";
  level?: ColorLevel;
}

export function applyColors(text: string, opts: ApplyColorsOptions): string {
  const { fg, bg, bold, dim, level = "ansi16" } = opts;
  const styled = dim === "parens" ? applyParensDim(text, Boolean(bold)) : text;
  if (!fg && !bg && !bold && dim !== true) return styled;
  let prefix = "";
  let suffix = "";
  if (bold) prefix += "\x1B[1m";
  if (dim === true) prefix += "\x1B[2m";
  if (bold || dim === true) suffix = "\x1B[22m" + suffix;
  if (bg) {
    const bgCode = getColorAnsiCode(bg, level, true);
    if (bgCode) {
      prefix += bgCode;
      suffix = "\x1B[49m" + suffix;
    }
  }
  if (fg) {
    const stops = parseGradientSpec(fg);
    if (stops && level !== "ansi16") {
      return prefix + applyGradientToText(styled, stops, level) + "\x1B[39m" + suffix;
    }
    const fgCode = getColorAnsiCode(fg, level, false);
    if (fgCode) {
      prefix += fgCode;
      suffix = "\x1B[39m" + suffix;
    }
  }
  return prefix + styled + suffix;
}

export function applyLineGradientSegment(
  text: string,
  stops: RGB[],
  level: ColorLevel,
  startColumn: number,
  totalWidth: number,
): { text: string; nextColumn: number } {
  if (stops.length === 0 || level === "ansi16") {
    return { text, nextColumn: startColumn + Math.max(0, text.length) };
  }
  return applyGradientToTextSegment(text, stops, level, startColumn, totalWidth);
}

function applyGradientToText(text: string, stops: RGB[], level: ColorLevel): string {
  const width = Math.max(1, getVisibleWidth(text));
  const result = applyGradientToTextSegment(text, stops, level, 0, width);
  return result.text;
}

function applyGradientToTextSegment(
  text: string,
  stops: RGB[],
  level: ColorLevel,
  startColumn: number,
  totalWidth: number,
): { text: string; nextColumn: number } {
  // Walk grapheme clusters, skipping ANSI escapes; color each visible cluster by its column.
  let out = "";
  let column = startColumn;
  let index = 0;
  const denom = Math.max(1, totalWidth - 1);
  while (index < text.length) {
    const esc = parseEscapeSequence(text, index);
    if (esc) {
      out += esc.sequence;
      index = esc.nextIndex;
      continue;
    }
    let segEnd = index;
    while (segEnd < text.length && !parseEscapeSequence(text, segEnd)) segEnd++;
    const chunk = text.slice(index, segEnd);
    for (const g of graphemes(chunk)) {
      const w = getClusterWidth(g.text);
      out += gradientCodeAt(stops, column / denom, level) + g.text;
      column += w;
    }
    index = segEnd;
  }
  return { text: out, nextColumn: column };
}

export function applyLineGradient(text: string, stops: RGB[], level: ColorLevel): string {
  const width = Math.max(1, getVisibleWidth(text));
  const result = applyGradientToTextSegment(text, stops, level, 0, width);
  if (result.text === text) return text;
  return `${result.text}\x1B[39m`;
}

export function bgToFg(colorName: string | undefined): string | undefined {
  if (!colorName) return undefined;
  if (colorName.startsWith("ansi256:") || colorName.startsWith("hex:") || colorName.startsWith("#")) {
    return colorName;
  }
  if (colorName.startsWith("bgBright")) {
    const base = colorName.slice(8);
    return "bright" + base.charAt(0).toUpperCase() + base.slice(1).toLowerCase();
  }
  if (colorName.startsWith("bg")) {
    const base = colorName.slice(2);
    return base.charAt(0).toLowerCase() + base.slice(1);
  }
  return colorName;
}

export function colorLevelToString(level: number | undefined): ColorLevel {
  switch (level) {
    case 0:
    case 1:
      return "ansi16";
    case 3:
      return "truecolor";
    case 2:
    default:
      return "ansi256";
  }
}

export function resetAnsi(): string {
  return `${ESC}[0m`;
}
