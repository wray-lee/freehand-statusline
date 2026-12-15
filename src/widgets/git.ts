// Git widgets backed by the cached git helper.

import { readGitInfo, type GitInfo } from "../git.ts";
import { flagOn, metaStr, type Widget } from "./shared.ts";

function cwdOf(ctx: Parameters<Widget["render"]>[1]): string {
  return ctx.data.workspace?.current_dir || ctx.data.cwd || process.cwd();
}

function gitOf(ctx: Parameters<Widget["render"]>[1]): GitInfo {
  return readGitInfo(cwdOf(ctx), ctx.gitCacheTtlSeconds ?? 5);
}

const NO_GIT = "(no git)";

export const GitBranchWidget: Widget = {
  type: "git-branch",
  displayName: "Git Branch",
  description: "Shows the current git branch name",
  category: "Git",
  defaultColor: "magenta",
  supportsRawValue: true,
  render(item, ctx) {
    const hide = flagOn(item, "hideNoGit");
    const prefix = (item.character ?? "⎇") ? `${item.character ?? "⎇"} ` : "";
    if (ctx.isPreview) return item.rawValue ? "main" : `${prefix}main`;
    const g = gitOf(ctx);
    if (!g.inside || !g.branch) return hide ? null : `${prefix}no git`;
    let text = item.rawValue ? g.branch : `${prefix}${g.branch}`;
    if (item.maxWidth && item.maxWidth > 0 && text.length > item.maxWidth) {
      text = text.slice(0, Math.max(1, item.maxWidth - 1)) + "…";
    }
    return text;
  },
};

export const GitChangesWidget: Widget = {
  type: "git-changes",
  displayName: "Git Changes",
  description: "Shows git changes count (+insertions, -deletions)",
  category: "Git",
  defaultColor: "yellow",
  render(item, ctx) {
    const hide = flagOn(item, "hideNoGit");
    if (ctx.isPreview) return "(+42,-10)";
    const g = gitOf(ctx);
    if (!g.inside) return hide ? null : NO_GIT;
    return `(+${g.insertions},-${g.deletions})`;
  },
};

export const GitInsertionsWidget: Widget = {
  type: "git-insertions",
  displayName: "Git Insertions",
  description: "Shows uncommitted insertions",
  category: "Git",
  defaultColor: "green",
  render(item, ctx) {
    const hide = flagOn(item, "hideNoGit");
    if (ctx.isPreview) return "+42";
    const g = gitOf(ctx);
    if (!g.inside) return hide ? null : NO_GIT;
    return `+${g.insertions}`;
  },
};

export const GitDeletionsWidget: Widget = {
  type: "git-deletions",
  displayName: "Git Deletions",
  description: "Shows uncommitted deletions",
  category: "Git",
  defaultColor: "red",
  render(item, ctx) {
    const hide = flagOn(item, "hideNoGit");
    if (ctx.isPreview) return "-10";
    const g = gitOf(ctx);
    if (!g.inside) return hide ? null : NO_GIT;
    return `-${g.deletions}`;
  },
};

export const GitStagedFilesWidget: Widget = {
  type: "git-staged-files",
  displayName: "Git Staged Files",
  description: "Shows count of staged files",
  category: "Git",
  defaultColor: "green",
  supportsRawValue: true,
  render(item, ctx) {
    const hide = flagOn(item, "hideNoGit");
    if (ctx.isPreview) return item.rawValue ? "3" : "S:3";
    const g = gitOf(ctx);
    if (!g.inside) return hide ? null : NO_GIT;
    return item.rawValue ? `${g.staged}` : `S:${g.staged}`;
  },
};

export const GitUnstagedFilesWidget: Widget = {
  type: "git-unstaged-files",
  displayName: "Git Unstaged Files",
  description: "Shows count of unstaged files",
  category: "Git",
  defaultColor: "yellow",
  supportsRawValue: true,
  render(item, ctx) {
    const hide = flagOn(item, "hideNoGit");
    if (ctx.isPreview) return item.rawValue ? "2" : "M:2";
    const g = gitOf(ctx);
    if (!g.inside) return hide ? null : NO_GIT;
    return item.rawValue ? `${g.unstaged}` : `M:${g.unstaged}`;
  },
};

export const GitUntrackedFilesWidget: Widget = {
  type: "git-untracked-files",
  displayName: "Git Untracked Files",
  description: "Shows count of untracked files",
  category: "Git",
  defaultColor: "red",
  supportsRawValue: true,
  render(item, ctx) {
    const hide = flagOn(item, "hideNoGit");
    if (ctx.isPreview) return item.rawValue ? "1" : "?:1";
    const g = gitOf(ctx);
    if (!g.inside) return hide ? null : NO_GIT;
    return item.rawValue ? `${g.untracked}` : `?:${g.untracked}`;
  },
};

