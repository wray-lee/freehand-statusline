// Formatting for the compaction counter widget.

import { formatTokens } from "../format.ts";
import type { WidgetItem } from "../types.ts";
import { flagOn, metaStr } from "../widgets/shared.ts";

export interface CompactionStats {
  count: number;
  byTrigger: { auto: number; manual: number; unknown: number };
  tokensReclaimed: number;
}

const ICON = "↻";
const NERD_ICON = "\uf021";

export function formatCount(count: number, format: string, icon: string): string {
  switch (format) {
    case "icon-space-number":
      return `${icon} ${count}`;
    case "text-and-number":
      return `Compactions: ${count}`;
    default:
      return String(count);
  }
}

export function formatStats(data: CompactionStats, item: WidgetItem): string {
  const icon = flagOn(item, "nerdFont") ? NERD_ICON : item.character ?? ICON;
  const format = metaStr(item, "format") || "icon-space-number";
  let out = formatCount(data.count, format, icon);
  if (flagOn(item, "showTriggers")) {
    const parts: string[] = [];
    if (data.byTrigger.auto > 0) parts.push(`auto ${data.byTrigger.auto}`);
    if (data.byTrigger.manual > 0) parts.push(`manual ${data.byTrigger.manual}`);
    if (data.byTrigger.unknown > 0) parts.push(`? ${data.byTrigger.unknown}`);
    if (parts.length > 0) out += ` (${parts.join(", ")})`;
  }
  if (flagOn(item, "showReclaimed") && data.tokensReclaimed > 0) {
    out += ` ↓${formatTokens(data.tokensReclaimed)}`;
  }
  return out;
}
