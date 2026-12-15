// Context usage percentage shared by the renderer (compact threshold) and widgets.

import { getContextWindowMetrics, getContextConfig, getTokenMetrics } from "./metrics.ts";
import type { RenderContext } from "./types.ts";

export function calculateContextPercentage(context: RenderContext): number {
  const m = getContextWindowMetrics(context.data);
  if (m.usedPercentage !== null) return m.usedPercentage;
  const tm = getTokenMetrics(context);
  if (!tm) return 0;
  const cfg = getContextConfig(context.data);
  return Math.min(100, (tm.contextLength / cfg.maxTokens) * 100);
}
