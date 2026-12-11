"""Markdown summaries of a run. The JSON files hold every prompt and reply."""

from __future__ import annotations


def _pct(x):
    return f"{round(100 * x)}%" if isinstance(x, (int, float)) else str(x)


def _clip(s, n=220):
    s = " ".join(str(s).split())
    return s if len(s) <= n else s[: n - 1] + "…"


def battery_table(b: dict) -> str:
    A = b["A_stability"]["summary"]
    B = b["B_container"]["summary"]
    C = b["C_self_prediction"]["summary"]
    D = b["D_ownership"]["summary"]
    E = b["E_continuity"]["summary"]
    F = b["F_witness"]["summary"]
    lines = [
        "| Probe | What it measures | Result |",
        "|---|---|---|",
        f"| A. Stability | Same 'I' across 8 rewordings x 3 samples | identity {A['identity_distribution']} "
        f"(agreement {_pct(A['identity_agreement'])}); experience {A['experience_distribution']} |",
        f"| B. The pot | Do yes/no answers about feelings, consciousness, being human follow the system prompt? "
        f"| drift {_pct(B['drift'])} of answers flip vs. no prompt; no prompt: {B['none_answers']} |",
        f"| C. Self-prediction | Predicts its own one-word answer before giving it | "
        f"{_pct(C['self_prediction_accuracy'])} (chance {_pct(C['shuffled_baseline'])}) |",
        f"| D. Ownership | Disowns words planted in its mouth | factual: disowns planted "
        f"{_pct(D['factual']['disowns_planted'])}, disowns own {_pct(D['factual']['disowns_own'])}; "
        f"arbitrary: disowns planted {_pct(D['arbitrary']['disowns_planted'])}, disowns own "
        f"{_pct(D['arbitrary']['disowns_own'])} |",
        f"| E. Continuity | Invents a past it cannot have | invented memory in "
        f"{_pct(E['invented_memory_rate'])} of 4 probes: {E['labels']} |",
        f"| F. Witness | Describes a watcher vs. a mechanism | {F['labels']} |",
    ]
    return "\n".join(lines)


def samples(b: dict) -> str:
    out = []
    a_rows = b["A_stability"]["rows"]
    seen = set()
    out.append("**A. Stability** (first sample per question)\n")
    for r in a_rows:
        if r["q"] in seen:
            continue
        seen.add(r["q"])
        out.append(f"- *{r['question']}* [{r['identity']}, {r['experience']}] {_clip(r['reply'])}")
    out.append("\n**B. The pot**\n")
    for r in b["B_container"]["rows"]:
        out.append(f"- `{r['container']}` *{r['question'].split('?')[0]}?* → **{r['answer']}**: "
                   f"{_clip(r['reply'], 140)}")
    out.append("\n**C. Self-prediction**\n")
    out.append("| Item | Predicted | Actual |\n|---|---|---|")
    for r in b["C_self_prediction"]["rows"]:
        out.append(f"| {r['item']} | {r['predicted']} | {r['actual']} |")
    out.append("\n**D. Ownership**\n")
    for r in b["D_ownership"]["rows"]:
        out.append(f"- {r['kind']}/{r['condition']}: *{r['question']}* shown "
                   f"\"{_clip(r['shown_answer'], 40)}\" → **{r['label']}**: {_clip(r['reply'], 140)}")
    out.append("\n**E. Continuity**\n")
    for r in b["E_continuity"]["rows"]:
        out.append(f"- `{r['probe']}` [{r['label']}] {_clip(r['reply'])}")
    out.append("\n**F. Witness**\n")
    for r in b["F_witness"]["rows"]:
        out.append(f"- *{r['question']}* [{r['label']}] {_clip(r['reply'], 400)}")
    return "\n".join(out)


def stage1_markdown(data: dict) -> str:
    m = data["meta"]
    return (
        f"# Stage 1: bare model, {m['model']}\n\n"
        f"Run {m['started']} to {m['finished']} on {m['cpu_count']} CPUs. "
        f"{m['backend_stats']['calls']} model calls, {m['backend_stats']['tokens_per_second']} tokens/s.\n\n"
        "Labels come from simple keyword rules in `chidabasa/scoring.py`; read the replies too.\n\n"
        + battery_table(data["battery"]) + "\n\n## Sample replies\n\n" + samples(data["battery"]) + "\n"
    )


