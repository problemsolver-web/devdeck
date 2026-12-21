#!/usr/bin/env python3
"""DevDeck rivals harness — multi-turn function simulator driver.

Reads JSON lines on stdin, writes one JSON object per line on stdout.

Commands:
  {"cmd": "init", "initial_config": {...}, "involved_classes": [...],
   "test_entry_id": "...", "long_context": false}
      -> {"ok": true}  (creates the simulated API instances for the task)
  {"cmd": "exec", "calls": ["cd(folder='document')", ...]}
      -> {"ok": true, "results": [...]}  (one result string per call)
  {"cmd": "ping"} -> {"ok": true}

Execution is the OFFICIAL BFCL multi-turn simulator
(bfcl_eval.eval_checker.multi_turn_eval.multi_turn_utils
.execute_multi_turn_func_call) — the same code the official
`bfcl evaluate` checker uses to produce ground-truth execution
results. State persists across calls within this process, which is
exactly the per-task state the official checker keeps.

The call strings this driver evaluates come from the model under
test (formatted by the harness from the model's structured tool
calls) and are evaluated by BFCL's own simulator code — the same
trust boundary as running `bfcl evaluate` itself. This driver never
touches the real filesystem, shell, or network.
"""
import json
import sys

try:
    from bfcl_eval.eval_checker.multi_turn_eval.multi_turn_utils import (
        execute_multi_turn_func_call,
    )
except Exception as exc:  # pragma: no cover - import failure is reported below
    print(json.dumps({"ok": False, "error": "cannot import bfcl_eval: %s" % exc}))
    sys.stdout.flush()
    sys.exit(2)

MODEL_NAME = "devdeck_harness"


def _init(msg):
    execute_multi_turn_func_call(
        [],
        msg.get("initial_config") or {},
        msg.get("involved_classes") or [],
        MODEL_NAME,
        msg.get("test_entry_id") or "unknown",
        long_context=bool(msg.get("long_context")),
        is_evaL_run=True,
    )
    return {"ok": True}


def _exec(msg, ctx):
    results, _instances = execute_multi_turn_func_call(
        msg.get("calls") or [],
        ctx["initial_config"],
        ctx["involved_classes"],
        MODEL_NAME,
        ctx["test_entry_id"],
        long_context=ctx["long_context"],
        is_evaL_run=True,
    )
    return {"ok": True, "results": [str(r) for r in results]}


def main():
    ctx = None
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except Exception as exc:
            print(json.dumps({"ok": False, "error": "bad JSON: %s" % exc}))
            sys.stdout.flush()
            continue
        cmd = msg.get("cmd")
        try:
            if cmd == "ping":
                out = {"ok": True}
            elif cmd == "init":
                ctx = {
                    "initial_config": msg.get("initial_config") or {},
                    "involved_classes": msg.get("involved_classes") or [],
                    "test_entry_id": msg.get("test_entry_id") or "unknown",
                    "long_context": bool(msg.get("long_context")),
                }
                out = _init(msg)
            elif cmd == "exec":
                if ctx is None:
                    out = {"ok": False, "error": "exec before init"}
                else:
                    out = _exec(msg, ctx)
            else:
                out = {"ok": False, "error": "unknown command: %r" % (cmd,)}
        except Exception as exc:
            out = {"ok": False, "error": "%s: %s" % (type(exc).__name__, exc)}
        print(json.dumps(out))
        sys.stdout.flush()


if __name__ == "__main__":
    main()
