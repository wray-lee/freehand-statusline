<div align="center">

# freehand-statusline

**A customizable, [ccstatusline](https://github.com/sirmalloc/ccstatusline)-style status line for [Freehand](https://github.com/microsoft/FreeHand)**

Model · thinking effort · context window · cache hit rate · git branch · session clock — shown by Freehand's own **status-line command**, configured with a TUI, installed with **one `bunx` command** (hooks for older Freehand builds).

```bash
bunx -y github:wray-lee/freehand-statusline install
```

![preview](assets/preview.png)

</div>

---

## Two channels, one renderer

Freehand can show a line above its terminal footer (`status_line` / `footer_command`, issue #697,
merged in #739). `freehand-statusline` is that command: it reads the JSON payload Freehand writes on
stdin (`session`, `cwd`, `model`, `provider`, `effort`, `last_context_tokens`, `context_window`,
`input_tokens`, `output_tokens`, `cost_usd`, `elapsed_s`, `status`), renders your widgets and prints
one line — ANSI colors kept, clipped by Freehand to the terminal width.

Freehand #862 lets that command print several rows (up to `footer_command.max_lines`, default 5).
Set `display.nativeLines` to the number of rows you want and the command prints that many of your
configured lines, one per row; `install` writes `max_lines` to match. On a build without #862 the
key is ignored, so the lines are joined onto one row with `display.nativeJoin` (`" · "` by default;
`""` keeps only the first line). `display.nativeLines` defaults to `0`, which always joins.

Freehand builds that predate #739 have no such command, only
[hooks](https://github.com/freehand-ai/freehand): commands under `"hooks"` in `~/.freehand/config.json`
that run on `on_session_start`, `post_bash` and `post_turn`. For those, the same installer wires the
same renderer as hooks; it reads the live session (`~/.freehand/sessions/<id>/.state/meta.json`,
`session.json`, `config.json`, `log/journal.jsonl`) on each event.

`install` asks the installed Freehand which it has (`--mode auto`, the default) and configures that
one; `--mode native` or `--mode hooks` overrides the choice. The hooks stay available for web,
desktop and headless use, where Freehand has no footer. Either way the result is published where you
can see it:

| Channel | What it shows | How |
| --- | --- | --- |
| **Above Freehand's footer** (native) | all configured lines, colored, clipped to the terminal | Freehand's own status-line command (`footer_command`) |
| **Inside Freehand's footer** (older builds) | all configured lines, colored, wrapped to the terminal | small reversible patch to Freehand's `tui.py` (`install-ui`) |
| **Terminal title** (default) | up to 4 compact lines joined with `·` | OSC 2 written to the Freehand process's tty |
| **tmux status bar** (opt-in) | 1–3 lines or everything joined | `tmux set-option @freehand_statusline*` |
| **Cache files** (default) | full ANSI + plain lines | `~/.cache/freehand-statusline/latest.{txt,ansi,json}` |

> A hook's own stdout is captured by Freehand and discarded. Freehand has no plugin API for its
> footer, so `install` (or `install-ui`) adds one small, syntax-checked, reversible block to
> Freehand's own `tui.py` that draws the rendered status line above the input footer from the cache
> file. `freehand-statusline uninstall-ui` removes it; `FREEHAND_STATUSLINE_UI=0` disables it
> without touching the file; a Freehand upgrade simply drops it until you run `install-ui` again.
> `freehand-statusline show` prints the latest line and `freehand-statusline preview` renders one
> without a session.

## Quick start

Just like ccstatusline, running the package with no arguments opens the configuration TUI:

```bash
# 1. Open the interactive configuration TUI
bunx -y github:wray-lee/freehand-statusline
```

The TUI shows a live preview at the top. Press **Enter** on **Install / reinstall Freehand hook**
to write the hooks into `~/.freehand/config.json` (the runtime is copied to
`~/.local/share/freehand-statusline`, so nothing else is fetched later). From the same TUI you can
edit lines, widgets, colors, powerline and display output; every change is saved immediately.

For scripts, CI or a plain non-interactive install:

```bash
# Install the hooks and copy the runtime, no questions asked
bunx -y github:wray-lee/freehand-statusline install

# Check what is wired up
bunx -y github:wray-lee/freehand-statusline status
bunx -y github:wray-lee/freehand-statusline doctor
```

Then restart Freehand and send a message — the terminal title updates after each tool call and
turn.

From a git checkout:

```bash
git clone https://github.com/wray-lee/freehand-statusline
cd freehand-statusline
bun install                                  # no dependencies; just ensures bun is used
bun run src/cli.ts                            # open the TUI
bun run src/cli.ts install --method path      # or wire the hooks at this checkout non-interactively
```

## What gets installed

`freehand-statusline install` is careful: it writes one key of `~/.freehand/config.json` and leaves
everything else (model, providers, MCP servers, your other hooks) exactly as it was.

On a Freehand with the status-line command it writes:

```json
"footer_command": { "command": "bunx -y freehand-statusline@latest status-line", "timeout_s": 5, "refresh_s": 5 }
```

`footer_command` rather than `status_line` on purpose: a `status_line` key can also be the older
boolean (a note the model sees in a session's own `config.json`), and an object there would change
that meaning for new sessions. With `display.nativeLines` above `1` the entry also carries
`"max_lines": N`, which only a Freehand with #862 reads. `refresh_s` is the idle refresh in seconds (`0` = only on events,
session start and after each turn). Moving to this channel removes hooks written by an earlier
install, so nothing draws a second, stale row.

On an older Freehand it writes hooks instead. The hook entry is a small POSIX `sh` wrapper that
returns in ~5 ms (Freehand waits for the hook process itself), reads the event into a temp file, and
runs the renderer in the background:

```sh
sh -c 'd=$(mktemp "${TMPDIR:-/tmp}/fhs.XXXXXX") && cat > "$d" && { (bun ~/.local/share/freehand-statusline/hook.js hook < "$d" >/dev/null 2>&1; rm -f "$d") & }'
```

When invoked via `bunx`/`npx` from an ephemeral cache, the installer copies the runtime
(`src/` + a pre-bundled `hook.js`) to `~/.local/share/freehand-statusline`, so later hook runs
never need the network or a package manager.

### Install methods

| `--method` | Command written (either channel) | Use when |
| --- | --- | --- |
| `auto` (default) | local copy for bunx/npx, otherwise `bunx -y freehand-statusline@latest` | Usually right |
| `copy` | `bun ~/.local/share/freehand-statusline/hook.js` | Always local, zero network |
| `path` | `bun /abs/path/to/cli.ts` | Developing from a checkout |
| `pinned` | `freehand-statusline` | Installed globally with `bun add -g freehand-statusline` |

The native channel appends `status-line`, the hook channel `hook`.

Other options: `--mode auto|native|hooks`, `--refresh <seconds>` (native idle refresh),
`--events on_session_start,post_bash,post_turn`, `--no-detached`, `--no-ui`, `--with-tmux`,
`--rewrite-config`, `--dry-run`, `--config <path>`.

## tmux status bar

tmux reads user options. Add this to `~/.tmux.conf` and reload (`tmux source-file ~/.tmux.conf`):

```tmux
set -g status-interval 2
# One-line title on the right (plain text, refreshed by the hook)
set -g status-right "#{@freehand_statusline}"
# Or a second line above the status bar
# set -g status 2
# set -g status-format[0] "#[align=left]#{@freehand_statusline}"
```

Enable the option updates with `freehand-statusline install --with-tmux` (or the TUI's
**Display output** screen). Options written on every hook run:

- `@freehand_statusline` — line 1
- `@freehand_statusline_2`, `@freehand_statusline_3` — lines 2 and 3
- `@freehand_statusline_all` — all lines joined with ` | `

Then set the tmux title directly too, if you like:

```tmux
set -g set-titles on
set -g set-titles-string "#{@freehand_statusline}"
```

### Default layout

Out of the box the status line is the emoji layout (four visible lines plus one optional usage
line), rendered with raw values and ` │ ` separators:

```
🤖 model │ 🧠 thinking-effort │ 🆔 session
📊 context-bar │ 🪙 tokens-total │ 📤 tokens-output │ 🎯 cache-hit-rate
📁 current-working-dir │ git-branch │ 📝 git-changes
🕐 session-clock │ 💾 free-memory
⏳ session-usage │ 📅 weekly-usage │ 🔄 weekly-reset-timer   (hidden without usage data)
```

Each value is prefixed by a `custom-text` widget with `merge: "no-padding"`. Prefixes for widgets
that can be empty (`sandbox-status`, `session-usage`, `weekly-usage`, `weekly-reset-timer`) carry
`metadata.hide = "merge-target-hidden"`, so when there is no sandbox or no usage data the emoji
prefix disappears with the value instead of leaving a dangling `🔒 Sandbox:`. The same rule is
applied at render time to **every** merged `custom-text` / `custom-symbol` prefix: if the widget the
prefix merges into renders nothing in the current context (no sandbox, zero tokens, no git, an
unsupported ccstatusline widget, …), the prefix is dropped too — no configuration changes needed,
including configs exported from ccstatusline without the hide flag. Run
`freehand-statusline config reset` any time to return to this layout.

## Widgets

Every ccstatusline widget that maps to Freehand data is supported with the same names, defaults
and output formats, plus Freehand-specific widgets.

| Category | Widgets |
| --- | --- |
| **Core** | `model`, `thinking-effort`, `output-style`, `version` |
| **Context** | `context-length`, `context-window`, `context-percentage`, `context-percentage-usable`, `context-bar`, `compaction-counter` |
| **Tokens / Cache** | `tokens-input`, `tokens-output`, `tokens-cached`, `tokens-total`, `cache-hit-rate`, `cache-read`, `cache-write`, `input-speed`, `output-speed`, `total-speed` |
| **Freehand** | `freehand-status`, `freehand-provider`, `freehand-session`, `freehand-turns`, `freehand-tools`, `freehand-last-tool`, `freehand-speed`, `freehand-tokens-session`, `session-name`, `session-clock`, `session-cost`, `session-status` |
| **Git** | `git-branch`, `git-changes`, `git-insertions`, `git-deletions`, `git-staged-files`, `git-unstaged-files`, `git-untracked-files`, `git-clean-status`, `git-root-dir`, `git-status`, `git-staged`, `git-unstaged`, `git-untracked`, `git-ahead-behind`, `git-conflicts`, `git-sha`, `git-origin-owner`, `git-origin-repo`, `git-origin-owner-repo`, `git-is-fork`, `git-worktree-mode` |
| **Environment** | `current-working-dir`, `terminal-width`, `free-memory`, `hostname`, `shell` |
| **Custom** | `custom-text`, `custom-symbol`, `custom-command`, `link` |
| **Layout** | `separator`, `flex-separator` |

Run `freehand-statusline widgets` for the full list with descriptions.

### Freehand-specific widgets

| Type | Default output | Notes |
| --- | --- | --- |
| `freehand-status` | `Status: running` | `idle`, `running`, `replied`, … |
| `freehand-provider` | `Provider: openai-chat · api_key` | provider and auth mode |
| `freehand-session` | `Session ID: 20261215-140843-1501e3` | short session id |
| `freehand-turns` | `Turns: 18 turns (42 calls)` | turns + model calls |
| `freehand-tools` | `Tools: 76` | bash/tool calls |
| `freehand-last-tool` | `Last: bun test ✓` | last command + exit code |
| `freehand-speed` | `Speed: 62 tok/s` | last call throughput |
| `freehand-tokens-session` | `Tokens: 152.0k in / 3.4k out` | from session meta |

`session-name` shows the title Freehand gave the session; `session-cost` uses Freehand's
`cost_usd` (hidden when the model has no known price).

## Configuration

Settings live at `~/.config/freehand-statusline/settings.json` in the same v3 schema as
ccstatusline (`lines`, `flexMode`, `compactThreshold`, `colorLevel`, `defaultSeparator`,
`defaultPadding`, `defaultPaddingSide`, `inheritSeparatorColors`, `globalBold`,
`minimalistMode`, `gitCacheTtlSeconds`, `powerline`, widget fields `color`, `backgroundColor`,
`bold`, `dim`, `rawValue`, `merge`, `character`, `customText`, `customCommand`, `metadata`).
Truecolor and the gradient presets (`morning`, `vice`, `passion`, `tokyonight`, …) work the
same way.

### Reusing your ccstatusline configuration

**Yes — an existing ccstatusline setup works as-is.**

1. **Automatic fallback (no copy):** if `~/.config/freehand-statusline/settings.json` does not
   exist and `~/.config/ccstatusline/settings.json` does, freehand-statusline reads the
   ccstatusline file directly on every run. Edit it in Claude Code's tool or hand-edit it — both
   tools follow the same file.
2. **Import (independent copy):** `freehand-statusline install` imports the ccstatusline file into
   `~/.config/freehand-statusline/settings.json`, after which the two can diverge (Claude Code
   keeps using its own file). Run it explicitly any time with:

   ```bash
   freehand-statusline config import-ccstatusline
   ```

3. **Pick another file:** `--config /path/to/settings.json` on any command (or set
   `FREEHAND_STATUSLINE_CONFIG`).

The schema is ccstatusline v3 (v4 exports from ccstatusline 2.2.x are also accepted on import,
including `terminalWidthCacheTtlSeconds` / `customCommandCacheTtlSeconds` and
`metadata.hide = "merge-target-hidden"`): `lines`, per-widget `color` / `backgroundColor` / `bold` / `dim` /
`rawValue` / `merge` / `character` / `metadata`, `defaultSeparator`, `defaultPadding`,
`defaultPaddingSide`, `inheritSeparatorColors`, `flexMode`, `compactThreshold`, `colorLevel`,
`overrideForegroundColor`, `overrideBackgroundColor`, `globalBold`, `minimalistMode`,
`gitCacheTtlSeconds`, `powerline` (themes, separators, invert, start/end caps, autoAlign,
continueThemeAcrossLines) and gradient presets. Widgets that have a Freehand equivalent render
with the same names, defaults, colors and output formats.

ccstatusline-only widgets have no Freehand data, so they are **hidden** exactly as ccstatusline
hides them when Claude Code sends no data — never as errors or placeholders:
`session-usage`, `weekly-usage`, `weekly-sonnet-usage`, `weekly-opus-usage`, `fable-weekly-usage`,
`block-timer`, `reset-timer`, `weekly-reset-timer`, `extra-usage-*`, `git-review` (PR/MR),
`git-ci-status`, `voice-status`, `vim-mode`, `remote-control-status`, `claude-account-email`,
`claude-session-id`, `skills`, `worktree-*`, `jj-*`, `cache-timer`, `sandbox-status` (Freehand does
not sandbox commands; it shows in `preview` only). `output-style` maps to Freehand's
interactive/headless mode.

A freehand-statusline file adds one extra block:

```json
{
  "display": {
    "title": true,
    "titleAllLines": true,
    "titleMaxWidth": 180,
    "tmux": false,
    "cache": true,
    "ui": true,
    "uiMaxLines": 0
  }
}
```

### Interactive TUI

`freehand-statusline` (no arguments) opens a ccstatusline-style TUI with a live preview at the top:

| Menu | What it does |
| --- | --- |
| **📝 Edit Lines** | Add/remove/reorder lines and widgets; searchable widget picker; per-widget editor for color, background, raw value, bold, dim, merge, glyph, custom text/symbol/command, timeout, max width, metadata JSON |
| **🎨 Edit Colors** | Cycle the foreground of every widget across the line |
| **⚡ Powerline Setup** | Enable powerline, pick a theme, separator, invert background, start/end caps, auto align, continue theme across lines |
| **💻 Terminal Options** | Terminal title (OSC 2), all-lines title, title width, tmux user options, cache files, footer status line (`ui`, `uiMaxLines`), git cache TTL |
| **🌐 Global Overrides** | Flex mode, compact threshold, color level, default separator/padding/side, inherit separator colors, global bold, minimalist mode, gradient foreground/background overrides |
| **📤 Export Config** | Save your configuration to a JSON file (`~/freehand-statusline-config.json` by default) |
| **📥 Import Config** | Load a JSON file (yours or a ccstatusline export), preview the changed keys, then **replace all** or **merge only the fields present** |
| **📦 Install / 🔌 Uninstall** | Wire or remove the Freehand hooks from the main menu |
| **💾 Save & Exit** | Writes the settings file; **❌ Exit without saving** leaves it untouched |

Changes are held in memory (the header shows `● unsaved`), so **Save & Exit** commits them all at
once, exactly like ccstatusline.

Keyboard: `↑↓`/`j`/`k` move · `←→` cycle values · `Enter` open/toggle · `a` add · `d` delete ·
`Esc` back · `q` quit · `y`/`n` confirm.

### Command reference

```
freehand-statusline                      open the configuration TUI
freehand-statusline status-line          run as Freehand's status-line command (payload JSON on stdin)
freehand-statusline hook                 run as a hook (older Freehand; event JSON on stdin)
freehand-statusline install [options]    wire the status line into ~/.freehand/config.json
freehand-statusline uninstall            remove it (command and/or hooks)
freehand-statusline status               live channel, config state + latest cached line
freehand-statusline doctor               environment and installation checks
freehand-statusline preview [--line N]   render sample data
freehand-statusline render [--json]      render the latest live session once
freehand-statusline show [--ansi]        print the cached line from the last hook run
freehand-statusline widgets [--json]     list widget types
freehand-statusline config get|path|reset|export [file]|import <file> [--merge]|import-ccstatusline|clear-cache
```

## How the status is computed

| Field | Source |
| --- | --- |
| model, effort, context window | session `config.json` |
| context tokens, session tokens, cost, turns, tools | `.state/meta.json` |
| cache read/write, last model call, last command/exit code, compactions | `log/journal.jsonl` |
| session title | `session.json` |
| cwd, project | event payload, `session.json` |
| git branch/changes/status | cached `git --no-optional-locks` calls (`gitCacheTtlSeconds`) |

Freehand reports `input_tokens` **including** cached tokens, so cache hit rate is
`cached / (cached + cache_write + uncached)`. Context length is the last request's input tokens
(input + cache), matching Freehand's own status line.

## Development

```bash
bun test            # unit tests
bun run typecheck   # tsc --noEmit (needs typescript)
bun run src/cli.ts preview
bun run src/cli.ts install --method path --dry-run
```

Zero runtime dependencies. Source layout:

```
src/
  cli.ts        argument parsing and commands
  hook.ts       hook entry (stdin JSON -> session -> render -> deliver)
  freehand.ts   session reader + sample data
  config.ts     ccstatusline-compatible settings, fallback, atomic save
  renderer.ts   lines, separators, padding, flex, truncation, powerline
  output.ts     OSC 2 title, tmux options, cache files
  install.ts    ~/.freehand/config.json hook management, doctor
  tui.ts        interactive configuration TUI
  metrics.ts    context/token/cache math
  git.ts        cached git queries
  widgets/      widget implementations and registry
  utils/        ANSI width/truncation, colors and gradients
```

## License

MIT
