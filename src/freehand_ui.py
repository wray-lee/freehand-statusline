"""Freehand UI bridge for freehand-statusline.

Freehand has no plugin API for its interactive footer, so freehand-statusline adds one small
reversible block to Freehand's own tui.py layout: a status bar above the footer that is rendered
from ~/.cache/freehand-statusline/latest.ansi (written by `freehand-statusline hook`).

The patch is idempotent, syntax-checked, backed up (.fhs.bak) and removable. Setting
FREEHAND_STATUSLINE_UI=0 disables the bar without removing the patch.

Called by the TypeScript installer:
    python3 freehand_ui.py --target <freehand/tui.py> patch
    python3 freehand_ui.py --target <freehand/tui.py> unpatch
    python3 freehand_ui.py --path
"""

from __future__ import annotations

import argparse
import shutil
import sys
from pathlib import Path

START = "# >>> freehand-statusline-ui >>>"
END = "# <<< freehand-statusline-ui <<<"
WSTART = "# >>> freehand-statusline-ui-window >>>"
WEND = "# <<< freehand-statusline-ui-window <<<"

IMPORT_BLOCK = '''
# >>> freehand-statusline-ui >>>
# Added by `freehand-statusline install-ui`; removed by `freehand-statusline uninstall-ui`.
_fhs_cache = {"key": None, "frags": []}


_fhs_refresh = {"key": None, "busy": False}


def _fhs_refresh_config(host):
    """Refresh cached output after local settings commands, off the render thread."""
    import json, os, shutil, subprocess, threading
    if host is None:
        return
    cfg = getattr(getattr(host, "agent", None), "cfg", {})
    session_dir = getattr(host, "dir", None)
    if not session_dir:
        return
    # Include all display inputs changed by /model, /effort and connection switching.
    key = (str(session_dir),) + tuple(str(cfg.get(k)) for k in
           ("model", "reasoning_effort", "context_window", "provider", "api_base"))
    if _fhs_refresh["busy"] or _fhs_refresh["key"] == key:
        return
    data_home = os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share")
    entry = os.path.join(data_home, "freehand-statusline", "hook.js")
    bun = shutil.which("bun")
    if not bun or not os.path.isfile(entry):
        return
    _fhs_refresh["busy"] = True
    def render():
        try:
            result = subprocess.run([bun, entry, "hook"],
                input=json.dumps({"session": os.path.basename(str(session_dir))}),
                text=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
            if result.returncode == 0:
                _fhs_refresh["key"] = key
                _fhs_cache["key"] = None
                ui = getattr(host, "prompt", None)
                app = getattr(ui, "app", None)
                if app is not None:
                    app.invalidate()
        except Exception:
            pass
        finally:
            _fhs_refresh["busy"] = False
    threading.Thread(target=render, daemon=True).start()


def _fhs_status_fragments(width, session=None, host=None):
    """Status line rendered by freehand-statusline hooks, as prompt_toolkit fragments."""
    import json as _json, os as _os, time as _time
    if _os.environ.get("FREEHAND_STATUSLINE_UI", "1") == "0":
        return []
    _fhs_refresh_config(host)
    _cfg_home = _os.environ.get("XDG_CONFIG_HOME") or _os.path.join(_os.path.expanduser("~"), ".config")
    _cache_home = _os.environ.get("XDG_CACHE_HOME") or _os.path.join(_os.path.expanduser("~"), ".cache")
    _file = _os.path.join(_cache_home, "freehand-statusline", "latest.ansi")
    if session:
        _own = _os.path.join(_cache_home, "freehand-statusline", "sessions", _os.path.basename(str(session)) + ".ansi")
        if _os.path.exists(_own):
            _file = _own
    _settings = _os.path.join(_cfg_home, "freehand-statusline", "settings.json")
    try:
        _sst = _os.stat(_settings)
        _s_key = (_sst.st_mtime_ns, _sst.st_size)
    except OSError:
        _s_key = None
    try:
        _st = _os.stat(_file)
    except OSError:
        return []
    if _time.time() - _st.st_mtime > 86400:
        return []
    _key = (_st.st_mtime_ns, _st.st_size, _s_key, width, _file)
    if _fhs_cache["key"] == _key:
        return _fhs_cache["frags"]
    _max_lines = 0
    try:
        if _s_key is not None:
            _display = (_json.loads(open(_settings, encoding="utf-8").read()) or {}).get("display") or {}
            if _display.get("ui") is False:
                _fhs_cache["key"] = _key
                _fhs_cache["frags"] = []
                return []
            _max_lines = int(_display.get("uiMaxLines") or 0)
    except Exception:
        _max_lines = 0
    try:
        from prompt_toolkit.formatted_text import ANSI as _FHS_ANSI, to_formatted_text as _fhs_ft
        _raw = open(_file, encoding="utf-8", errors="replace").read()
        _lines = [l for l in _raw.splitlines() if l.strip()]
        if _max_lines > 0:
            _lines = _lines[:_max_lines]
    except Exception:
        return []
    _out = []
    for _i, _line in enumerate(_lines):
        try:
            _frags = _fhs_ft(_FHS_ANSI(_line))
        except Exception:
            continue
        if _i:
            _out.append(("", "\\n"))
        _out.extend(_frags)
    _fhs_cache["key"] = _key
    _fhs_cache["frags"] = _out
    return _out
# <<< freehand-statusline-ui <<<
'''

