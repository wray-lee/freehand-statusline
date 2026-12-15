// Token and cache widgets.

import { formatTokens } from "../format.ts";
import { getContextWindowMetrics, getTokenMetrics, getCacheTokens, getCacheHitRate, getCacheReadPercentage, getCacheWritePercentage, formatTokensWithPercentage } from "../metrics.ts";
import { flagOn, metaStr, type Widget } from "./shared.ts";

function metric(ctx: Parameters<Widget["render"]>[1]) {
  const m = getContextWindowMetrics(ctx.data);
  const cw = ctx.data.context_window;
  const fh = ctx.data.freehand;
  return {
    input: m.totalInputTokens ?? fh?.sessionInputTokens ?? 0,
    output: m.totalOutputTokens ?? fh?.sessionOutputTokens ?? 0,
    cached: fh?.cachedSessionTokens ?? m.cachedTokens ?? 0,
    total: (m.totalInputTokens ?? fh?.sessionInputTokens ?? 0) + (m.totalOutputTokens ?? fh?.sessionOutputTokens ?? 0),
    hasInput: m.totalInputTokens !== null || fh !== undefined,
    hasOutput: m.totalOutputTokens !== null || fh !== undefined,
    hasCached: cw !== undefined || fh !== undefined,
    cw,
  };
}

export const TokensInputWidget: Widget = {
  type: "tokens-input",
  displayName: "Tokens Input",
  description: "Shows input token count for the current session",
  category: "Tokens",
  defaultColor: "blue",
  supportsRawValue: true,
  render(item, ctx) {
    if (ctx.isPreview) return item.rawValue ? "15.2k" : "In: 15.2k";
    const x = metric(ctx);
    if (!x.hasInput) return null;
    return item.rawValue ? formatTokens(x.input) : `In: ${formatTokens(x.input)}`;
  },
};

export const TokensOutputWidget: Widget = {
  type: "tokens-output",
  displayName: "Tokens Output",
  description: "Shows output token count for the current session",
  category: "Tokens",
  defaultColor: "white",
  supportsRawValue: true,
  render(item, ctx) {
    if (ctx.isPreview) return item.rawValue ? "3.4k" : "Out: 3.4k";
    const x = metric(ctx);
    if (!x.hasOutput) return null;
    return item.rawValue ? formatTokens(x.output) : `Out: ${formatTokens(x.output)}`;
  },
};

export const TokensCachedWidget: Widget = {
  type: "tokens-cached",
  displayName: "Tokens Cached",
  description: "Shows cached token count for the current session",
  category: "Tokens",
  defaultColor: "cyan",
  supportsRawValue: true,
  render(item, ctx) {
    if (ctx.isPreview) return item.rawValue ? "12k" : "Cached: 12k";
    const x = metric(ctx);
    if (!x.hasCached) return null;
    return item.rawValue ? formatTokens(x.cached) : `Cached: ${formatTokens(x.cached)}`;
  },
};

export const TokensTotalWidget: Widget = {
  type: "tokens-total",
  displayName: "Tokens Total",
  description: "Shows total token count (input + output) for the current session",
  category: "Tokens",
  defaultColor: "cyan",
  supportsRawValue: true,
  render(item, ctx) {
    if (ctx.isPreview) return item.rawValue ? "30.6k" : "Total: 30.6k";
    const tm = getTokenMetrics(ctx);
    if (tm && tm.totalTokens > 0) return item.rawValue ? formatTokens(tm.totalTokens) : `Total: ${formatTokens(tm.totalTokens)}`;
    const x = metric(ctx);
    if (x.total === 0) return null;
    return item.rawValue ? formatTokens(x.total) : `Total: ${formatTokens(x.total)}`;
  },
};

export const CacheHitRateWidget: Widget = {
  type: "cache-hit-rate",
  displayName: "Cache Hit Rate",
  description: "Shows prompt cache hit rate",
  category: "Cache",
  defaultColor: "green",
  supportsRawValue: true,
  render(item, ctx) {
    const hide = flagOn(item, "hideWhenEmpty");
    if (ctx.isPreview) return item.rawValue ? "87.0%" : "Cache Hit: 87.0%";
    const tokens = getCacheTokens(ctx, flagOn(item, "cacheScopeSession"));
    if (!tokens) return hide ? null : (item.rawValue ? "n/a" : "Cache Hit: n/a");
    const rate = getCacheHitRate(tokens);
    if (rate === null) return hide ? null : (item.rawValue ? "0.0%" : "Cache Hit: 0.0%");
    if (rate === 0 && hide) return null;
    const isSession = flagOn(item, "cacheScopeSession");
    const label = isSession ? "Cache Hit (session): " : "Cache Hit: ";
    return item.rawValue ? `${rate.toFixed(1)}%` : `${label}${rate.toFixed(1)}%`;
  },
};

