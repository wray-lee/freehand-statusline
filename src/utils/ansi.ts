// Display-width and ANSI-aware text helpers. Mirrors ccstatusline's renderer so wide CJK
// text, emoji, hyperlinks and truncation behave the same way.

export const ESC = "\x1B";
const BEL = "\x07";
const ST = "\x1B\\";
const SGR_REGEX = /\x1B\[[0-9;]*m/g;

type EscapeInfo = {
  sequence: string;
  nextIndex: number;
  kind: "csi" | "osc" | "other";
  osc8Action?: "open" | "close";
  osc8Terminator?: string;
};

const VARIATION_START = 0xfe00;
const VARIATION_END = 0xfe0f;
const VARIATION_SUPP_START = 0xe0100;
const VARIATION_SUPP_END = 0xe01ef;
const ZWJ = 0x200d;
const KEYCAP = 0x20e3;
const RI_START = 0x1f1e6;
const RI_END = 0x1f1ff;

function unicodeRegex(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern, "u");
  } catch {
    return null;
  }
}

const EXTENDED_PICTOGRAPHIC = unicodeRegex("\\p{Extended_Pictographic}");
const EMOJI_PRESENTATION = unicodeRegex("\\p{Emoji_Presentation}");
const MARK_REGEX = unicodeRegex("\\p{Mark}");
const CONTROL_REGEX = unicodeRegex("\\p{Cc}");

/** Parse one ANSI escape sequence starting at `start`, or return null. */
export function parseEscapeSequence(text: string, start: number): EscapeInfo | null {
  const code = text.charCodeAt(start);
  if (code !== 0x1b) return null;
  const next = text.charCodeAt(start + 1);
  if (Number.isNaN(next)) return null;

  if (next === 0x5b) {
    // CSI: ESC [ params final
    let i = start + 2;
    while (i < text.length) {
      const c = text.charCodeAt(i);
      if (c >= 0x40 && c <= 0x7e) {
        return { sequence: text.slice(start, i + 1), nextIndex: i + 1, kind: "csi" };
      }
      i++;
    }
    return { sequence: text.slice(start), nextIndex: text.length, kind: "csi" };
  }

  if (next === 0x5d) {
    // OSC: ESC ] ... (BEL | ST)
    let i = start + 2;
    let end = -1;
    let terminator = "";
    while (i < text.length) {
      const ch = text[i];
      if (ch === BEL) {
        end = i + 1;
        terminator = BEL;
        break;
      }
      if (text.charCodeAt(i) === 0x1b && text.charCodeAt(i + 1) === 0x5c) {
        end = i + 2;
        terminator = ST;
        break;
      }
      i++;
    }
    if (end < 0) {
      return { sequence: text.slice(start), nextIndex: text.length, kind: "osc" };
    }
    const body = text.slice(start + 2, end - terminator.length);
    let osc8Action: "open" | "close" | undefined;
    if (body.startsWith("8;")) {
      const rest = body.slice(2);
      const sep = rest.indexOf(";");
      const uri = sep >= 0 ? rest.slice(sep + 1) : "";
      osc8Action = uri.length > 0 ? "open" : "close";
    }
    return {
      sequence: text.slice(start, end),
      nextIndex: end,
      kind: "osc",
      osc8Action,
      osc8Terminator: terminator,
    };
  }

  // Two-character escape (ESC + single char), e.g. ESC ( B or ESC =.
  if (next === 0x28 || next === 0x29 || next === 0x23) {
    const end = Math.min(text.length, start + 3);
    return { sequence: text.slice(start, end), nextIndex: end, kind: "other" };
  }
  return { sequence: text.slice(start, start + 2), nextIndex: start + 2, kind: "other" };
}

/** Remove SGR color sequences (keeps OSC 8 hyperlinks). */
export function stripSgrCodes(text: string): string {
  return text.replace(SGR_REGEX, "");
}

/** Plain visible text: all ANSI sequences removed (SGR, OSC hyperlinks, etc.). */
export function getVisibleText(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const esc = parseEscapeSequence(text, i);
    if (esc) {
      i = esc.nextIndex;
      continue;
    }
    out += text[i];
    i++;
  }
  return out;
}

export function isZeroWidth(codePoint: number, character: string): boolean {
  if (codePoint === ZWJ || codePoint === KEYCAP) return true;
  if (codePoint >= VARIATION_START && codePoint <= VARIATION_END) return true;
  if (codePoint >= VARIATION_SUPP_START && codePoint <= VARIATION_SUPP_END) return true;
  if (codePoint === 0x200d) return true;
  return MARK_REGEX?.test(character) ?? false;
}