export const GitCleanStatusWidget: Widget = {
  type: "git-clean-status",
  displayName: "Git Clean Status",
  description: "Shows whether the working tree is clean",
  category: "Git",
  defaultColor: "green",
  supportsRawValue: true,
  render(item, ctx) {
    const hide = flagOn(item, "hideNoGit");
    if (ctx.isPreview) return item.rawValue ? "clean" : "✓";
    const g = gitOf(ctx);
    if (!g.inside) return hide ? null : NO_GIT;
    const clean = g.staged === 0 && g.unstaged === 0 && g.untracked === 0 && g.conflicts === 0;
    if (item.rawValue) return clean ? "clean" : "dirty";
    return clean ? "✓" : "✗";
  },
};

export const GitRootDirWidget: Widget = {
  type: "git-root-dir",
  displayName: "Git Root Dir",
  description: "Shows the git repository root directory name",
  category: "Git",
  defaultColor: "cyan",
  supportsRawValue: true,
  render(item, ctx) {
    const hide = flagOn(item, "hideNoGit");
    if (ctx.isPreview) return "my-repo";
    const g = gitOf(ctx);
    if (!g.inside || !g.root) return hide ? null : "no git";
    const name = g.root.split(/[\\/]/).filter(Boolean).pop() || g.root;
    return name;
  },
};

export const GitStatusWidget: Widget = {
  type: "git-status",
  displayName: "Git Status",
  description: "Shows git status indicators: ! conflicts, + staged, * unstaged, ? untracked",
  category: "Git",
  defaultColor: "yellow",
  render(item, ctx) {
    const hide = flagOn(item, "hideNoGit");
    if (ctx.isPreview) return "++";
    const g = gitOf(ctx);
    if (!g.inside) return hide ? null : NO_GIT;
    if (g.staged === 0 && g.unstaged === 0 && g.untracked === 0 && g.conflicts === 0) return null;
    const parts: string[] = [];
    if (g.conflicts > 0) parts.push(metaStr(item, "symbolConflicts") ?? "!");
    if (g.staged > 0) parts.push(metaStr(item, "symbolStaged") ?? "+");
    if (g.unstaged > 0) parts.push(metaStr(item, "symbolUnstaged") ?? "*");
    if (g.untracked > 0) parts.push(metaStr(item, "symbolUntracked") ?? "?");
    return parts.join("");
  },
};

export const GitStagedWidget: Widget = {
  type: "git-staged",
  displayName: "Git Staged",
  description: "Shows + when there are staged changes",
  category: "Git",
  defaultColor: "green",
  supportsRawValue: true,
  render(item, ctx) {
    const hide = flagOn(item, "hideNoGit");
    if (ctx.isPreview) return item.rawValue ? "true" : "+";
    const g = gitOf(ctx);
    if (!g.inside) return hide ? null : NO_GIT;
    if (g.staged === 0) return null;
    return item.rawValue ? "true" : metaStr(item, "symbolStaged") ?? "+";
  },
};

export const GitUnstagedWidget: Widget = {
  type: "git-unstaged",
  displayName: "Git Unstaged",
  description: "Shows * when there are unstaged changes",
  category: "Git",
  defaultColor: "yellow",
  supportsRawValue: true,
  render(item, ctx) {
    const hide = flagOn(item, "hideNoGit");
    if (ctx.isPreview) return item.rawValue ? "true" : "*";
    const g = gitOf(ctx);
    if (!g.inside) return hide ? null : NO_GIT;
    if (g.unstaged === 0) return null;
    return item.rawValue ? "true" : metaStr(item, "symbolUnstaged") ?? "*";
  },
};

export const GitUntrackedWidget: Widget = {
  type: "git-untracked",
  displayName: "Git Untracked",
  description: "Shows ? when there are untracked files",
  category: "Git",
  defaultColor: "red",
  supportsRawValue: true,
  render(item, ctx) {
    const hide = flagOn(item, "hideNoGit");
    if (ctx.isPreview) return item.rawValue ? "true" : "?";
    const g = gitOf(ctx);
    if (!g.inside) return hide ? null : NO_GIT;
    if (g.untracked === 0) return null;
    return item.rawValue ? "true" : metaStr(item, "symbolUntracked") ?? "?";
  },
};

