// Delivery of a rendered status line: cache files, terminal title (OSC 2) and tmux options.
//
// Freehand's hook stdout is captured and discarded, so a hook cannot print to the UI.
// What it CAN do is update things the user already sees: the terminal title of the
// Freehand process (OSC 2 to its tty) and tmux user options for a one-line tmux bar.

import * as fs from "node:fs";
import * as path from "node:path";
import { execFileSync } from "node:child_process";
import { cacheDir } from "./config.ts";
import { getVisibleText, truncateStyledText, getVisibleWidth } from "./utils/ansi.ts";
import type { DisplayConfig } from "./types.ts";

export interface OutputResult {
  files: string[];
  titleWritten: boolean;
  tmuxUpdated: boolean;
  notes: string[];
  tty?: string | null;
}

function atomicWrite(file: string, data: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  fs.writeFileSync(tmp, data, "utf-8");
  fs.renameSync(tmp, file);
}

/** Strip SGR/OSC so the text is safe for a window title or tmux option. */
function plainTitle(text: string): string {
  return getVisibleText(text)
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .replace(/ +/g, " ")
    .replace(/\]/g, ")")
    .trim();
}

export function titleText(
  lines: string[],
  plainLines: string[],
  display: DisplayConfig,
  sessionTitle?: string,
): string {
  const source = display.titleAllLines && plainLines.length > 0 ? plainLines : plainLines.slice(0, 1);
  let title = source.join(" · ").replace(/ · · /g, " · ").trim();
  if (sessionTitle) title = `${title} — ${sessionTitle}`;
  if (display.titleMaxWidth > 0 && getVisibleWidth(title) > display.titleMaxWidth) {
    title = truncatePlain(title, display.titleMaxWidth);
  }
  return title;
}

function truncatePlain(text: string, max: number): string {
  if (max <= 1) return text.slice(0, Math.max(0, max));
  if (text.length <= max) return text;
  return text.slice(0, max - 1) + "…";
}

/**
 * The tty to write the terminal title to. The hook wrapper resolves it while it still
 * has the Freehand process as its parent (a backgrounded hook is reparented to init,
 * so walking the process tree later is unreliable) and passes FREEHAND_STATUSLINE_TTY.
 */
export function hookTtyPath(): string | null {
  const env = process.env.FREEHAND_STATUSLINE_TTY;
  if (env) {
    try {
      fs.accessSync(env, fs.constants.W_OK);
      return env;
    } catch {
      // fall through to detection
    }
  }
  return findFreehandTty();
}

/** Find the tty of the Freehand process that invoked this hook (walk up the process tree). */
export function findFreehandTty(): string | null {
  let pid = process.ppid;
  const seen = new Set<number>();
  for (let depth = 0; depth < 8 && pid > 1; depth++) {
    if (seen.has(pid)) break;
    seen.add(pid);
    let cmdline = "";
    let ttyNr = 0;
    let ppid = 0;
    try {
      cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, "utf-8").replace(/\0/g, " ");
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf-8");
      const after = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      ppid = Number(after[1]);
      ttyNr = Number(after[4]);
    } catch {
      break;
    }
    if (cmdline.includes("freehand") && ttyNr > 0) {
      const minor = ttyNr & 0xff;
      const major = (ttyNr >> 8) & 0xff;
      if (major === 136) {
        const cand = `/dev/pts/${minor}`;
        try {
          fs.accessSync(cand, fs.constants.W_OK);
          return cand;
        } catch {
          // not writable
        }
      }
    }
    pid = ppid;
  }
  return null;
}

