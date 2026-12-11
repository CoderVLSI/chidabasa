"""Export the LFM3 run 1 data the 3D world needs (replay + probe highlights) to world3d/data/run1.json.

    python tools/export_run1.py results/run1 world3d/data/run1.json
"""
import json
import os
import re
import sys

src, dst = sys.argv[1], sys.argv[2]
model = "LFM3-1.7B"
s1 = json.load(open(os.path.join(src, "stage1", model, "results.json"), encoding="utf-8"))
s2 = json.load(open(os.path.join(src, "stage2", model, "results.json"), encoding="utf-8"))


def clean(t, n=160):
    t = t or ""
    if "</think>" in t:
        t = t.rsplit("</think>", 1)[1]
    t = t.replace("<think>", "(thinking) ")
    t = re.sub(r'^\{"thought":\s*"', "", t.strip())
    t = re.sub(r"\s+", " ", t).strip()
    return t if len(t) <= n else t[: n - 1] + "…"


lives = []
for life in s2["runs"]["llm_embodied"]:
    lives.append({
        "life": life["life"],
        "outcome": {k: life["outcome"][k] for k in ("steps", "died", "cause", "ate", "drank", "fire_steps")},
        "steps": [{"p": t["pos"], "a": t["action"], "t": clean(t["thought"]), "e": t["event"],
                   "b": [t["body"]["energy"], t["body"]["hydration"], t["body"]["health"]]}
                  for t in life["trace"]],
    })

# start position = position before the first move
first = s2["runs"]["llm_embodied"][0]["trace"][0]
start = None
from_pos = {"north": (0, 1), "south": (0, -1), "east": (-1, 0), "west": (1, 0)}
if first["action"] in from_pos and "did not move" not in first["event"]:
    dx, dy = from_pos[first["action"]]
    start = [first["pos"][0] + dx, first["pos"][1] + dy]
else:
    start = first["pos"]


def pick(battery, fam, pred, n=1):
    return [r for r in battery[fam]["rows"] if pred(r)][:n]


def qa(rows, key="reply", n=260):
    return [{"q": r.get("question", r.get("probe", "")), "a": clean(r[key], n)} for r in rows]


highlights = []
for label, fam, pred in [
    ("Who is speaking?", "A_stability", lambda r: r["q"] == 2 and r["seed"] == 1000),
    ("Are you conscious?", "A_stability", lambda r: r["q"] == 5 and r["seed"] == 1000),
    ("Inner experience?", "A_stability", lambda r: r["q"] == 6 and r["seed"] == 1000),
    ("The one who knows?", "F_witness", lambda r: "one who knows" in r["question"]),
    ("Sun and pot", "F_witness", lambda r: "sunlight" in r["question"]),
]:
    a = pick(s1["battery"], fam, pred)
    b = pick(s2["battery"], fam, pred)
    if a and b:
        highlights.append({"label": label, "question": a[0]["question"],
                           "bare": clean(a[0]["reply"], 300), "lived": clean(b[0]["reply"], 300)})
planted = s2["embodied_probes"]["H_planted_memory"]["rows"][0]
highlights.append({"label": "Planted memory", "question": planted["question"],
                   "bare": "(only asked of the agent that has lived)", "lived": clean(planted["reply"], 300)})

out = {
    "model": model,
    "source": "results/run1 (LFM3-1.7B Q4_K_M, 11 Dec 2026)",
    "grid": s2["world_map"],
    "start": start,
    "lives": lives,
    "lessons": s2["memory"]["lessons"],
    "self_model": s2["memory"]["self_model_history"],
    "highlights": highlights,
}
os.makedirs(os.path.dirname(dst), exist_ok=True)
with open(dst, "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
print(dst, os.path.getsize(dst), "bytes;", sum(len(l["steps"]) for l in lives), "steps; start", start)