export const CacheReadWidget: Widget = {
  type: "cache-read",
  displayName: "Cache Read",
  description: "Shows cache read tokens with context share",
  category: "Cache",
  defaultColor: "green",
  supportsRawValue: true,
  render(item, ctx) {
    const hide = flagOn(item, "hideWhenEmpty");
    if (ctx.isPreview) return item.rawValue ? "12k (64.0%)" : "Cache Read: 12k (64.0%)";
    const tokens = getCacheTokens(ctx, flagOn(item, "cacheScopeSession"));
    if (!tokens) return hide ? null : (item.rawValue ? "n/a" : "Cache Read: n/a");
    if (tokens.read === 0 && hide) return null;
    const value = formatTokensWithPercentage(tokens.read, getCacheReadPercentage(tokens));
    return item.rawValue ? value : `Cache Read: ${value}`;
  },
};

export const CacheWriteWidget: Widget = {
  type: "cache-write",
  displayName: "Cache Write",
  description: "Shows cache write tokens with context share",
  category: "Cache",
  defaultColor: "yellow",
  supportsRawValue: true,
  render(item, ctx) {
    const hide = flagOn(item, "hideWhenEmpty");
    if (ctx.isPreview) return item.rawValue ? "3k (16.0%)" : "Cache Write: 3k (16.0%)";
    const tokens = getCacheTokens(ctx, flagOn(item, "cacheScopeSession"));
    if (!tokens) return hide ? null : (item.rawValue ? "n/a" : "Cache Write: n/a");
    if (tokens.creation === 0 && hide) return null;
    const value = formatTokensWithPercentage(tokens.creation, getCacheWritePercentage(tokens));
    return item.rawValue ? value : `Cache Write: ${value}`;
  },
};

export const SpeedOutputWidget: Widget = {
  type: "output-speed",
  displayName: "Output Speed",
  description: "Shows output tokens per second of the last model call",
  category: "Tokens",
  defaultColor: "cyan",
  supportsRawValue: true,
  render(item, ctx) {
    if (ctx.isPreview) return item.rawValue ? "64 tok/s" : "Out: 64 tok/s";
    const fh = ctx.data.freehand;
    if (!fh || !fh.lastLatencyS) return null;
    return item.rawValue ? `${fh.outputSpeed.toFixed(0)} tok/s` : `Out: ${fh.outputSpeed.toFixed(0)} tok/s`;
  },
};

export const SpeedInputWidget: Widget = {
  type: "input-speed",
  displayName: "Input Speed",
  description: "Shows input tokens per second of the last model call",
  category: "Tokens",
  defaultColor: "cyan",
  supportsRawValue: true,
  render(item, ctx) {
    if (ctx.isPreview) return item.rawValue ? "8.3k tok/s" : "In: 8.3k tok/s";
    const fh = ctx.data.freehand;
    if (!fh || !fh.lastLatencyS) return null;
    const v = fh.inputSpeed >= 1000 ? `${(fh.inputSpeed / 1000).toFixed(1)}k tok/s` : `${fh.inputSpeed.toFixed(0)} tok/s`;
    return item.rawValue ? v : `In: ${v}`;
  },
};

export const SpeedTotalWidget: Widget = {
  type: "total-speed",
  displayName: "Total Speed",
  description: "Shows total tokens per second of the last model call",
  category: "Tokens",
  defaultColor: "cyan",
  supportsRawValue: true,
  render(item, ctx) {
    if (ctx.isPreview) return item.rawValue ? "8.4k tok/s" : "Total: 8.4k tok/s";
    const fh = ctx.data.freehand;
    if (!fh || !fh.lastLatencyS) return null;
    const v = fh.totalSpeed >= 1000 ? `${(fh.totalSpeed / 1000).toFixed(1)}k tok/s` : `${fh.totalSpeed.toFixed(0)} tok/s`;
    return item.rawValue ? v : `Total: ${v}`;
  },
};