export function isWideCodePoint(codePoint: number, character: string): boolean {
  if (EXTENDED_PICTOGRAPHIC?.test(character) || EMOJI_PRESENTATION?.test(character)) return true;
  return (
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    (codePoint >= 0x2e80 && codePoint <= 0xa4cf) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe30 && codePoint <= 0xfe6f) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
    (codePoint >= 0x1f300 && codePoint <= 0x1f64f) ||
    (codePoint >= 0x1f900 && codePoint <= 0x1f9ff) ||
    (codePoint >= 0x20000 && codePoint <= 0x3fffd)
  );
}

export function getClusterWidth(cluster: string): number {
  let width = 0;
  for (const ch of cluster) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    if (CONTROL_REGEX?.test(ch)) continue;
    if (isZeroWidth(cp, ch)) continue;
    width = Math.max(width, isWideCodePoint(cp, ch) ? 2 : 1);
  }
  // Regional indicator pairs render as one wide flag.
  const cps = Array.from(cluster, (c) => c.codePointAt(0) ?? 0);
  if (cps.length >= 2 && cps[0] >= RI_START && cps[0] <= RI_END && cps[1] >= RI_START && cps[1] <= RI_END) {
    return 2;
  }
  return width;
}

const segmenter =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

export function* graphemes(text: string): Generator<{ text: string; index: number; nextIndex: number }> {
  if (segmenter) {
    for (const seg of segmenter.segment(text)) {
      yield { text: seg.segment, index: seg.index, nextIndex: seg.index + seg.segment.length };
    }
    return;
  }
  let i = 0;
  while (i < text.length) {
    const cp = text.codePointAt(i) ?? 0;
    const len = cp > 0xffff ? 2 : 1;
    yield { text: text.slice(i, i + len), index: i, nextIndex: i + len };
    i += len;
  }
}

export function getVisibleWidth(text: string): number {
  const plain = getVisibleText(text);
  let width = 0;
  for (const g of graphemes(plain)) {
    width += getClusterWidth(g.text);
  }
  return width;
}

export function truncateStyledText(
  text: string,
  maxWidth: number,
  options: { ellipsis?: boolean } = {},
): string {
  if (maxWidth <= 0) return "";
  if (getVisibleWidth(text) <= maxWidth) return text;
  const addEllipsis = options.ellipsis ?? true;
  const ellipsis = addEllipsis ? "..." : "";
  const ellipsisWidth = addEllipsis ? 3 : 0;
  if (addEllipsis && maxWidth <= ellipsisWidth) return ".".repeat(maxWidth);
  const targetWidth = Math.max(0, maxWidth - ellipsisWidth);

  let output = "";
  let currentWidth = 0;
  let index = 0;
  let didTruncate = false;
  let openOsc8: string | null = null;

  while (index < text.length) {
    const esc = parseEscapeSequence(text, index);
    if (esc) {
      output += esc.sequence;
      index = esc.nextIndex;
      if (esc.osc8Action === "open") openOsc8 = esc.osc8Terminator ?? ST;
      else if (esc.osc8Action === "close") openOsc8 = null;
      continue;
    }
    let segEnd = index;
    while (segEnd < text.length && !parseEscapeSequence(text, segEnd)) segEnd++;
    const visible = text.slice(index, segEnd);
    let consumed = 0;
    for (const g of graphemes(visible)) {
      const w = getClusterWidth(g.text);
      if (currentWidth + w > targetWidth) {
        didTruncate = true;
        break;
      }
      output += g.text;
      currentWidth += w;
      consumed = g.nextIndex;
    }
    if (didTruncate) break;
    index += consumed;
    if (consumed === 0) break;
  }
  if (!didTruncate) return text;
  if (openOsc8) output += `\x1B]8;;${openOsc8}`;
  return output + ellipsis;
}

/** Truncate plain or styled text from the right, padding with spaces to exact display width. */
export function fitWidth(text: string, width: number): string {
  if (width <= 0) return "";
  const truncated = truncateStyledText(text, width, { ellipsis: true });
  const diff = width - getVisibleWidth(truncated);
  return diff > 0 ? truncated + " ".repeat(diff) : truncated;
}

export function padEndVisible(text: string, width: number): string {
  const diff = width - getVisibleWidth(text);
  return diff > 0 ? text + " ".repeat(diff) : text;
}

export function padStartVisible(text: string, width: number): string {
  const diff = width - getVisibleWidth(text);
  return diff > 0 ? " ".repeat(diff) + text : text;
}

export function fitPlain(text: string, width: number): string {
  const clean = getVisibleText(text).replace(/\s+/g, " ").trim();
  let out = "";
  let w = 0;
  for (const g of graphemes(clean)) {
    const gw = getClusterWidth(g.text);
    if (w + gw > width) {
      out = out.slice(0, Math.max(0, out.length - 2)) + "…";
      break;
    }
    out += g.text;
    w += gw;
  }
  return out;
}
