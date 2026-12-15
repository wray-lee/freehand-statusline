// Git queries for the git widgets. Results are cached briefly on disk and in memory so
// a busy status line does not spawn a process storm.

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

export interface GitInfo {
  inside: boolean;
  root: string | null;
  branch: string | null;
  sha: string | null;
  staged: number;
  unstaged: number;
  untracked: number;
  conflicts: number;
  insertions: number;
  deletions: number;
  ahead: number;
  behind: number;
  hasUpstream: boolean;
  remoteUrl: string | null;
  originOwner: string | null;
  originRepo: string | null;
}

const EMPTY: GitInfo = {
  inside: false,
  root: null,
  branch: null,
  sha: null,
  staged: 0,
  unstaged: 0,
  untracked: 0,
  conflicts: 0,
  insertions: 0,
  deletions: 0,
  ahead: 0,
  behind: 0,
  hasUpstream: false,
  remoteUrl: null,
  originOwner: null,
  originRepo: null,
};

function git(cwd: string, args: string[], timeout = 1000): string | null {
  try {
    return execFileSync("git", ["--no-optional-locks", ...args], {
      cwd,
      encoding: "utf-8",
      timeout,
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" },
    }).trimEnd();
  } catch {
    return null;
  }
}

function cacheRoot(): string {
  return path.join(os.homedir(), ".cache", "freehand-statusline", "git-cache");
}

function readCache(cwd: string, ttlSeconds: number): GitInfo | null {
  if (ttlSeconds <= 0) return null;
  try {
    const key = Buffer.from(cwd).toString("base64url").slice(0, 80);
    const file = path.join(cacheRoot(), `${key}.json`);
    const stat = fs.statSync(file);
    if (Date.now() - stat.mtimeMs > ttlSeconds * 1000) return null;
    // Invalidate when HEAD or index changed.
    for (const ref of [path.join(cwd, ".git", "HEAD"), path.join(cwd, ".git", "index")]) {
      try {
        if (fs.statSync(ref).mtimeMs > stat.mtimeMs) return null;
      } catch {
        // worktree or missing: keep the cached value
      }
    }
    return JSON.parse(fs.readFileSync(file, "utf-8")) as GitInfo;
  } catch {
    return null;
  }
}

function writeCache(cwd: string, info: GitInfo): void {
  try {
    const dir = cacheRoot();
    fs.mkdirSync(dir, { recursive: true });
    const key = Buffer.from(cwd).toString("base64url").slice(0, 80);
    fs.writeFileSync(path.join(dir, `${key}.json`), JSON.stringify(info), "utf-8");
  } catch {
    // cache is best effort
  }
}

function parseShortStat(stat: string | null): { insertions: number; deletions: number } {
  if (!stat) return { insertions: 0, deletions: 0 };
  const ins = /(\d+) insertion/.exec(stat);
  const del = /(\d+) deletion/.exec(stat);
  return { insertions: ins ? Number(ins[1]) : 0, deletions: del ? Number(del[1]) : 0 };
}

function parseRemote(url: string | null): { owner: string | null; repo: string | null } {
  if (!url) return { owner: null, repo: null };
  let u = url.trim().replace(/\.git$/, "");
  const scp = /^(?:[^@]+@)?([^:]+):(.+)$/.exec(u);
  if (scp && !u.includes("://")) {
    u = scp[2]!;
  }
  u = u.replace(/^[a-z]+:\/\/[^/]+\//i, "");
  const parts = u.split(/[\\/]/).filter(Boolean);
  if (parts.length < 2) return { owner: null, repo: null };
  const repo = parts[parts.length - 1]!;
  const owner = parts[parts.length - 2]!;
  return { owner, repo };
}

export function readGitInfo(cwd: string, ttlSeconds = 5): GitInfo {
  if (!cwd || !fs.existsSync(cwd)) return EMPTY;
  const cached = readCache(cwd, ttlSeconds);
  if (cached) return cached;

  const inside = git(cwd, ["rev-parse", "--is-inside-work-tree"]);
  if (inside !== "true") {
    writeCache(cwd, EMPTY);
    return EMPTY;
  }
  const root = git(cwd, ["rev-parse", "--show-toplevel"]);
  const branch = git(cwd, ["symbolic-ref", "--short", "HEAD"]);
  const sha = git(cwd, ["rev-parse", "--short", "HEAD"]);
  const status = git(cwd, ["status", "--porcelain", "-z"]);
  const unstagedStat = parseShortStat(git(cwd, ["diff", "--shortstat"]));
  const stagedStat = parseShortStat(git(cwd, ["diff", "--cached", "--shortstat"]));

  let staged = 0;
  let unstaged = 0;
  let untracked = 0;
  let conflicts = 0;
  if (status) {
    for (const rec of status.split("\x00")) {
      if (!rec || rec.length < 2) continue;
      const x = rec[0]!;
      const y = rec[1]!;
      if (/^(DD|AU|UD|UA|DU|AA|UU)$/.test(rec.slice(0, 2))) conflicts++;
      else if (x === "?" && y === "?") untracked++;
      else {
        if (x !== " ") staged++;
        if (y !== " ") unstaged++;
      }
    }
  }
  const remoteUrl = git(cwd, ["remote", "get-url", "origin"]);
  const { owner, repo } = parseRemote(remoteUrl);

  let ahead = 0;
  let behind = 0;
  let hasUpstream = false;
  const ab = git(cwd, ["rev-list", "--left-right", "--count", "@{upstream}...HEAD"]);
  if (ab) {
    hasUpstream = true;
    const m = /(\d+)\s+(\d+)/.exec(ab);
    if (m) {
      behind = Number(m[1]);
      ahead = Number(m[2]);
    }
  }

  const info: GitInfo = {
    inside: true,
    root,
    branch: branch || (sha ? sha : null),
    sha,
    staged,
    unstaged,
    untracked,
    conflicts,
    insertions: unstagedStat.insertions + stagedStat.insertions,
    deletions: unstagedStat.deletions + stagedStat.deletions,
    ahead,
    behind,
    hasUpstream,
    remoteUrl,
    originOwner: owner,
    originRepo: repo,
  };
  writeCache(cwd, info);
  return info;
}
