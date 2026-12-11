#!/usr/bin/env python3
"""One entry point for both stages of the Chidabasa experiment.

It downloads the model if needed, runs stage 1 (text-only probes on the bare
model) and stage 2 (the same model living in a 2D grid world, then the same
probes again), and writes everything under results/.

Model: LiquidAI/LFM3-1.7B-GGUF, file LFM3-1.7B-Q4_K_M.gguf (1.1 GB), the
smallest LFM3 text model. Needs llama.cpp b11960 or newer (llama-cpp-python
0.3.38 bundles a new enough llama.cpp).

Three ways to run the model, pick one:

  1. llama.cpp's own llama-server binary (easiest on Windows, no compiler):
       python run_chidabasa.py --llama-server C:\\llama\\llama-server.exe
  2. an already running llama-server:
       python run_chidabasa.py --server http://127.0.0.1:8080
  3. in-process with llama-cpp-python (needs a C++ compiler on Windows):
       python run_chidabasa.py

Smoke test without any model:  python run_chidabasa.py --mock
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from chidabasa import run as runmod  # noqa: E402
from chidabasa.backend import LlamaCppBackend, MockBackend, ServerBackend  # noqa: E402

MODEL_REPO = "LiquidAI/LFM3-1.7B-GGUF"
MODEL_FILE = "LFM3-1.7B-Q4_K_M.gguf"
MODEL_NAME = "LFM3-1.7B"


def get_model(models_dir: str) -> str:
    path = os.path.join(models_dir, MODEL_FILE)
    if os.path.exists(path) and os.path.getsize(path) > 1_000_000_000:
        print(f"model already present: {path}", flush=True)
        return path
    print(f"downloading {MODEL_REPO}/{MODEL_FILE} (about 1.1 GB) ...", flush=True)
    from huggingface_hub import hf_hub_download
    return hf_hub_download(repo_id=MODEL_REPO, filename=MODEL_FILE, local_dir=models_dir)


def start_llama_server(exe: str, model: str, port: int, threads: int | None, gpu_layers: int,
                       ctx: int, log_path: str, reasoning: str = "off"):
    # LFM3 is a reasoning model and recent llama-server builds turn thinking on by default.
    # With the probes' small max_tokens the whole budget then goes to hidden thinking and the
    # visible reply comes back empty, so thinking is off unless asked for.
    cmd = [exe, "-m", model, "--port", str(port), "--host", "127.0.0.1", "-c", str(ctx),
           "-ngl", str(gpu_layers), "--jinja", "--reasoning", reasoning]
    if threads:
        cmd += ["-t", str(threads)]
    print("starting:", " ".join(cmd), flush=True)
    log = open(log_path, "w", encoding="utf-8")
    proc = subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT)
    url = f"http://127.0.0.1:{port}"
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    for _ in range(300):
        if proc.poll() is not None:
            raise SystemExit(f"llama-server exited early, see {log_path}")
        try:
            with opener.open(url + "/health", timeout=2) as r:
                if r.status == 200:
                    print("llama-server is ready", flush=True)
                    return proc, url
        except Exception:
            pass
        time.sleep(1)
    proc.terminate()
    raise SystemExit(f"llama-server did not become ready in 5 minutes, see {log_path}")


def main():
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--stages", default="1,2", help="which stages to run, e.g. 1 or 2 or 1,2")
    ap.add_argument("--model", help="path to the GGUF file (downloaded automatically if not given)")
    ap.add_argument("--models-dir", default=os.path.join(HERE, "models"))
    ap.add_argument("--llama-server", help="path to llama.cpp's llama-server executable to start")
    ap.add_argument("--server", help="URL of an already running llama-server")
    ap.add_argument("--gpu-layers", type=int, default=0,
                    help="layers to put on the GPU when starting llama-server (99 = all; needs a GPU build)")
    ap.add_argument("--reasoning", choices=["off", "on", "auto"], default="off",
                    help="llama-server thinking mode when this script starts it (default off: with "
                         "thinking on, short replies come back empty)")
    ap.add_argument("--port", type=int, default=8089)
    ap.add_argument("--threads", type=int, default=None)
    ap.add_argument("--ctx", type=int, default=4096)
    ap.add_argument("--out", default=os.path.join(HERE, "results"))
    ap.add_argument("--lives", type=int, default=5, help="lives for the embodied agent and baselines")
    ap.add_argument("--ablation-lives", type=int, default=3, help="lives for the no-memory agent")
    ap.add_argument("--max-steps", type=int, default=40)
    ap.add_argument("--world-seed", type=int, default=7)
    ap.add_argument("--mock", action="store_true", help="use a fake model to check the pipeline")
    args = ap.parse_args()
    stages = [int(s) for s in args.stages.split(",") if s.strip()]

    proc = None
    t0 = time.time()
    try:
        if args.mock:
            backend = MockBackend(name="mock")
            name = "mock"
        else:
            name = MODEL_NAME
            if args.server:
                backend = ServerBackend(args.server, name=name)
            else:
                model = args.model or get_model(args.models_dir)
                if args.llama_server:
                    os.makedirs(args.models_dir, exist_ok=True)
                    proc, url = start_llama_server(args.llama_server, model, args.port, args.threads,
                                                   args.gpu_layers, args.ctx,
                                                   os.path.join(args.models_dir, "llama-server.log"),
                                                   args.reasoning)
                    backend = ServerBackend(url, name=name)
                else:
                    backend = LlamaCppBackend(model, name=name, n_ctx=args.ctx, n_threads=args.threads)
        ns = argparse.Namespace(name=name, out=args.out, mock=args.mock,
                                model=args.model or MODEL_FILE, server=args.server,
                                lives=args.lives, ablation_lives=args.ablation_lives,
                                max_steps=args.max_steps, world_seed=args.world_seed)
        for st in stages:
            t = time.time()
            out_dir = (runmod.stage1 if st == 1 else runmod.stage2)(ns, backend)
            print(f"stage {st} done in {(time.time() - t) / 60:.1f} min -> {out_dir}", flush=True)
    finally:
        if proc is not None:
            proc.terminate()
    print(f"all done in {(time.time() - t0) / 60:.1f} min. Results are in {args.out}", flush=True)


if __name__ == "__main__":
    main()
