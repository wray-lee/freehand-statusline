// Small formatting helpers shared by widgets.

export function formatTokens(count: number, decimals = 1): string {
  if (!Number.isFinite(count)) return "0";
  if (count >= 1e6 - 5 / 10 ** decimals) return `${(count / 1e6).toFixed(1)}M`;
  if (count >= 1000) return `${(count / 1000).toFixed(decimals)}k`;
  return Math.round(count).toString();
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.round(bytes || 0)}B`;
  const units = ["K", "M", "G", "T"];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value.toFixed(1)}${units[i]}`;
}

export function formatDurationFromMs(ms: number): string {
  const totalMinutes = Math.floor(ms / 60000);
  if (totalMinutes < 1) return "<1m";
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}hr`;
  return `${hours}hr ${minutes}m`;
}

export function formatDurationCompact(ms: number): string {
  const totalMinutes = Math.floor(ms / 60000);
  if (totalMinutes < 1) return "<1m";
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h${minutes}m`;
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
}

export function formatPercent(value: number, digits = 1): string {
  return `${value.toFixed(digits)}%`;
}

export function formatCost(usd: number): string {
  if (usd >= 1) return `$${usd.toFixed(2)}`;
  if (usd >= 0.01) return `$${usd.toFixed(2)}`;
  if (usd === 0) return "$0.00";
  return `$${usd.toFixed(3)}`;
}

export function formatRawOrLabeled(raw: boolean | undefined, label: string, value: string): string {
  return raw ? value : `${label}${value}`;
}

export function formatSymbolPrefix(item: { character?: string }, defaultSymbol: string): string {
  const symbol = item.character ?? defaultSymbol;
  return symbol.length > 0 ? `${symbol} ` : "";
}

export function formatSeparator(sep: string): string {
  if (sep === "|") return " | ";
  if (sep === " ") return " ";
  if (sep === ",") return ", ";
  if (sep === "-") return " - ";
  return sep;
}
