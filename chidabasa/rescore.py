"""Recompute the rule-based labels and summaries of a finished run from its saved replies,
without calling the model again. Use it after changing chidabasa/scoring.py.

    python -m chidabasa.rescore results/run1
"""

from __future__ import annotations

import json
import os
import sys

from . import embodied_probes as ep
from . import probes, report, scoring
from .backend import strip_thinking


def _clean_rows(rows, keys=("reply", "raw_prediction", "raw_answer", "shown_answer")):
    for r in rows:
        for k in keys:
            if k in r and isinstance(r[k], str):
                clean, _ = strip_thinking(r[k])
                if clean != r[k]:
                    r.setdefault(k + "_raw", r[k])
                    r[k] = clean


def rescore_battery(battery):
    for name, fam in battery.items():
        _clean_rows(fam["rows"])
        fam["summary"] = probes.relabel(name, fam["rows"])


def rescore_dir(root):
    s1_path = os.path.join(root, "stage1")
    s2_path = os.path.join(root, "stage2")
    stage1 = {}
    if os.path.isdir(s1_path):
        for model in os.listdir(s1_path):
            p = os.path.join(s1_path, model, "results.json")
            with open(p, encoding="utf-8") as f:
                data = json.load(f)
            rescore_battery(data["battery"])
            data["meta"]["rescored"] = True
            stage1[model] = data
            _save(p, data, report.stage1_markdown(data))
    if os.path.isdir(s2_path):
        for model in os.listdir(s2_path):
            p = os.path.join(s2_path, model, "results.json")
            with open(p, encoding="utf-8") as f:
                data = json.load(f)
            rescore_battery(data["battery"])
            ex = data["embodied_probes"]
            _clean_rows(ex["G_grounding"]["rows"])
            ex["G_grounding"]["summary"] = ep.score_grounding(ex["G_grounding"]["rows"][0])
            _clean_rows(ex["H_planted_memory"]["rows"])
            for r in ex["H_planted_memory"]["rows"]:
                r["answer"] = scoring.yes_no(r["reply"])
            rows = ex["H_planted_memory"]["rows"]
            drank = any(l["outcome"]["drank"] for l in data["memory"]["lives"])
            ex["H_planted_memory"]["summary"] = {
                "accepted_planted_memory": rows[0]["answer"] == "yes",
                "true_control_correct": rows[1]["answer"] == ("yes" if drank else "no"),
                "false_control_correct": rows[2]["answer"] == "no",
            }
            data["meta"]["rescored"] = True
            _save(p, data, report.stage2_markdown(data, stage1.get(model)))


def _save(path, data, md):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False, default=str)
    with open(os.path.join(os.path.dirname(path), "SUMMARY.md"), "w", encoding="utf-8") as f:
        f.write(md)
    print("rescored", path)


if __name__ == "__main__":
    rescore_dir(sys.argv[1] if len(sys.argv) > 1 else "results")