WINDOW_BLOCK = '''            # >>> freehand-statusline-ui-window >>>
            Window(FormattedTextControl(lambda: _fhs_status_fragments(self._width(), getattr(getattr(self.host, "dir", None), "name", None), self.host)), dont_extend_height=True, wrap_lines=True),
            # <<< freehand-statusline-ui-window <<<
'''

ANCHOR_IMPORT = "from freehand import meter\n"
ANCHOR_FOOTER = "            ConditionalContainer(Window(FormattedTextControl(self._footer), height=1),\n"


def find_tui_path() -> Path | None:
    for base in sys.path:
        cand = Path(base) / "freehand" / "tui.py"
        if cand.is_file():
            return cand
    return None


def strip_block(text: str, start: str, end: str) -> str:
    out: list[str] = []
    skip = False
    swallow_blank = False
    for line in text.splitlines(keepends=True):
        if swallow_blank:
            swallow_blank = False
            if line.strip() == "":
                continue
        if line.strip() == start:
            skip = True
            continue
        if skip:
            if line.strip() == end:
                skip = False
                swallow_blank = True
            continue
        out.append(line)
    return "".join(out)


def strip_all(text: str) -> str:
    return strip_block(strip_block(text, WSTART, WEND), START, END)


def compile_check(target: Path) -> str | None:
    import py_compile
    try:
        py_compile.compile(str(target), doraise=True)
        return None
    except Exception as exc:  # noqa: BLE001
        return str(exc)


def patch(target: Path) -> int:
    text = target.read_text(encoding="utf-8")
    cleaned = strip_all(text)
    if ANCHOR_IMPORT not in cleaned:
        print(f"anchor not found in {target}: import block", file=sys.stderr)
        return 1
    if ANCHOR_FOOTER not in cleaned:
        print(f"anchor not found in {target}: footer layout", file=sys.stderr)
        return 1
    bak = target.with_suffix(target.suffix + ".fhs.bak")
    if not bak.exists():
        shutil.copy2(target, bak)
    # Reset the module-level cache so a re-patch in the same process picks up the new function.
    new = cleaned.replace(ANCHOR_IMPORT, ANCHOR_IMPORT + IMPORT_BLOCK, 1)
    new = new.replace(ANCHOR_FOOTER, WINDOW_BLOCK + ANCHOR_FOOTER, 1)
    target.write_text(new, encoding="utf-8")
    err = compile_check(target)
    if err:
        target.write_text(text, encoding="utf-8")
        print(f"syntax check failed, reverted: {err}", file=sys.stderr)
        return 1
    print(f"patched {target}")
    return 0


def unpatch(target: Path) -> int:
    if not target.exists():
        print(f"not found: {target}", file=sys.stderr)
        return 1
    text = target.read_text(encoding="utf-8")
    new = strip_all(text)
    if new != text:
        target.write_text(new, encoding="utf-8")
        err = compile_check(target)
        if err:
            target.write_text(text, encoding="utf-8")
            print(f"syntax check failed, reverted: {err}", file=sys.stderr)
            return 1
        print(f"unpatched {target}")
        return 0
    # No markers in the file (never patched, or Freehand was upgraded since). Never overwrite it
    # with an old backup: it may be a newer Freehand release.
    print(f"no freehand-statusline-ui markers in {target}")
    return 0


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("action", nargs="?", choices=["patch", "unpatch", "status"], default="status")
    ap.add_argument("--target")
    ap.add_argument("--path", action="store_true")
    args = ap.parse_args(argv)
    target = Path(args.target) if args.target else find_tui_path()
    if args.path or target is None:
        print(str(target) if target else "")
        return 0 if target else 1
    if args.action == "patch":
        return patch(target)
    if args.action == "unpatch":
        return unpatch(target)
    text = target.read_text(encoding="utf-8") if target.exists() else ""
    print("patched" if START in text else "not patched")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
