// Context window widgets: length, window, percentages, bar, compaction counter.

import { formatTokens, formatRawOrLabeled } from "../format.ts";
import {
  getContextWindowMetrics,
  getContextConfig,
  getTokenMetrics,
  clamp,
} from "../metrics.ts";
import { formatStats } from "../utils/compaction.ts";
import { flagOn, metaStr, type Widget } from "./shared.ts";

function sliderBar(percent: number, width = 16): string {
  const clamped = Math.max(0, Math.min(100, percent));
  const filled = Math.round((clamped / 100) * width);
  let bar = "";
  for (let i = 0; i < width; i++) bar += i < filled ? "▓" : "░";
  return bar;
}

function renderSlider(mode: string | undefined, percent: number): string | null {
  if (mode === "short-bar") return sliderBar(percent, 16);
  return null;
}

export const ContextLengthWidget: Widget = {
  type: "context-length",
  displayName: "Context Length",
  description: "Shows the current context window size in tokens",
  category: "Context",
  defaultColor: "brightBlack",
  supportsRawValue: true,
  render(item, ctx) {
    if (ctx.isPreview) return formatRawOrLabeled(item.rawValue, "Ctx: ", "18.6k");
    const m = getContextWindowMetrics(ctx.data);
    const tokens = m.contextLengthTokens;
    if (tokens !== null) return formatRawOrLabeled(item.rawValue, "Ctx: ", formatTokens(tokens));
    const tm = getTokenMetrics(ctx);
    if (tm) return formatRawOrLabeled(item.rawValue, "Ctx: ", formatTokens(tm.contextLength));
    return null;
  },
};

export const ContextWindowWidget: Widget = {
  type: "context-window",
  displayName: "Context Window",
  description: "Shows the total context window size",
  category: "Context",
  defaultColor: "brightBlack",
  supportsRawValue: true,
  render(item, ctx) {
    if (ctx.isPreview) return formatRawOrLabeled(item.rawValue, "Win: ", "200k");
    const m = getContextWindowMetrics(ctx.data);
    const total = m.windowSize ?? getContextConfig(ctx.data).maxTokens;
    if (!total || total <= 0) return null;
    return formatRawOrLabeled(item.rawValue, "Win: ", formatTokens(total));
  },
};

export const ContextPercentageWidget: Widget = {
  type: "context-percentage",
  displayName: "Context %",
  description: "Shows percentage of context window used or remaining",
  category: "Context",
  defaultColor: "blue",
  supportsRawValue: true,
  render(item, ctx) {
    const inverse = flagOn(item, "inverse");
    const label = inverse ? "Ctx Left: " : "Ctx Used: ";
    const m = getContextWindowMetrics(ctx.data);
    let used: number | null = m.usedPercentage;
    if (used === null) {
      const tm = getTokenMetrics(ctx);
      if (tm) {
        const cfg = getContextConfig(ctx.data);
        used = Math.min(100, (tm.contextLength / cfg.maxTokens) * 100);
      }
    }
    if (used === null) return null;
    const shown = inverse ? 100 - used : used;
    const slider = renderSlider(metaStr(item, "slider"), shown);
    return formatRawOrLabeled(item.rawValue, label, slider ?? `${shown.toFixed(1)}%`);
  },
};

export const ContextPercentageUsableWidget: Widget = {
  type: "context-percentage-usable",
  displayName: "Context % (usable)",
  description: "Shows percentage of usable context window used or remaining (80% of max)",
  category: "Context",
  defaultColor: "green",
  supportsRawValue: true,
  render(item, ctx) {
    const inverse = flagOn(item, "inverse");
    const label = inverse ? "Ctx(u) Left: " : "Ctx(u) Used: ";
    const m = getContextWindowMetrics(ctx.data);
    const cfg = getContextConfig(ctx.data);
    let used: number | null = m.contextLengthTokens !== null ? Math.min(100, (m.contextLengthTokens / cfg.usableTokens) * 100) : null;
    if (used === null) {
      const tm = getTokenMetrics(ctx);
      if (tm) used = Math.min(100, (tm.contextLength / cfg.usableTokens) * 100);
    }
    if (used === null) return null;
    const shown = inverse ? 100 - used : used;
    const slider = renderSlider(metaStr(item, "slider"), shown);
    return formatRawOrLabeled(item.rawValue, label, slider ?? `${shown.toFixed(1)}%`);
  },
};

export const ContextBarWidget: Widget = {
  type: "context-bar",
  displayName: "Context Bar",
  description: "Shows context usage as a progress bar",
  category: "Context",
  defaultColor: "blue",
  supportsRawValue: true,
  render(item, ctx) {
    const mode = metaStr(item, "display") || "progress";
    const m = getContextWindowMetrics(ctx.data);
    const cfg = getContextConfig(ctx.data);
    let used = m.contextLengthTokens;
    if (used === null) {
      const tm = getTokenMetrics(ctx);
      if (tm) used = tm.contextLength;
    }
    if (used === null) return null;
    const total = m.windowSize ?? cfg.maxTokens;
    if (total <= 0) return null;
    const pct = clamp((used / total) * 100);
    const usedDisp = formatTokens(used, 0);
    const totalDisp = formatTokens(total, 0);
    if (mode === "slider" || mode === "slider-only") {
      const slider = sliderBar(pct, 16);
      const text = mode === "slider" ? `${slider} ${usedDisp}/${totalDisp} (${Math.round(pct)}%)` : slider;
      return formatRawOrLabeled(item.rawValue, "Context: ", text);
    }
    const width = mode === "progress" ? 32 : 16;
    const display = `${usageProgressBar(pct, width)} ${usedDisp}/${totalDisp} (${Math.round(pct)}%)`;
    return formatRawOrLabeled(item.rawValue, "Context: ", display);
  },
};

function usageProgressBar(percent: number, width = 15): string {
  const filled = Math.round((percent / 100) * width);
  return "[" + "█".repeat(filled) + "░".repeat(width - filled) + "]";
}

export const CompactionCounterWidget: Widget = {
  type: "compaction-counter",
  displayName: "Compaction Counter",
  description: "Count of context compaction events in the session",
  category: "Context",
  defaultColor: "yellow",
  render(item, ctx) {
    const fh = ctx.data.freehand;
    const stats = {
      count: fh?.compactions ?? 0,
      byTrigger: { auto: fh?.compactionsAuto ?? 0, manual: fh?.compactionsManual ?? 0, unknown: 0 },
      tokensReclaimed: fh?.tokensReclaimed ?? 0,
    };
    if (ctx.isPreview) {
      stats.count = 2;
      stats.byTrigger = { auto: 1, manual: 1, unknown: 0 };
      stats.tokensReclaimed = 120000;
    }
    const metric = metaStr(item, "metric") || "count";
    if (flagOn(item, "hideZero") && stats.count === 0 && !ctx.isPreview) return null;
    if (metric !== "count") {
      const value =
        metric === "auto" ? stats.byTrigger.auto
        : metric === "manual" ? stats.byTrigger.manual
        : metric === "unknown" ? stats.byTrigger.unknown
        : metric === "reclaimed" ? stats.tokensReclaimed
        : stats.count;
      if (value === 0 && flagOn(item, "hideZero") && !ctx.isPreview) return null;
      return metric === "reclaimed" ? formatTokens(value) : String(value);
    }
    return formatStats(stats, item);
  },
};
