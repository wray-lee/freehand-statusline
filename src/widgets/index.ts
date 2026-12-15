// Registry of all available widgets.

import type { Widget } from "./shared.ts";
import * as core from "./core.ts";
import * as context from "./context.ts";
import * as tokens from "./tokens.ts";
import * as session from "./session.ts";
import * as git from "./git.ts";
import * as env from "./env.ts";

export const ALL_WIDGETS: Widget[] = [
  core.ModelWidget,
  core.ThinkingEffortWidget,
  core.SandboxStatusWidget,
  core.OutputStyleWidget,
  core.FreehandStatusWidget,
  core.FreehandProviderWidget,
  core.FreehandSessionWidget,
  core.FreehandTurnsWidget,
  core.FreehandToolsWidget,
  core.SessionNameWidget,
  core.VersionWidget,
  core.FreehandLastToolWidget,
  core.FreehandSpeedWidget,
  core.FreehandTokensTotalWidget,
  core.CustomTextWidget,
  core.CustomSymbolWidget,
  core.CustomCommandWidget,
  core.LinkWidget,
  context.ContextLengthWidget,
  context.ContextWindowWidget,
  context.ContextPercentageWidget,
  context.ContextPercentageUsableWidget,
  context.ContextBarWidget,
  context.CompactionCounterWidget,
  tokens.TokensInputWidget,
  tokens.TokensOutputWidget,
  tokens.TokensCachedWidget,
  tokens.TokensTotalWidget,
  tokens.CacheHitRateWidget,
  tokens.CacheReadWidget,
  tokens.CacheWriteWidget,
  tokens.SpeedOutputWidget,
  tokens.SpeedInputWidget,
  tokens.SpeedTotalWidget,
  session.SessionClockWidget,
  session.SessionCostWidget,
  session.SessionStatusWidget,
  git.GitBranchWidget,
  git.GitChangesWidget,
  git.GitInsertionsWidget,
  git.GitDeletionsWidget,
  git.GitStagedFilesWidget,
  git.GitUnstagedFilesWidget,
  git.GitUntrackedFilesWidget,
  git.GitCleanStatusWidget,
  git.GitRootDirWidget,
  git.GitStatusWidget,
  git.GitStagedWidget,
  git.GitUnstagedWidget,
  git.GitUntrackedWidget,
  git.GitAheadBehindWidget,
  git.GitConflictsWidget,
  git.GitShaWidget,
  git.GitOriginOwnerWidget,
  git.GitOriginRepoWidget,
  git.GitOriginOwnerRepoWidget,
  git.GitIsForkWidget,
  git.GitWorktreeModeWidget,
  env.CurrentWorkingDirWidget,
  env.TerminalWidthWidget,
  env.FreeMemoryWidget,
  env.HostnameWidget,
  env.ShellWidget,
  core.SeparatorWidget,
  core.FlexSeparatorWidget,
];

export const WIDGET_BY_TYPE: Map<string, Widget> = new Map(ALL_WIDGETS.map((w) => [w.type, w]));

// Legacy aliases used by older ccstatusline configs.
const ALIASES: Record<string, string> = {
  "freehand-info": "freehand-session",
  "freehand-turns": "freehand-turns",
  "session-id": "freehand-session",
  "thinking": "thinking-effort",
  "context": "context-length",
  "cwd": "current-working-dir",
  "git-branch-name": "git-branch",
  // ccstatusline session id widget: Freehand's own session id is the equivalent.
  "claude-session-id": "freehand-session",
};

export function resolveWidgetType(type: string): string {
  return ALIASES[type] ?? type;
}

export function getWidget(type: string): Widget | null {
  return WIDGET_BY_TYPE.get(resolveWidgetType(type)) ?? null;
}

export function widgetTypes(): string[] {
  return ALL_WIDGETS.map((w) => w.type);
}

export type { Widget };