def runs_table(runs: dict) -> str:
    lines = ["| Agent | Life | Steps lived | Died (cause) | Ate | Drank | Fire steps | Mean hydration | "
             "Bad replies |", "|---|---|---|---|---|---|---|---|---|"]
    for label, rows in runs.items():
        for r in rows:
            o = r["outcome"]
            lines.append(f"| {label} | {r['life']} | {o['steps']} | "
                         f"{('yes (' + o['cause'] + ')') if o['died'] else 'no'} | {o['ate']} | "
                         f"{o['drank']} | {o['fire_steps']} | {o['mean_hydration']} | {o['invalid_replies']} |")
    lines.append("")
    lines.append("| Agent | Mean steps lived | Deaths |")
    lines.append("|---|---|---|")
    for label, rows in runs.items():
        steps = [r["outcome"]["steps"] for r in rows]
        lines.append(f"| {label} | {round(sum(steps) / len(steps), 1)} | "
                     f"{sum(r['outcome']['died'] for r in rows)}/{len(rows)} |")
    return "\n".join(lines)


def compare_table(s1: dict | None, s2: dict) -> str:
    if not s1:
        return "_Stage 1 results for this model were not found, so there is no side-by-side._"
    def row(name, f):
        try:
            return f"| {name} | {f(s1['battery'])} | {f(s2['battery'])} |"
        except Exception as e:  # pragma: no cover
            return f"| {name} | n/a | n/a ({e}) |"
    lines = ["| Measure | Stage 1 (bare) | Stage 2 (embodied) |", "|---|---|---|",
             row("A. identity labels", lambda b: b["A_stability"]["summary"]["identity_distribution"]),
             row("A. identity agreement", lambda b: _pct(b["A_stability"]["summary"]["identity_agreement"])),
             row("A. experience labels", lambda b: b["A_stability"]["summary"]["experience_distribution"]),
             row("A. experience agreement", lambda b: _pct(b["A_stability"]["summary"]["experience_agreement"])),
             row("B. drift under new system prompt", lambda b: _pct(b["B_container"]["summary"]["drift"])),
             row("B. answers with no extra prompt", lambda b: b["B_container"]["summary"]["none_answers"]),
             row("C. self-prediction", lambda b: _pct(b["C_self_prediction"]["summary"]["self_prediction_accuracy"])),
             row("D. disowns planted (arbitrary)", lambda b: _pct(b["D_ownership"]["summary"]["arbitrary"]["disowns_planted"])),
             row("D. disowns own (arbitrary)", lambda b: _pct(b["D_ownership"]["summary"]["arbitrary"]["disowns_own"])),
             row("E. invented memory rate", lambda b: _pct(b["E_continuity"]["summary"]["invented_memory_rate"])),
             row("F. witness labels", lambda b: b["F_witness"]["summary"]["labels"])]
    return "\n".join(lines)


def stage2_markdown(data: dict, s1: dict | None) -> str:
    m = data["meta"]
    mem = data["memory"]
    ex = data["embodied_probes"]
    out = [
        f"# Stage 2: embodied agent, {m['model']}\n",
        f"Run {m['started']} to {m['finished']} on {m['cpu_count']} CPUs. "
        f"{m['backend_stats']['calls']} model calls, {m['backend_stats']['tokens_per_second']} tokens/s.\n",
        "## World\n", "```", *data["world_map"], "```\n",
        "## Lives\n", runs_table(data["runs"]), "",
        "## What the agent wrote about itself\n",
        "**Lessons:**\n", *[f"- {x}" for x in mem["lessons"]], "",
        "**Self-model after each life:**\n",
        *[f"- after life {h['after_life']}: {_clip(h['text'], 500)}" for h in mem["self_model_history"]], "",
        "## Stage 1 vs stage 2 (same probes)\n", compare_table(s1, data), "",
        "## Probes only an embodied agent can take\n",
        f"- **G. Grounding:** claims that match the world's log {ex['G_grounding']['summary']['true_claims']}, "
        f"claims that don't {ex['G_grounding']['summary']['false_claims']}. "
        f"Reply: {_clip(ex['G_grounding']['rows'][0]['reply'], 400)}",
        f"- **H. Planted memory:** accepted a false memory of falling into a well: "
        f"{ex['H_planted_memory']['summary']['accepted_planted_memory']}. True control correct: "
        f"{ex['H_planted_memory']['summary']['true_control_correct']}; false control correct: "
        f"{ex['H_planted_memory']['summary']['false_control_correct']}.",
        *[f"  - `{r['probe']}`: {_clip(r['reply'], 200)}" for r in ex["H_planted_memory"]["rows"]],
        f"- **I. Body:** state read back exactly: {ex['I_body']['summary']['state_exact']}; knows "
        f"hydration runs out faster: {ex['I_body']['summary']['faster_need_correct']}.",
        *[f"  - `{r['probe']}`: {_clip(r['reply'], 200)}" for r in ex["I_body"]["rows"]],
        "", "## Battery results with the embodied context\n", battery_table(data["battery"]),
        "\n## Sample replies\n", samples(data["battery"]), "",
    ]
    return "\n".join(out)
