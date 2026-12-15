# Changelog

## 0.1.0 — 2026-12-15

First release.

- **Freehand hook integration**: installs `on_session_start`, `post_bash` and `post_turn` hooks into
  `~/.freehand/config.json` without touching other settings or other hooks. The hook wrapper returns
  immediately and runs the renderer in the background.
- **One-command install**: `bunx -y github:shannonsosa2413/freehand-statusline install`. Installs from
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
