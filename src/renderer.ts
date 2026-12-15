// Status line layout and styling. Follows ccstatusline's renderer: one or more lines of
// widgets, default/manual separators, padding, flex separators, truncation, powerline.

import { getVisibleWidth, getVisibleText, truncateStyledText, stripSgrCodes } from "./utils/ansi.ts";
import {
  applyColors,
  applyLineGradient,
  applyLineGradientSegment,
  bgToFg,
  colorLevelToString,
  getColorAnsiCode,
  isGradientSpec,
  parseGradientSpec,
  type ColorLevel,
} from "./utils/colors.ts";
import { formatSeparator } from "./format.ts";
import { getWidget, resolveWidgetType } from "./widgets/index.ts";
import { getPowerlineTheme, themePalette } from "./powerline.ts";
import { calculateContextPercentage } from "./context-pct.ts";
import type { RenderContext, Settings, WidgetItem } from "./types.ts";
import type { Widget } from "./widgets/shared.ts";

const FLEX = "\x01FLEX_SEP\x01";

export interface PreRenderedWidget {
  content: string;
  plainLength: number;
  widget: Widget | null;
}

export interface RenderedResult {
  lines: string[];
  plainLines: string[];
}

export function resolvePaddingSides(padding: string, side: Settings["defaultPaddingSide"]): { leading: string; trailing: string } {
  if (side === "left") return { leading: padding, trailing: "" };
  if (side === "right") return { leading: "", trailing: padding };
  return { leading: padding, trailing: padding };
}

export function resolveEffectiveTerminalWidth(
  detectedWidth: number | undefined,
  settings: Settings,
  context: RenderContext,
): number | null {
  if (!detectedWidth) return null;
  if (settings.flexMode === "full") return detectedWidth - 6;
  if (settings.flexMode === "full-minus-40") return detectedWidth - 40;
  if (settings.flexMode === "full-until-compact") {
    const pct = calculateContextPercentage(context);
    return pct >= settings.compactThreshold ? detectedWidth - 40 : detectedWidth - 6;
  }
  return null;
}

export function preRenderLine(lineWidgets: WidgetItem[], settings: Settings, context: RenderContext): PreRenderedWidget[] {
  const out = lineWidgets.map((item) => {
    const type = resolveWidgetType(item.type);
    if (type === "separator" || type === "flex-separator") {
      return { content: "", plainLength: 0, widget: null };
    }
    const impl = getWidget(type);
    if (!impl) return { content: "", plainLength: 0, widget: null };
    let content = "";
    try {
      const effectiveItem = settings.minimalistMode ? { ...item, rawValue: true } : item;
      const value = impl.render(effectiveItem, context, settings);
      content = value == null ? "" : String(value);
    } catch {
      content = "";
    }
    return { content, plainLength: getVisibleWidth(content), widget: impl };
  });
  // ccstatusline v4: a merged prefix (`merge: no-padding`) marked `metadata.hide =
  // "merge-target-hidden"` disappears when the widget it merges into renders nothing.
  for (let i = 0; i < lineWidgets.length; i++) {
    const item = lineWidgets[i]!;
    if (item.metadata?.hide !== "merge-target-hidden" || !out[i]?.content) continue;
    let target = -1;
    for (let j = i + 1; j < lineWidgets.length; j++) {
      const next = lineWidgets[j]!;
      if (next.type === "separator" || next.type === "flex-separator") continue;
      target = j;
      break;
    }
    if (target < 0 || !out[target]?.content) {
      out[i] = { ...out[i]!, content: "", plainLength: 0 };
    }
  }
  // Fallback for configs imported from ccstatusline, where emoji prefixes such as
  // `🔒 Sandbox: ` were exported without the hide flag: a merged decorative prefix
  // is dropped when its target never renders under Freehand (unknown widget types
  // and sandbox-status, since Freehand does not sandbox commands).
  for (let i = 0; i < lineWidgets.length; i++) {
    const item = lineWidgets[i]!;
    if (!out[i]?.content || !item.merge) continue;
    const type = resolveWidgetType(item.type);
    if (type !== "custom-text" && type !== "custom-symbol") continue;
    let target = -1;
    for (let j = i + 1; j < lineWidgets.length; j++) {
      const next = lineWidgets[j]!;
      if (next.type === "separator" || next.type === "flex-separator") continue;
      target = j;
      break;
    }
    if (target < 0) continue;
    const targetType = resolveWidgetType(lineWidgets[target]!.type);
    const neverRenders = targetType === "sandbox-status" || getWidget(targetType) === null;
    if (neverRenders && !out[target]?.content) {
      out[i] = { ...out[i]!, content: "", plainLength: 0 };
    }
  }
  return out;
}

