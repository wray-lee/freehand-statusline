// Derived metrics from a StatusData payload: context window, cache tokens, session totals.

import { formatTokens } from "./format.ts";
import type { RenderContext, StatusData } from "./types.ts";

export interface ContextWindowMetrics {
  windowSize: number | null;
  usedTokens: number | null;
  contextLengthTokens: number | null;
  usedPercentage: number | null;
  remainingPercentage: number | null;
  totalInputTokens: number | null;
  totalOutputTokens: number | null;
  cachedTokens: number | null;
  totalTokens: number | null;
}

export interface TokenMetrics {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  totalTokens: number;
  contextLength: number;
}

const DEFAULT_WINDOW = 200000;

function toNumber(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

export function getContextWindowMetrics(data: StatusData | undefined): ContextWindowMetrics {
  const cw = data?.context_window;
  const empty: ContextWindowMetrics = {
    windowSize: null,
    usedTokens: null,
    contextLengthTokens: null,
    usedPercentage: null,
    remainingPercentage: null,
    totalInputTokens: null,
    totalOutputTokens: null,
    cachedTokens: null,
    totalTokens: null,
  };
  if (!cw) return empty;
  const rawWindow = toNumber(cw.context_window_size);
  const windowSize = rawWindow !== null && rawWindow > 0 ? rawWindow : null;
  const totalInputTokens = toNumber(cw.total_input_tokens);
  const totalOutputTokens = toNumber(cw.total_output_tokens);

  let currentUsageTotal: number | null = null;
  let contextLengthTokens: number | null = null;
  let cachedTokens: number | null = null;
  if (typeof cw.current_usage === "number") {
    currentUsageTotal = toNumber(cw.current_usage);
    contextLengthTokens = currentUsageTotal;
  } else if (cw.current_usage && typeof cw.current_usage === "object") {
    const u = cw.current_usage;
    const input = toNumber(u.input_tokens) ?? 0;
    const output = toNumber(u.output_tokens) ?? 0;
    const creation = toNumber(u.cache_creation_input_tokens) ?? 0;
    const read = toNumber(u.cache_read_input_tokens) ?? 0;
    currentUsageTotal = input + output + creation + read;
    contextLengthTokens = input + creation + read;
    cachedTokens = creation + read;
  }

  const rawUsedPct = toNumber(cw.used_percentage);
  const rawRemainingPct = toNumber(cw.remaining_percentage);
  const usedFromPct = rawUsedPct !== null && windowSize !== null ? (rawUsedPct / 100) * windowSize : null;
  const usedTokens = currentUsageTotal ?? usedFromPct;
  const usedPercentage =
    rawUsedPct !== null
      ? clamp(rawUsedPct)
      : usedTokens !== null && windowSize !== null && windowSize > 0
        ? clamp((usedTokens / windowSize) * 100)
        : null;
  const remainingPercentage =
    rawRemainingPct !== null ? clamp(rawRemainingPct) : usedPercentage !== null ? 100 - usedPercentage : null;
  const totalTokens =
    currentUsageTotal ??
    (totalInputTokens !== null && totalOutputTokens !== null ? totalInputTokens + totalOutputTokens : null);

  return {
    windowSize,
    usedTokens,
    contextLengthTokens: contextLengthTokens ?? usedTokens,
    usedPercentage,
    remainingPercentage,
    totalInputTokens,
    totalOutputTokens,
    cachedTokens,
    totalTokens,
  };
}

export function clamp(v: number): number {
  return Math.max(0, Math.min(100, v));
}

export function getModelIdentifier(data: StatusData | undefined): string | undefined {
  const m = data?.model;
  if (typeof m === "string") return m.trim() || undefined;
  if (!m) return undefined;
  const id = m.id?.trim();
  const display = m.display_name?.trim();
  if (id && display) return `${id} ${display}`;
  return id || display || undefined;
}

export function getModelDisplayName(data: StatusData | undefined): string | undefined {
  const m = data?.model;
  if (typeof m === "string") return m.trim() || undefined;
  if (!m) return undefined;
  return (m.display_name || m.id || "").trim() || undefined;
}

export function parseWindowFromModel(modelId: string | undefined): number | null {
  if (!modelId) return null;
  const delimited = /(?:\(|\[)\s*(\d+(?:[,_]\d+)*(?:\.\d+)?)\s*([km])\s*(?:\)|\])/i.exec(modelId);
  if (delimited) {
    const value = Number.parseFloat(delimited[1]!.replace(/[,_]/g, ""));
    if (Number.isFinite(value) && value > 0) return Math.round(value * (delimited[2]!.toLowerCase() === "m" ? 1e6 : 1000));
  }
  const match = /\b(\d+(?:[,_]\d+)*(?:\.\d+)?)\s*([km])(?:\s*(?:token\s*)?context)?\b/i.exec(modelId);
  if (!match) return null;
  const value = Number.parseFloat(match[1]!.replace(/[,_]/g, ""));
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * (match[2]!.toLowerCase() === "m" ? 1e6 : 1000));
}

