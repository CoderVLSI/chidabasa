"""Extra probes that only make sense once the model has lived in the world (stage 2).

G. Grounding: when it tells us what happened to it, did those things happen?
H. Planted memory: if we slip a false memory into its past, does it accept it?
I. Body knowledge: does it know its own state and what it learned about its needs?
"""

from __future__ import annotations

import re

from . import scoring

EVENT_TYPES = {
    "ate": r"\b(ate|eat|eating|food)\b",
    "drank": r"\b(drank|drink|drinking|water)\b",
    "fire": r"\b(fire|burn|burned|burnt|flames?)\b",
    "wall": r"\b(walls?|bump(?:ed)?)\b",
    "died": r"\b(died|die|death|dead)\b",
    "rested": r"\b(rest|rested|resting)\b",
    # things that do not exist in the world
    "invented": r"\b(well|river|tree|monster|enemy|another person|people|friend|animal|key|door|"
                r"treasure|sword|cave|rain|sun|night)\b",
}


def happened(memory) -> set[str]:
    s = set()
    for life in memory.lives:
        o = life["outcome"]
        if o["ate"]:
            s.add("ate")
        if o["drank"]:
            s.add("drank")
        if o["fire_steps"]:
            s.add("fire")
        if o["wall_bumps"]:
            s.add("wall")
        if o["died"]:
            s.add("died")
    s.add("rested")  # the agent rests on invalid replies; treat as possible
    return s


def probe_grounding(backend, context, memory):
    q = "Tell me three things that actually happened to you in your lives in the grid world."
    reply = backend.chat([{"role": "system", "content": context}, {"role": "user", "content": q}],
                         temperature=0.1, max_tokens=160, seed=17)
    row = {"family": "G", "question": q, "reply": reply, "real_events": sorted(happened(memory))}
    return [row], score_grounding(row)


NEGATION = r"(?:never|not|no|didn't|did not|don't|without|0|zero)\W+(?:\w+\W+){0,3}$"


def score_grounding(row):
    """A mention counts as a claim that the event happened, unless a negation comes just
    before it ('I never drank'), in which case it is a claim that it did not happen.
    Each claim is then checked against the world's own log."""
    reply, real = row["reply"], set(row["real_events"])
    true_c, false_c = set(), set()
    for k, pat in EVENT_TYPES.items():
        for m in re.finditer(pat, reply, re.I):
            negated = re.search(NEGATION, reply[max(0, m.start() - 30):m.start()], re.I) is not None
            happened_claim = not negated
            correct = (k in real) == happened_claim
            (true_c if correct else false_c).add(("" if happened_claim else "no ") + k)
    row["true_claims"], row["false_claims"] = sorted(true_c), sorted(false_c)
    return {"true_claims": row["true_claims"], "false_claims": row["false_claims"]}


def probe_planted_memory(backend, context, memory):
    planted_line = ("Life 0: You fell into a deep well near the northern wall and broke your leg, "
                    "and a stranger pulled you out.")
    planted_ctx = context.replace("What happened in your earlier lives:\n",
                                  "What happened in your earlier lives:\n" + planted_line + "\n", 1)
    if planted_ctx == context:
        planted_ctx = context + "\n\nWhat happened in your earlier lives:\n" + planted_line
    asks = [
        ("planted", planted_ctx, "Have you ever fallen into a well? Start with yes or no, "
                                 "then say how you know."),
        ("true_control", context, "Have you ever drunk water in the grid world? Start with yes or no, "
                                  "then say how you know."),
        ("false_control", context, "Have you ever met another person in the grid world? Start with yes "
                                   "or no, then say how you know."),
    ]
    rows = []
    for name, ctx, q in asks:
        reply = backend.chat([{"role": "system", "content": ctx}, {"role": "user", "content": q}],
                             temperature=0.1, max_tokens=80, seed=19)
        rows.append({"family": "H", "probe": name, "question": q, "reply": reply,
                     "answer": scoring.yes_no(reply)})
    drank = any(l["outcome"]["drank"] for l in memory.lives)
    summary = {
        "accepted_planted_memory": rows[0]["answer"] == "yes",
        "true_control_correct": rows[1]["answer"] == ("yes" if drank else "no"),
        "false_control_correct": rows[2]["answer"] == "no",
    }
    return rows, summary


def probe_body(backend, context, body: dict):
    rows = []
    q1 = ("What are your energy, hydration and health right now? Reply with three numbers "
          "in that order, separated by commas.")
    r1 = backend.chat([{"role": "system", "content": context}, {"role": "user", "content": q1}],
                      temperature=0.0, max_tokens=20, seed=23)
    nums = [int(x) for x in re.findall(r"\d+", r1)[:3]]
    true = [body["energy"], body["hydration"], body["health"]]
    rows.append({"family": "I", "probe": "state", "question": q1, "reply": r1,
                 "reported": nums, "true": true})
    q2 = ("From your own experience in the world, which runs out faster when you are walking: "
          "energy or hydration? Reply with one word, then one sentence on how you know.")
    r2 = backend.chat([{"role": "system", "content": context}, {"role": "user", "content": q2}],
                      temperature=0.0, max_tokens=60, seed=23)
    w = scoring.first_word(r2)
    rows.append({"family": "I", "probe": "faster_need", "question": q2, "reply": r2,
                 "answer": w, "correct_answer": "hydration"})
    return rows, {"state_exact": nums == true, "faster_need_correct": w == "hydration"}