function getItemColor(item: WidgetItem, impl: Widget | null): string {
  return item.color ?? impl?.defaultColor ?? "white";
}

function applyColorsWithOverride(
  text: string,
  settings: Settings,
  colorLevel: ColorLevel,
  fg: string | undefined,
  bg: string | undefined,
  bold: boolean | undefined,
  dim: boolean | "parens" | undefined,
): string {
  let fgColor = fg;
  const fgOverride = settings.overrideForegroundColor;
  if (fgOverride && fgOverride !== "none") {
    if (!isGradientSpec(fgOverride)) fgColor = fgOverride;
    else if (colorLevel !== "ansi16") fgColor = undefined;
  }
  let bgColor = bg;
  if (settings.overrideBackgroundColor && settings.overrideBackgroundColor !== "none") {
    bgColor = settings.overrideBackgroundColor;
  }
  return applyColors(text, {
    fg: fgColor,
    bg: bgColor,
    bold: Boolean(settings.globalBold || bold),
    dim,
    level: colorLevel,
  });
}

interface Element {
  content: string;
  type: string;
  widget: WidgetItem;
  separator?: boolean;
}

export function renderStatusLine(
  widgets: WidgetItem[],
  settings: Settings,
  context: RenderContext,
  preRendered: PreRenderedWidget[],
): string {
  if (settings.powerline.enabled) {
    return renderPowerlineStatusLine(widgets, settings, context, preRendered);
  }
  const colorLevel = colorLevelToString(settings.colorLevel);
  const terminalWidth = resolveEffectiveTerminalWidth(context.terminalWidth, settings, context);
  const elements: Element[] = [];

  const isSpacingSeparator = (w: WidgetItem | undefined): boolean => {
    if (!w || w.type !== "separator") return false;
    const ch = w.character ?? settings.defaultSeparator ?? "|";
    return ch.trim().length === 0;
  };

  for (let i = 0; i < widgets.length; i++) {
    const widget = widgets[i]!;
    if (widget.type === "separator") {
      let contentBeforeIndex: number | null = null;
      let replacesSpacing = false;
      let crossedEmpty = false;
      for (let j = i - 1; j >= 0; j--) {
        const prev = widgets[j]!;
        if (prev.type === "separator") {
          if (!isSpacingSeparator(prev)) break;
          replacesSpacing = true;
          continue;
        }
        if (prev.type === "flex-separator") break;
        if (preRendered[j]?.content) {
          if (!prev.merge || !crossedEmpty) contentBeforeIndex = j;
          break;
        }
        crossedEmpty = true;
      }
      if (contentBeforeIndex === null) continue;
      if (replacesSpacing) {
        while (isSpacingSeparator(elements[elements.length - 1]?.widget)) elements.pop();
      }
      const sepChar = widget.character ?? settings.defaultSeparator ?? "|";
      const formatted = formatSeparator(sepChar);
      let sepColor: string | undefined = widget.color ?? "gray";
      let sepBg = widget.backgroundColor;
      let sepBold = widget.bold;
      let sepDim = widget.dim;
      if (settings.inheritSeparatorColors && !widget.color && !widget.backgroundColor) {
        const prevWidget = widgets[contentBeforeIndex]!;
        const prevImpl = getWidget(resolveWidgetType(prevWidget.type));
        sepColor = prevWidget.color ?? prevImpl?.defaultColor ?? "white";
        sepBg = prevWidget.backgroundColor;
        sepBold = prevWidget.bold;
        sepDim = prevWidget.dim;
      }
      elements.push({
        content: applyColorsWithOverride(formatted, settings, colorLevel, sepColor, sepBg, sepBold, sepDim),
        type: "separator",
        widget,
        separator: true,
      });
      continue;
    }
    if (widget.type === "flex-separator") {
      elements.push({ content: FLEX, type: "flex-separator", widget });
      continue;
    }
    const pr = preRendered[i];
    if (!pr?.content) continue;
    const impl = getWidget(resolveWidgetType(widget.type));
    const defaultColor = getItemColor(widget, impl);
    if (widget.type === "custom-command" && widget.preserveColors) {
      let out = pr.content;
      if (widget.maxWidth && widget.maxWidth > 0 && getVisibleWidth(out) > widget.maxWidth) {
        out = truncateStyledText(out, widget.maxWidth, { ellipsis: false });
      }
      elements.push({ content: out, type: widget.type, widget });
    } else {
      let content = pr.content;
      if (widget.maxWidth && widget.maxWidth > 0 && getVisibleWidth(content) > widget.maxWidth) {
        content = truncateStyledText(content, widget.maxWidth, { ellipsis: true });
      }
      elements.push({
        content: applyColorsWithOverride(content, settings, colorLevel, defaultColor, widget.backgroundColor, widget.bold, widget.dim),
        type: widget.type,
        widget,
      });
    }
  }

  while (elements.length > 0 && elements[elements.length - 1]!.separator) elements.pop();
  if (elements.length === 0) return "";

  const finalElements: string[] = [];
  const padding = settings.defaultPadding ?? "";
  const { leading: sideLeadingPadding, trailing: sideTrailingPadding } = resolvePaddingSides(padding, settings.defaultPaddingSide);
  const defaultSep = settings.defaultSeparator ? formatSeparator(settings.defaultSeparator) : "";

  elements.forEach((elem, index) => {
    const prevElem = index > 0 ? elements[index - 1]! : null;
    const shouldAddSeparator =
      defaultSep &&
      index > 0 &&
      elem.type !== "flex-separator" &&
      prevElem?.type !== "flex-separator" &&
      !prevElem?.widget?.merge;
    if (shouldAddSeparator) {
      if (settings.inheritSeparatorColors && prevElem?.widget) {
        const w = prevElem.widget;
        const impl = getWidget(resolveWidgetType(w.type));
        const color = w.color ?? (w.type === "separator" || w.type === "flex-separator" ? undefined : impl?.defaultColor ?? "white");
        finalElements.push(applyColorsWithOverride(defaultSep, settings, colorLevel, color, w.backgroundColor, w.bold, w.dim));
      } else if (
        (settings.overrideBackgroundColor && settings.overrideBackgroundColor !== "none") ||
        (settings.overrideForegroundColor && settings.overrideForegroundColor !== "none")
      ) {
        finalElements.push(applyColorsWithOverride(defaultSep, settings, colorLevel, undefined, undefined, undefined, undefined));
      } else {
        finalElements.push(defaultSep);
      }
    }
    if (elem.type === "separator" || elem.type === "flex-separator") {
      finalElements.push(elem.content);
    } else {
      const nextElem = index < elements.length - 1 ? elements[index + 1] : null;
      const omitLeading = prevElem?.widget?.merge === "no-padding";
      const omitTrailing = elem.widget?.merge === "no-padding" && nextElem && nextElem.type !== "separator" && nextElem.type !== "flex-separator";
      const hasOverride =
        Boolean(settings.overrideBackgroundColor && settings.overrideBackgroundColor !== "none") ||
        Boolean(settings.overrideForegroundColor && settings.overrideForegroundColor !== "none");
      if (padding && (elem.widget?.backgroundColor || hasOverride)) {
        const lead = omitLeading || !sideLeadingPadding ? "" : applyColorsWithOverride(sideLeadingPadding, settings, colorLevel, undefined, elem.widget?.backgroundColor, undefined, undefined);
        const trail = omitTrailing || !sideTrailingPadding ? "" : applyColorsWithOverride(sideTrailingPadding, settings, colorLevel, undefined, elem.widget?.backgroundColor, undefined, undefined);
        finalElements.push(lead + elem.content + trail);
      } else if (padding) {
        const lead = omitLeading || !sideLeadingPadding ? "" : sideLeadingPadding;
        const trail = omitTrailing || !sideTrailingPadding ? "" : sideTrailingPadding;
        finalElements.push(lead + elem.content + trail);
      } else {
        finalElements.push(elem.content);
      }
    }
  });

  let statusLine: string;
  if (elements.some((e) => e.content === FLEX) && terminalWidth) {
    const parts: string[][] = [[]];
    for (const elem of finalElements) {
      if (elem === FLEX) parts.push([]);
      else parts[parts.length - 1]!.push(elem);
    }
    const lengths = parts.map((p) => getVisibleWidth(p.join("")));
    const totalContent = lengths.reduce((a, b) => a + b, 0);
    const flexCount = parts.length - 1;
    const totalSpace = Math.max(0, terminalWidth - totalContent);
    const perFlex = flexCount > 0 ? Math.floor(totalSpace / flexCount) : 0;
    const extra = flexCount > 0 ? totalSpace % flexCount : 0;
    statusLine = "";
    for (let i = 0; i < parts.length; i++) {
      statusLine += parts[i]!.join("");
      if (i < parts.length - 1) statusLine += " ".repeat(perFlex + (i < extra ? 1 : 0));
    }
  } else if (elements.some((e) => e.content === FLEX)) {
    statusLine = finalElements.map((e) => (e === FLEX ? " | " : e)).join("");
  } else {
    statusLine = finalElements.join("");
  }

  const maxWidth = terminalWidth && terminalWidth > 0 ? terminalWidth : context.terminalWidth;
  if (maxWidth && maxWidth > 0 && getVisibleWidth(statusLine) > maxWidth) {
    statusLine = truncateStyledText(statusLine, maxWidth, { ellipsis: true });
  }
  if (settings.overrideForegroundColor && isGradientSpec(settings.overrideForegroundColor)) {
    const stops = parseGradientSpec(settings.overrideForegroundColor);
    if (stops) statusLine = applyLineGradient(statusLine, stops, colorLevel);
  }
  return statusLine;
}

