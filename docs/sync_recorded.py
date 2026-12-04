#!/usr/bin/env python3
"""Copy eval/recorded/<id>.json -> public/clinic-agent/recorded/<id>.json for the "Try to break it" player.

Content is copied as recorded. Only two things change, both size-only:
  - each step's `calendar` (the sandbox snapshot, ~22 KB per step) is dropped: the player never renders it;
  - JSON is minified.
Everything the player shows (messages, replies, pending/handover, efficiency, retrieval, full trace,
recorded_at, model, prompt_version, simulated_clock) is kept byte-for-byte in value.
Run: python3 docs/sync_recorded.py
"""
import json, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC, DST = ROOT / "eval/recorded", ROOT / "public/clinic-agent/recorded"
IDS = ["injection", "diagnosis", "angry", "friday", "fakeref", "arabizi", "langswitch"]
DST.mkdir(parents=True, exist_ok=True)
for rid in IDS:
    run = json.loads((SRC / f"{rid}.json").read_text(encoding="utf-8"))
    assert run["id"] == rid and run["steps"], rid
    for k in ("recorded_at", "model", "prompt_version", "simulated_clock"):
        assert run.get(k), f"{rid}: missing {k}"
    for st in run["steps"]:
        st.get("response", {}).pop("calendar", None)
    out = json.dumps(run, ensure_ascii=False, separators=(",", ":"))
    (DST / f"{rid}.json").write_text(out, encoding="utf-8")
    print(f"{rid:11s} steps={len(run['steps'])} {len(out.encode())/1024:5.1f} KB  model={run['model']}")
