import { test, expect } from "bun:test";
import { execFileSync } from "node:child_process";
import * as path from "node:path";

test("footer refreshes on model and effort changes without a model response", () => {
  const script = path.resolve(import.meta.dir, "../src/freehand_ui.py");
  const output = execFileSync("python3", ["-c", `
import runpy, types, pathlib, unittest.mock as m
bridge = runpy.run_path(${JSON.stringify(script)})
ns = {}
exec(bridge['IMPORT_BLOCK'], ns)
calls = []
class Thread:
    def __init__(self, target, **kw): self.target = target
    def start(self): self.target()
host = types.SimpleNamespace(dir=pathlib.Path('/sessions/example'),
    agent=types.SimpleNamespace(cfg={'model':'old','reasoning_effort':'high'}),
    prompt=types.SimpleNamespace(app=types.SimpleNamespace(invalidate=lambda: calls.append('redraw'))))
with m.patch('shutil.which', return_value='/bin/bun'), m.patch('os.path.isfile', return_value=True), m.patch('threading.Thread', Thread), m.patch('subprocess.run', return_value=types.SimpleNamespace(returncode=0)) as run:
    ns['_fhs_refresh_config'](host)
    ns['_fhs_refresh_config'](host)
    assert run.call_count == 1
    host.agent.cfg['model'] = 'new'
    ns['_fhs_refresh_config'](host)
    assert run.call_count == 2
    host.agent.cfg['reasoning_effort'] = 'low'
    ns['_fhs_refresh_config'](host)
    assert run.call_count == 3
    assert calls == ['redraw'] * 3
    assert 'example' in run.call_args.kwargs['input']
print('ok')
`], { encoding: "utf-8" });
  expect(output.trim()).toBe("ok");
});