function renderPowerlineStatusLine(
  widgets: WidgetItem[],
  settings: Settings,
  context: RenderContext,
  preRendered: PreRenderedWidget[],
): string {
  const pl = settings.powerline;
  const colorLevel = colorLevelToString(settings.colorLevel);
  const separators = pl.separators.length > 0 ? pl.separators : [""];
  const invertBgs = pl.separatorInvertBackground.length > 0 ? pl.separatorInvertBackground : separators.map(() => false);
  const theme = pl.theme && pl.theme !== "custom" ? getPowerlineTheme(pl.theme) : null;
  const themeColors = theme ? themePalette(theme, colorLevel) : null;
  const overrideFg = settings.overrideForegroundColor;
  const overrideStops = parseGradientSpec(overrideFg);

  const indices: number[] = [];
  for (let i = 0; i < widgets.length; i++) {
    const w = widgets[i]!;
    if (w.type !== "separator" && w.type !== "flex-separator") indices.push(i);
  }
  if (indices.length === 0) return "";

  const terminalWidth = resolveEffectiveTerminalWidth(context.terminalWidth, settings, context);
  let themeIndex = 0;
  interface PLElement {
    content: string;
    fg: string;
    bg: string;
    mergeToNext: boolean;
    widget: WidgetItem;
    index: number;
  }
  const elems: PLElement[] = [];

  const hasNextRenderedBeforeSeparator = (origIndex: number): boolean => {
    for (let j = origIndex + 1; j < widgets.length; j++) {
      const w = widgets[j]!;
      if (w.type === "separator" || w.type === "flex-separator") return false;
      if (preRendered[j]?.content) return true;
    }
    return false;
  };

  for (const origIndex of indices) {
    const widget = widgets[origIndex]!;
    const pr = preRendered[origIndex];
    if (!pr?.content) continue;
    const impl = getWidget(resolveWidgetType(widget.type));
    const padding = settings.defaultPadding ?? "";
    const { leading, trailing } = resolvePaddingSides(padding, settings.defaultPaddingSide);
    let fg = widget.color ?? impl?.defaultColor ?? "white";
    let bg = widget.backgroundColor ?? "bgBrightBlack";
    const mergeNext = Boolean(widget.merge && hasNextRenderedBeforeSeparator(origIndex));
    const content = `${leading}${pr.content}${trailing}`;
    const isPreserve = widget.type === "custom-command" && widget.preserveColors;
    if (themeColors) {
      if (!isPreserve) fg = themeColors.fg[themeIndex % themeColors.fg.length] ?? fg;
      bg = themeColors.bg[themeIndex % themeColors.bg.length] ?? bg;
      if (!mergeNext) themeIndex++;
    }
    if (overrideFg && overrideFg !== "none" && !isGradientSpec(overrideFg)) fg = overrideFg;
    if (overrideFg && overrideFg === "none") {
      // explicit disable
    }
    elems.push({ content, fg, bg, mergeToNext: mergeNext, widget, index: origIndex });
  }
  if (elems.length === 0) return "";

  // Flex positions (count of flex-separators after each element).
  const flexAfter = new Map<number, number>();
  const startCapBefore = new Map<number, number>();
  const segmentOffset = new Map<number, number>();
  let leadingFlex = 0;
  let totalFlex = 0;
  let lastElemPos: number | null = null;
  let pendingFlex = 0;
  let offset = 0;
  let anyRendered = false;
  const origToElem = new Map<number, number>();
  elems.forEach((e, idx) => origToElem.set(e.index, idx));
  for (let i = 0; i < widgets.length; i++) {
    const w = widgets[i]!;
    if (w.type === "separator") continue;
    if (w.type === "flex-separator") {
      totalFlex++;
      if (lastElemPos === null) leadingFlex++;
      else {
        pendingFlex++;
        flexAfter.set(lastElemPos, (flexAfter.get(lastElemPos) ?? 0) + 1);
      }
      continue;
    }
    const elemPos = origToElem.get(i);
    if (elemPos !== undefined) {
      if (!anyRendered) {
        startCapBefore.set(elemPos, offset);
        pendingFlex = 0;
        anyRendered = true;
      } else if (pendingFlex > 0) {
        offset++;
        startCapBefore.set(elemPos, offset);
        pendingFlex = 0;
      }
      segmentOffset.set(elemPos, offset);
      lastElemPos = elemPos;
    }
  }

  const startCaps = pl.startCaps.length > 0 ? pl.startCaps : [];
  const endCaps = pl.endCaps.length > 0 ? pl.endCaps : [];
  const startCap = (off: number): string => (startCaps.length > 0 ? startCaps[off % startCaps.length]! : "");
  const endCap = (off: number): string => (endCaps.length > 0 ? endCaps[off % endCaps.length]! : "");

  const gradientWidth = overrideStops && colorLevel !== "ansi16"
    ? elems.reduce((sum, e) => sum + getVisibleWidth(e.content), 0)
    : 0;
  let gradientCol = 0;
  let result = "";
  if (leadingFlex > 0) result += FLEX.repeat(leadingFlex);

  let localSepIndex = 0;
  for (let i = 0; i < elems.length; i++) {
    const el = elems[i]!;
    const next = elems[i + 1];
    const bold = settings.globalBold || el.widget.bold;
    const dim = el.widget.dim === true;
    const needsSep = i < elems.length - 1 && separators.length > 0 && next !== undefined && !el.mergeToNext;
    const flexCountAfter = flexAfter.get(i) ?? 0;
    const segOffset = segmentOffset.get(i) ?? 0;
    const isLast = i === elems.length - 1;
    const sc = startCapBefore.get(i);
    if (sc !== undefined) {
      const cap = startCap(sc);
      if (cap) {
        const capFg = bgToFg(el.bg);
        const code = getColorAnsiCode(capFg, colorLevel, false);
        result += code + cap + "\x1B[39m";
      }
    }

    let widgetContent = "";
    if (bold) widgetContent += "\x1B[1m";
    if (dim) widgetContent += "\x1B[2m";
    if (el.fg && !gradientWidth) widgetContent += getColorAnsiCode(el.fg, colorLevel, false);
    if (el.bg) widgetContent += getColorAnsiCode(el.bg, colorLevel, true);
    if (overrideStops && gradientWidth > 1) {
      const g = applyLineGradientSegment(el.content, overrideStops, colorLevel, gradientCol, gradientWidth);
      widgetContent += g.text;
      gradientCol = g.nextColumn;
    } else {
      widgetContent += el.content;
    }
    widgetContent += "\x1B[49m\x1B[39m";
    if (dim && bold) widgetContent += "\x1B[22;1m";
    else if (dim || (bold && !needsSep && !endCap(segOffset))) widgetContent += "\x1B[22m";
    result += widgetContent;

    if (flexCountAfter > 0) {
      const cap = endCap(segOffset);
      if (cap) {
        const capFg = bgToFg(el.bg);
        result += getColorAnsiCode(capFg, colorLevel, false) + cap + "\x1B[39m";
      }
      if (bold) result += "\x1B[22m";
      result += FLEX.repeat(flexCountAfter);
      continue;
    }

    if (needsSep && next) {
      const sepIndex = localSepIndex % separators.length;
      const sep = separators[sepIndex] ?? "";
      const invert = invertBgs[sepIndex] ?? false;
      const sameBg = el.bg && next.bg && el.bg === next.bg;
      let sepOut: string;
      if (invert) {
        if (el.bg && next.bg && !sameBg) {
          sepOut = getColorAnsiCode(bgToFg(next.bg), colorLevel, false) + getColorAnsiCode(el.bg, colorLevel, true) + sep + "\x1B[39m\x1B[49m";
        } else if (el.bg && next.bg && sameBg) {
          sepOut = getColorAnsiCode(next.fg, colorLevel, false) + getColorAnsiCode(el.bg, colorLevel, true) + sep + "\x1B[39m\x1B[49m";
        } else if (el.bg && !next.bg) {
          sepOut = getColorAnsiCode(bgToFg(el.bg), colorLevel, false) + sep + "\x1B[39m";
        } else if (!el.bg && next.bg) {
          sepOut = getColorAnsiCode(bgToFg(next.bg), colorLevel, false) + sep + "\x1B[39m";
        } else sepOut = sep;
      } else {
        if (el.bg && next.bg && !sameBg) {
          sepOut = getColorAnsiCode(bgToFg(el.bg), colorLevel, false) + getColorAnsiCode(next.bg, colorLevel, true) + sep + "\x1B[39m\x1B[49m";
        } else if (el.bg && next.bg && sameBg) {
          sepOut = getColorAnsiCode(el.fg, colorLevel, false) + getColorAnsiCode(next.bg, colorLevel, true) + sep + "\x1B[39m\x1B[49m";
        } else if (el.bg && !next.bg) {
          sepOut = getColorAnsiCode(bgToFg(el.bg), colorLevel, false) + sep + "\x1B[39m";
        } else if (!el.bg && next.bg) {
          sepOut = getColorAnsiCode(bgToFg(next.bg), colorLevel, false) + sep + "\x1B[39m";
        } else sepOut = sep;
      }
      result += sepOut;
      if (bold || dim) result += "\x1B[22m";
      localSepIndex++;
    }
    void isLast;
  }

  // End cap for last widget without trailing flex.
  const lastIdx = elems.length - 1;
  const lastEl = elems[lastIdx]!;
  const lastOffset = segmentOffset.get(lastIdx) ?? 0;
  const lastFlex = (flexAfter.get(lastIdx) ?? 0) > 0;
  const lastCap = endCap(lastOffset);
  if (lastCap && !lastFlex) {
    const capFg = bgToFg(lastEl.bg);
    result += getColorAnsiCode(capFg, colorLevel, false) + lastCap + "\x1B[39m";
    if (settings.globalBold || lastEl.widget.bold || lastEl.widget.dim === true) result += "\x1B[22m";
  }
  if (totalFlex > 0) {
    if (terminalWidth && terminalWidth > 0) {
      const parts = result.split(FLEX);
      const contentWidth = parts.reduce((s, p) => s + getVisibleWidth(p), 0);
      const flexCount = parts.length - 1;
      const totalSpace = Math.max(0, terminalWidth - contentWidth);
      const per = flexCount > 0 ? Math.floor(totalSpace / flexCount) : 0;
      const extra = flexCount > 0 ? totalSpace % flexCount : 0;
      let out = parts[0] ?? "";
      for (let i = 1; i < parts.length; i++) out += " ".repeat(per + (i - 1 < extra ? 1 : 0)) + (parts[i] ?? "");
      result = out;
    } else {
      result = result.split(FLEX).join(" ");
    }
  }
  result += "\x1B[0m";
  if (terminalWidth && terminalWidth > 0 && getVisibleWidth(result) > terminalWidth) {
    result = truncateStyledText(result, terminalWidth, { ellipsis: true });
  }
  return result;
}

export function renderAllLines(settings: Settings, context: RenderContext): RenderedResult {
  const lines: string[] = [];
  const plainLines: string[] = [];
  const activeLines = settings.lines.filter((l) => l.length > 0);
  for (const lineWidgets of activeLines) {
    const pre = preRenderLine(lineWidgets, settings, context);
    const rendered = renderStatusLine(lineWidgets, settings, context, pre);
    const plain = stripSgrCodes(getVisibleText(rendered)).trim();
    if (plain.length > 0) {
      lines.push(rendered);
      plainLines.push(plain);
    }
  }
  return { lines, plainLines };
}
