// Session widgets: clock, cost, sandbox-like status.

import { formatDurationFromMs, formatDurationCompact, formatCost } from "../format.ts";
import { flagOn, type Widget } from "./shared.ts";

function durationMs(ctx: Parameters<Widget["render"]>[1]): number {
  const c = ctx.data.cost?.total_duration_ms;
  if (typeof c === "number" && Number.isFinite(c) && c >= 0) return c;
  const fh = ctx.data.freehand;
  return (fh?.elapsedS ?? 0) * 1000;
}

export const SessionClockWidget: Widget = {
  type: "session-clock",
  displayName: "Session Clock",
  description: "Shows elapsed time since the session started",
  category: "Session",
  defaultColor: "yellow",
  supportsRawValue: true,
  render(item, ctx) {
    if (ctx.isPreview) return item.rawValue ? "2hr 15m" : "Session: 2hr 15m";
    const ms = durationMs(ctx);
    const formatted = flagOn(item, "compact") ? formatDurationCompact(ms) : formatDurationFromMs(ms);
    return item.rawValue ? formatted : `Session: ${formatted}`;
  },
};

export const SessionCostWidget: Widget = {
  type: "session-cost",
  displayName: "Session Cost",
  description: "Shows the total session cost in USD",
  category: "Session",
  defaultColor: "green",
  supportsRawValue: true,
  render(item, ctx) {
    if (ctx.isPreview) return item.rawValue ? "$2.45" : "Cost: $2.45";
    const total = ctx.data.cost?.total_cost_usd;
    const fh = ctx.data.freehand;
    if (total === undefined || fh?.costKnown === false) return null;
    const formatted = formatCost(total);
    return item.rawValue ? formatted : `Cost: ${formatted}`;
  },
};

export const SessionStatusWidget: Widget = {
  type: "session-status",
  displayName: "Session Status",
  description: "Shows the Freehand session status",
  category: "Session",
  defaultColor: "green",
  supportsRawValue: true,
  render(item, ctx) {
    const status = ctx.data.freehand?.status || "idle";
    const icon = status === "replied" || status === "done" || status === "idle" ? "●" : status === "running" ? "◐" : "✗";
    return item.rawValue ? status : `${icon} ${status}`;
  },
};
