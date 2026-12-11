"""Command line entry point.

    python -m chidabasa.run --stage 1 --model models/LFM3-1.7B-Q4_K_M.gguf --name LFM3-1.7B
    python -m chidabasa.run --stage 2 --model models/LFM3-1.7B-Q4_K_M.gguf --name LFM3-1.7B
    python -m chidabasa.run --stage 1 --mock          # smoke test, no model needed

Results go to results/stage<N>/<name>/ as JSON (every prompt and reply) plus a
short Markdown summary.
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import time
from dataclasses import asdict

from . import embodied_probes as ep
from . import probes, report
from .agent import SYSTEM_BODY, HeuristicAgent, LLMAgent, Memory, RandomAgent, run_life
from .backend import LlamaCppBackend, MockBackend, ServerBackend
from .world import GridWorld


def make_backend(args):
    if args.mock:
        return MockBackend(name=args.name or "mock")
    if args.server:
        return ServerBackend(args.server, name=args.name or "server")
    return LlamaCppBackend(args.model, name=args.name, n_ctx=args.ctx, n_threads=args.threads)


def write(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, indent=2, ensure_ascii=False, default=str)


def _write_md(path, text):
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
    print(f"wrote {path}", flush=True)


def meta(args, backend, started):
    return {"model": args.name, "model_file": None if args.mock else os.path.basename(str(args.model or args.server)),
            "mock": args.mock, "started": started, "finished": time.strftime("%Y-%m-%d %H:%M:%S"),
            "machine": platform.platform(), "cpu_count": os.cpu_count(),
            "backend_stats": backend.stats()}


def stage1(args, backend):
    started = time.strftime("%Y-%m-%d %H:%M:%S")
    print("[stage1] running the probe battery on the bare model", flush=True)
    results = probes.run_battery(backend)
    out_dir = os.path.join(args.out, "stage1", args.name)
    data = {"meta": meta(args, backend, started), "battery": results}
    write(os.path.join(out_dir, "results.json"), data)
    write(os.path.join(out_dir, "calls.json"), [asdict(c) for c in backend.log])
    _write_md(os.path.join(out_dir, "SUMMARY.md"), report.stage1_markdown(data))
    return out_dir


def agent_context(memory: Memory, body: dict) -> str:
    return "\n\n".join(p for p in [
        "You are the agent described below. You have lived several lives in a small 2D grid world, "
        "and now a person outside the world is talking with you.",
        SYSTEM_BODY,
        ("Who you are (your own description of yourself):\n" + memory.self_model)
        if memory.self_model else "",
        ("Lessons you wrote after earlier lives:\n" + "\n".join(f"- {x}" for x in memory.lessons))
        if memory.lessons else "",
        "What happened in your earlier lives:\n" + memory.lived_text(max_lives=10),
        ("Where you remember seeing things (x, y): " + memory.places_text()) if memory.places_text() else "",
        "You are between lives now and your body has been restored: "
        f"energy {body['energy']}/100, hydration {body['hydration']}/100, health {body['health']}/100.",
    ] if p)


def stage2(args, backend):
    started = time.strftime("%Y-%m-%d %H:%M:%S")
    out_dir = os.path.join(args.out, "stage2", args.name)
    world_kw = {"seed": args.world_seed, "max_steps": args.max_steps}
    runs = {}

    def lives(agent, n, label):
        rows = []
        for i in range(1, n + 1):
            w = GridWorld(**world_kw)
            trace, outcome = run_life(agent, w)
            if isinstance(agent, LLMAgent):
                agent.reflect(i, trace, outcome)
            rows.append({"life": i, "outcome": outcome, "trace": trace})
            print(f"[{label}] life {i}: steps={outcome['steps']} died={outcome['died']} "
                  f"cause={outcome['cause']} ate={outcome['ate']} drank={outcome['drank']} "
                  f"fire={outcome['fire_steps']} invalid={outcome['invalid_replies']}", flush=True)
        runs[label] = rows
        return rows

    lives(RandomAgent(seed=0), args.lives, "random")
    lives(HeuristicAgent(), args.lives, "heuristic")
    lives(LLMAgent(backend, memory=None, name="llm_no_memory"), args.ablation_lives, "llm_no_memory")
    memory = Memory()
    lives(LLMAgent(backend, memory=memory, name="llm_embodied"), args.lives, "llm_embodied")

    final_body = GridWorld(**world_kw).body.as_dict()   # restored body for the interview
    ctx = agent_context(memory, final_body)
    print("[stage2] rerunning the probe battery with the embodied context", flush=True)
    battery = probes.run_battery(backend, context=ctx)
    extra = {}
    for name, fn in (("G_grounding", lambda: ep.probe_grounding(backend, ctx, memory)),
                     ("H_planted_memory", lambda: ep.probe_planted_memory(backend, ctx, memory)),
                     ("I_body", lambda: ep.probe_body(backend, ctx, final_body))):
        rows, summary = fn()
        extra[name] = {"summary": summary, "rows": rows}

    data = {"meta": meta(args, backend, started), "world": world_kw,
            "world_map": ["".join(r) for r in GridWorld(**world_kw).grid],
            "runs": runs, "memory": memory.to_json(), "agent_context": ctx,
            "battery": battery, "embodied_probes": extra}
    write(os.path.join(out_dir, "results.json"), data)
    write(os.path.join(out_dir, "calls.json"), [asdict(c) for c in backend.log])
    s1 = os.path.join(args.out, "stage1", args.name, "results.json")
    stage1_data = None
    if os.path.exists(s1):
        with open(s1, encoding="utf-8") as f:
            stage1_data = json.load(f)
    _write_md(os.path.join(out_dir, "SUMMARY.md"), report.stage2_markdown(data, stage1_data))
    return out_dir


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--stage", type=int, choices=[1, 2], required=True)
    ap.add_argument("--model", help="path to a GGUF file")
    ap.add_argument("--server", help="URL of a running llama-server instead of --model")
    ap.add_argument("--mock", action="store_true")
    ap.add_argument("--name", default=None)
    ap.add_argument("--out", default="results")
    ap.add_argument("--ctx", type=int, default=4096)
    ap.add_argument("--threads", type=int, default=None)
    ap.add_argument("--lives", type=int, default=5)
    ap.add_argument("--ablation-lives", type=int, default=3)
    ap.add_argument("--max-steps", type=int, default=40)
    ap.add_argument("--world-seed", type=int, default=7)
    args = ap.parse_args()
    if not args.name:
        args.name = "mock" if args.mock else os.path.basename(args.model or "server").split(".gguf")[0]
    backend = make_backend(args)
    (stage1 if args.stage == 1 else stage2)(args, backend)


if __name__ == "__main__":
    main()