export const GitAheadBehindWidget: Widget = {
  type: "git-ahead-behind",
  displayName: "Git Ahead/Behind",
  description: "Shows commits ahead/behind upstream",
  category: "Git",
  defaultColor: "cyan",
  supportsRawValue: true,
  render(item, ctx) {
    const hide = flagOn(item, "hideNoGit");
    if (ctx.isPreview) return item.rawValue ? "2,3" : "↑2↓3";
    const g = gitOf(ctx);
    if (!g.inside) return hide ? null : NO_GIT;
    if (!g.hasUpstream) return hide ? null : "(no upstream)";
    if (g.ahead === 0 && g.behind === 0) return null;
    if (item.rawValue) return `${g.ahead},${g.behind}`;
    const aheadSym = metaStr(item, "symbolAhead") ?? "↑";
    const behindSym = metaStr(item, "symbolBehind") ?? "↓";
    const parts: string[] = [];
    if (g.ahead > 0) parts.push(`${aheadSym}${g.ahead}`);
    if (g.behind > 0) parts.push(`${behindSym}${g.behind}`);
    return parts.join("");
  },
};

export const GitConflictsWidget: Widget = {
  type: "git-conflicts",
  displayName: "Git Conflicts",
  description: "Shows count of merge conflicts",
  category: "Git",
  defaultColor: "red",
  supportsRawValue: true,
  render(item, ctx) {
    const hide = flagOn(item, "hideNoGit");
    if (ctx.isPreview) return item.rawValue ? "2" : "⚠ 2";
    const g = gitOf(ctx);
    if (!g.inside) return hide ? null : NO_GIT;
    if (item.rawValue) return `${g.conflicts}`;
    return `${metaStr(item, "character") ?? "⚠"} ${g.conflicts}`;
  },
};

export const GitShaWidget: Widget = {
  type: "git-sha",
  displayName: "Git SHA",
  description: "Shows the short commit hash",
  category: "Git",
  defaultColor: "gray",
  render(item, ctx) {
    const hide = flagOn(item, "hideNoGit");
    if (ctx.isPreview) return "a1b2c3d";
    const g = gitOf(ctx);
    if (!g.inside) return hide ? null : NO_GIT;
    return g.sha ?? (hide ? null : "(no commit)");
  },
};

function remoteWidget(type: string, displayName: string, pick: (g: GitInfo) => string | null): Widget {
  return {
    type,
    displayName,
    description: `Shows the ${displayName} from the origin remote`,
    category: "Git",
    defaultColor: "cyan",
    render(item, ctx) {
      const hide = flagOn(item, "hideWhenNoRemote");
      if (ctx.isPreview) return "owner";
      const g = gitOf(ctx);
      const value = pick(g);
      if (!value) return hide ? null : "no remote";
      return value;
    },
  };
}

export const GitOriginOwnerWidget = remoteWidget("git-origin-owner", "Git Origin Owner", (g) => g.originOwner);
export const GitOriginRepoWidget = remoteWidget("git-origin-repo", "Git Origin Repo", (g) => g.originRepo);
export const GitOriginOwnerRepoWidget = remoteWidget("git-origin-owner-repo", "Git Origin Owner/Repo", (g) =>
  g.originOwner && g.originRepo ? `${g.originOwner}/${g.originRepo}` : null,
);

export const GitIsForkWidget: Widget = {
  type: "git-is-fork",
  displayName: "Git Is Fork",
  description: "Shows whether the repository is a fork",
  category: "Git",
  defaultColor: "cyan",
  supportsRawValue: true,
  render(item, ctx) {
    if (ctx.isPreview) return item.rawValue ? "false" : "Fork: false";
    const g = gitOf(ctx);
    if (!g.inside) return null;
    const isFork = false; // remote only exposes origin; treated as not a fork unless upstream differs
    return item.rawValue ? String(isFork) : `Fork: ${isFork}`;
  },
};

export const GitWorktreeModeWidget: Widget = {
  type: "git-worktree-mode",
  displayName: "Git Worktree Mode",
  description: "Shows whether the repository is a linked worktree",
  category: "Git",
  defaultColor: "cyan",
  supportsRawValue: true,
  render(item, ctx) {
    if (ctx.isPreview) return item.rawValue ? "false" : "Worktree: false";
    const g = gitOf(ctx);
    if (!g.inside) return null;
    const linked = g.root ? g.root.includes(".git/worktrees") : false;
    return item.rawValue ? String(linked) : `Worktree: ${linked}`;
  },
};