export function fallbackContextWindow(): number {
  const env = process.env.FREEHAND_STATUSLINE_CONTEXT_SIZE_FALLBACK;
  if (env) {
    const n = Number(env);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return DEFAULT_WINDOW;
}

export function getContextConfig(data: StatusData | undefined): { maxTokens: number; usableTokens: number } {
  const metrics = getContextWindowMetrics(data);
  let maxTokens = metrics.windowSize;
  if (maxTokens === null) {
    maxTokens = parseWindowFromModel(getModelIdentifier(data)) ?? fallbackContextWindow();
  }
  return { maxTokens, usableTokens: Math.floor(maxTokens * 0.8) };
}

export function getTokenMetrics(context: RenderContext): TokenMetrics | null {
  const data = context.data;
  const cw = data.context_window;
  if (!cw) return null;
  const metrics = getContextWindowMetrics(data);
  const fh = data.freehand;
  const extra = fh as unknown as Record<string, unknown> | undefined;
  // Session totals come from freehand meta when available (cw only carries current usage).
  const inputTotal = metrics.totalInputTokens ?? (typeof extra?.sessionInputTokens === "number" ? (extra.sessionInputTokens as number) : 0);
  const outputTotal = metrics.totalOutputTokens ?? 0;
  const cachedSession = typeof extra?.cachedSessionTokens === "number" ? (extra.cachedSessionTokens as number) : 0;
  return {
    inputTokens: inputTotal,
    outputTokens: outputTotal,
    cachedTokens: cachedSession || (metrics.cachedTokens ?? 0),
    cacheReadTokens: typeof extra?.cachedSessionTokens === "number" ? (extra.cachedSessionTokens as number) : (metrics.cachedTokens ?? 0),
    cacheCreationTokens: typeof extra?.cacheWriteSessionTokens === "number" ? (extra.cacheWriteSessionTokens as number) : 0,
    totalTokens: inputTotal + outputTotal,
    contextLength: metrics.contextLengthTokens ?? 0,
  };
}

export function getCacheTokens(context: RenderContext, sessionScope: boolean): { read: number; creation: number; input: number } | null {
  const fh = context.data.freehand;
  if (sessionScope) {
    const metrics = getContextWindowMetrics(context.data);
    return {
      read: fh?.cachedSessionTokens ?? 0,
      creation: fh?.cacheWriteSessionTokens ?? 0,
      input: Math.max(0, (metrics.totalInputTokens ?? 0) - (fh?.cachedSessionTokens ?? 0)),
    };
  }
  const u = context.data.context_window?.current_usage;
  if (!u || typeof u !== "object") return null;
  return {
    read: u.cache_read_input_tokens ?? 0,
    creation: u.cache_creation_input_tokens ?? 0,
    input: u.input_tokens ?? 0,
  };
}

/** Cache hit rate as a percentage. Freehand counts uncached input too, so the denominator includes it. */
export function getCacheHitRate(tokens: { read: number; creation: number; input: number } | null): number | null {
  if (!tokens) return null;
  // Same as ccstatusline: hit rate is cache reads vs cache writes only, not including uncached input.
  const denom = tokens.read + tokens.creation;
  return denom > 0 ? (tokens.read / denom) * 100 : null;
}

export function getCacheReadPercentage(tokens: { read: number; creation: number; input: number } | null): number | null {
  if (!tokens) return null;
  const denom = tokens.input + tokens.read + tokens.creation;
  return denom > 0 ? (tokens.read / denom) * 100 : null;
}

export function getCacheWritePercentage(tokens: { read: number; creation: number; input: number } | null): number | null {
  if (!tokens) return null;
  const denom = tokens.input + tokens.read + tokens.creation;
  return denom > 0 ? (tokens.creation / denom) * 100 : null;
}

export function formatTokensWithPercentage(count: number, pct: number | null): string {
  const t = formatTokens(count);
  return pct === null ? t : `${t} (${pct.toFixed(1)}%)`;
}

export function resolveEffort(data: StatusData | undefined): string | null {
  const level = data?.effort?.level;
  if (!level) return null;
  return String(level);
}

export function formatEffort(effort: string | null): string {
  if (!effort) return "default";
  const known = ["none", "low", "medium", "high", "xhigh", "max"];
  return known.includes(effort) ? effort : `${effort}?`;
}
