// Widget interface and small helpers shared across widget categories.

import type { RenderContext, Settings, WidgetItem } from "../types.ts";

export interface Widget {
  type: string;
  displayName: string;
  description: string;
  category: string;
  defaultColor: string;
  supportsRawValue?: boolean;
  render(item: WidgetItem, context: RenderContext, settings: Settings): string | null;
}

export function flagOn(item: WidgetItem, key: string): boolean {
  return item.metadata?.[key] === "true";
}

export function metaStr(item: WidgetItem, key: string): string | undefined {
  const v = item.metadata?.[key];
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

export function rawOrLabeled(item: WidgetItem, label: string, value: string): string {
  return item.rawValue ? value : `${label}${value}`;
}