export function writeTerminalTitle(title: string, ttyPath?: string | null): boolean {
  if (!title) return false;
  const safe = plainTitle(title) || title;
  // OSC 0 (icon + title) and OSC 2 (title) so terminals that only honour one still update.
  const seq = `\x1B]2;${safe}\x07\x1B]0;${safe}\x07`;
  const targets: string[] = [];
  const tty = ttyPath === undefined ? hookTtyPath() : ttyPath;
  if (tty) targets.push(tty);
  // Fall back to our own stdout only when it is a terminal (e.g. invoked from a wrapper).
  if (targets.length === 0 && process.stdout.isTTY) {
    process.stdout.write(seq);
    return true;
  }
  let ok = false;
  for (const t of targets) {
    try {
      const fd = fs.openSync(t, "w");
      try {
        fs.writeSync(fd, seq);
        ok = true;
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      // ignore and try next
    }
  }
  return ok;
}

function tmux(args: string[]): boolean {
  try {
    execFileSync("tmux", args, { stdio: "ignore", timeout: 800 });
    return true;
  } catch {
    return false;
  }
}

export function updateTmux(plainLines: string[]): boolean {
  if (!process.env.TMUX) return false;
  if (plainLines.length === 0) return false;
  let ok = true;
  ok = tmux(["set-option", "-q", "@freehand_statusline", plainLines[0] ?? ""]) && ok;
  ok = tmux(["set-option", "-q", "@freehand_statusline_2", plainLines[1] ?? ""]) && ok;
  ok = tmux(["set-option", "-q", "@freehand_statusline_3", plainLines[2] ?? ""]) && ok;
  ok = tmux(["set-option", "-q", "@freehand_statusline_all", plainLines.join(" | ")]) && ok;
  return ok;
}

export function writeCache(
  lines: string[],
  plainLines: string[],
  sessionId: string,
  updatedAt: number,
): string[] {
  const dir = cacheDir();
  const files: string[] = [];
  const ansi = lines.join("\n") + "\n";
  const plain = plainLines.join("\n") + "\n";
  atomicWrite(path.join(dir, "latest.ansi"), ansi);
  atomicWrite(path.join(dir, "latest.txt"), plain);
  atomicWrite(path.join(dir, "latest.one.txt"), (plainLines[0] ?? "") + "\n");
  atomicWrite(path.join(dir, "latest.json"), JSON.stringify({
    session: sessionId,
    updatedAt,
    lines: plainLines,
    ansiLines: lines,
  }, null, 2) + "\n");
  files.push(path.join(dir, "latest.txt"), path.join(dir, "latest.json"));
  const safe = sessionId.replace(/[^A-Za-z0-9._-]/g, "_");
  if (safe) {
    const sdir = path.join(dir, "sessions");
    atomicWrite(path.join(sdir, `${safe}.txt`), plain);
    atomicWrite(path.join(sdir, `${safe}.ansi`), ansi);
    atomicWrite(path.join(sdir, `${safe}.one.txt`), (plainLines[0] ?? "") + "\n");
    files.push(path.join(sdir, `${safe}.txt`));
  }
  return files;
}

export function deliver(
  lines: string[],
  plainLines: string[],
  display: DisplayConfig,
  sessionId: string,
  sessionTitle?: string,
  ttyPath?: string | null,
): OutputResult {
  const result: OutputResult = { files: [], titleWritten: false, tmuxUpdated: false, notes: [] };
  if (display.cache) {
    try {
      result.files = writeCache(lines, plainLines, sessionId, Date.now());
    } catch (err) {
      result.notes.push(`cache: ${err}`);
    }
  }
  if (display.title) {
    const title = titleText(lines, plainLines, display, sessionTitle);
    result.tty = ttyPath === undefined ? hookTtyPath() : ttyPath;
    result.titleWritten = writeTerminalTitle(title, ttyPath);
    if (!result.titleWritten) result.notes.push("title: no writable tty found");
  }
  if (display.tmux) {
    result.tmuxUpdated = updateTmux(plainLines);
    if (!result.tmuxUpdated) result.notes.push("tmux: not in tmux or option update failed");
  }
  return result;
}

export function readCached(): { text: string; one: string; json: unknown } | null {
  const dir = cacheDir();
  try {
    return {
      text: fs.readFileSync(path.join(dir, "latest.txt"), "utf-8"),
      one: fs.readFileSync(path.join(dir, "latest.one.txt"), "utf-8"),
      json: JSON.parse(fs.readFileSync(path.join(dir, "latest.json"), "utf-8")),
    };
  } catch {
    return null;
  }
}
