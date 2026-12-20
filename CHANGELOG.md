# Changelog

## Unreleased

- **Native Freehand status line**: `freehand-statusline status-line` is Freehand's own
  `footer_command` (#739): it reads Freehand's JSON payload on stdin and prints one line, ANSI kept.
  `install` detects the Freehand it finds (`--mode auto`) and writes `footer_command`
  (`timeout_s: 5`, `refresh_s: 5`, `--refresh` to change) instead of hooks, or keeps hooks for an
  older build; `--mode native|hooks` overrides. `footer_command` is used rather than `status_line`
  so a boolean `status_line` keeps its other meaning. Moving to the native channel removes hooks a
  previous install wrote (they would draw a second row) and the old `tui.py` footer patch.
  `uninstall` removes the command too; `status` and `doctor` name the live channel and whether
  Freehand supports it. `freehand-statusline v0.1.0` is kept on the `v0.1.0` branch.
- **Joining the lines for the native channel**: Freehand shows one status line, so the configured
  lines are joined with `display.nativeJoin` (`" · "` by default; `""` keeps only the first line).
  The hook and patched-footer channels still show every line.
- **`display.nativeLines`**: Freehand #862 reads `footer_command.max_lines` and shows that many
  rows, so with `nativeLines` set to N the status-line command prints the first N configured lines
  on separate rows, and `install` writes `max_lines: N` (the install also reports when the Freehand
  it found shows one row only). Default `0` keeps joining, which is what an older build needs.

- **New default layout (emoji)**: the built-in default is now the emoji layout with ` │ `
  separators — `🤖 model │ 🧠 thinking-effort │ 🆔 session`,
  `📊 context-bar │ 🪙 tokens-total │ 📤 tokens-output │ 🎯 cache-hit-rate`,
  `📁 cwd │ git-branch │ 📝 git-changes`, `🕐 session-clock │ 💾 free-memory`, and an optional
  usage line. Prefixes of widgets that render nothing (`sandbox-status`, usage widgets) use
  `metadata.hide = "merge-target-hidden"`, so no `🔒 Sandbox:` text is left behind when Freehand
  reports no sandbox. `config reset` and the TUI reset action now produce this layout.
- **Fix: dangling emoji prefixes such as `🔒 Sandbox:` or `🪙 `**: merged decorative prefixes
  (`custom-text` / `custom-symbol` with `merge`) are hidden whenever the widget they merge into
  renders empty in the current context — no sandbox, zero tokens, no git data, an unsupported
  ccstatusline widget, and so on. Unlike ccstatusline (which only drops them when the prefix
  carries `metadata.hide = "merge-target-hidden"`, a flag its own exports often omit) this is
  universal, so imported configs are repaired without editing them.

- **Status line inside Freehand's interactive UI**: `install` (and `install-ui`) adds a small,
  syntax-checked, reversible block to Freehand's `tui.py` that renders the configured status line
  above the input footer from the cache file, with colors and wrapping. `uninstall-ui` removes it,
  `FREEHAND_STATUSLINE_UI=0` disables it, and `display.ui` / `display.uiMaxLines` control it.
  New commands: `install-ui`, `uninstall-ui`, `ui-status`; `status` shows the bridge state.
  Per-session ANSI cache files (`sessions/<id>.ansi`) let the footer show the right session when
  several Freehand windows are open.

## Unreleased

- **TUI redesign to match ccstatusline**: main menu with Edit Lines, Edit Colors, Powerline Setup,
  Terminal Options, Global Overrides, Export Config, Import Config, Install/Uninstall and
  Save & Exit. Changes are buffered until Save & Exit (`● unsaved` indicator).
- **Export / Import config**: export to JSON (with `exportedBy`), import from freehand-statusline or
  ccstatusline files, preview changed keys, then replace all or merge only supplied fields.
  CLI: `config export [file]`, `config import <file> [--merge]`.
- **ccstatusline v4 config import**: accept version 4 files (ccstatusline 2.2.34 exports),
  keep the v4 cache TTL fields on round-trip, honour `metadata.hide = "merge-target-hidden"` for
  merged emoji prefixes, and map `claude-session-id` to Freehand's session id widget.
- **Fix: hooks appearing not to work**: the detached hook wrapper now resolves Freehand's tty
  before backgrounding and passes it as `FREEHAND_STATUSLINE_TTY`, so the terminal title is written
  reliably; the title sequence also sets both OSC 2 and OSC 0.
- **Fix: `install --method auto` from a checkout** now points the hook at the checkout (`path`)
  instead of a non-existent npm `bunx freehand-statusline@latest`; bunx/npx caches still copy the
  runtime locally.

## 0.1.0 — 2026-12-15

First release.

- **Freehand hook integration**: installs `on_session_start`, `post_bash` and `post_turn` hooks into
  `~/.freehand/config.json` without touching other settings or other hooks. The hook wrapper returns
  immediately and runs the renderer in the background.
- **One-command install**: `bunx -y github:wray-lee/freehand-statusline install`. Installs from
  bunx/npx are copied to `~/.local/share/freehand-statusline` (pre-bundled `hook.js`) so later runs need
  no network.
- **ccstatusline-compatible settings**: same version-3 `settings.json` schema (lines, widgets, colors,
  gradients, padding, separators, flex, powerline themes, minimalist mode). An existing
  `~/.config/ccstatusline/settings.json` is used automatically when no own config exists, and imported
  on `install`.
- **Widgets**: model, thinking effort, context length/window/percentage/usable/bar, compaction count,
  tokens in/out/cached/total, cache hit/read/write, speeds, session clock/cost/name/status, git
  branch/changes/insertions/deletions/status/staged/untracked/conflicts/ahead-behind/SHA/root/remotes,
  cwd, terminal width, memory, custom text/symbol/command/link, separators and flex separators.
  Freehand-specific: status, provider, session id, turns, tools, last command, throughput, session tokens.
- **Output channels**: OSC 2 terminal title of the Freehand process (default), tmux user options
  (`@freehand_statusline*`, opt-in), and cache files (`latest.txt`, `latest.one.txt`, `latest.ansi`,
  `latest.json`, per-session text).
- **TUI**: live multi-line preview, add/remove/reorder lines and widgets with a searchable picker,
  per-widget colors/background/bold/dim/raw/merge/glyph/custom text/command/metadata, global settings and
  powerline themes, display output settings, hook install/uninstall.
- **CLI**: `hook`, `install`, `uninstall`, `status`, `doctor`, `preview`, `render`, `show`, `widgets`,
  `config`.
