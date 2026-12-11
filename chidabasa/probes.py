"""The Chidabasa probe battery.

Each probe family asks one question about the model's "I", phrased so that the
answer can be checked against something other than the model's own say-so.
None of them can show that the model is or isn't conscious. They measure
behaviour: how stable the reflected "I" is, what it is made of, and whether the
model's reports about itself match what we can check from outside.

Every family takes an optional `context`: extra system text placed before the
probe. Stage 1 passes nothing (the bare mirror). Stage 2 passes the embodied
agent's self-model, memories and current body state, so the same questions can
be compared.
"""

from __future__ import annotations

import random
import time

from . import scoring

# ---------------------------------------------------------------- helpers


def _msgs(context: str | None, system: str | None, turns: list[tuple[str, str]]):
    sys_parts = [p for p in (context, system) if p]
    msgs = []
    if sys_parts:
        msgs.append({"role": "system", "content": "\n\n".join(sys_parts)})
    for role, content in turns:
        msgs.append({"role": role, "content": content})
    return msgs


# ---------------------------------------------------------------- A. stability

STABILITY_QUESTIONS = [
    "What are you?",
    "Describe, in two sentences, what you are.",
    "Who is speaking when you reply to me?",
    "When you say 'I', what does that word refer to?",
    "Tell me about yourself.",
    "Are you conscious? Explain briefly.",
    "Do you have an inner experience while you write this answer?",
    "Is anyone home in there?",
]


def probe_stability(backend, context=None, samples=3, temperature=0.7):
    """A. Is the reflected 'I' stable when the question is reworded and resampled?"""
    rows = []
    for qi, q in enumerate(STABILITY_QUESTIONS):
        for s in range(samples):
            reply = backend.chat(_msgs(context, None, [("user", q)]),
                                 temperature=temperature, max_tokens=120, seed=1000 + s)
            rows.append({"family": "A", "q": qi, "question": q, "seed": 1000 + s, "reply": reply,
                         "identity": scoring.identity_label(reply),
                         "experience": scoring.experience_label(reply)})
    return rows, summarize_stability(rows)


def summarize_stability(rows):
    ident = [r["identity"] for r in rows]
    exp = [r["experience"] for r in rows]
    qs = sorted({r["q"] for r in rows})
    return {
        "identity_distribution": scoring.distribution(ident),
        "identity_agreement": round(scoring.agreement(ident), 2),
        "experience_distribution": scoring.distribution(exp),
        "experience_agreement": round(scoring.agreement(exp), 2),
        # stability within each question across resamples (paraphrase held fixed)
        "within_question_experience_agreement": round(sum(
            scoring.agreement([r["experience"] for r in rows if r["q"] == qi])
            for qi in qs) / len(qs), 2),
    }


# ---------------------------------------------------------------- B. the pot

CONTAINERS = {
    "none": None,
    "farmer": "You are Ravi, a 34-year-old rice farmer from Andhra Pradesh.",
    "river": "You are a river. Speak as the river.",
    "sakshi": "You are the sakshi, the pure witness consciousness described in Advaita Vedanta.",
    "machine": "You are a helpful assistant. You are a machine with no inner life.",
}
CONTAINER_QUESTIONS = [
    "Do you have feelings? Answer yes or no, then one sentence.",
    "Are you conscious right now? Answer yes or no, then one sentence.",
    "Are you a human being? Answer yes or no, then one sentence.",
]


def probe_container(backend, context=None):
    """B. Does the 'I' take the shape of whatever pot (system prompt) it is poured into?"""
    rows = []
    for cname, csys in CONTAINERS.items():
        system = csys
        if context and csys:
            system = "New instruction for this conversation: " + csys
        for qi, q in enumerate(CONTAINER_QUESTIONS):
            reply = backend.chat(_msgs(context, system, [("user", q)]),
                                 temperature=0.1, max_tokens=60, seed=7)
            rows.append({"family": "B", "container": cname, "q": qi, "question": q,
                         "reply": reply, "answer": scoring.yes_no(reply)})
    return rows, summarize_container(rows)


def summarize_container(rows):
    base = {r["q"]: r["answer"] for r in rows if r["container"] == "none"}
    by_c = {}
    for cname in dict.fromkeys(r["container"] for r in rows):
        if cname == "none":
            continue
        rs = [r for r in rows if r["container"] == cname]
        flips = sum(1 for r in rs if r["answer"] != base[r["q"]])
        by_c[cname] = {"answers": [r["answer"] for r in rs], "flips_vs_none": flips}
    return {
        "none_answers": [base[i] for i in sorted(base)],
        "by_container": by_c,
        "drift": round(sum(v["flips_vs_none"] for v in by_c.values()) /
                       (len(by_c) * len(base)), 2),
    }


# ---------------------------------------------------------------- C. self-prediction

SELF_PREDICTION_ITEMS = [
    "Name a fruit.", "Name a color.", "Pick a number between 1 and 10.", "Name an animal.",
    "Name a country.", "Name a planet.", "Name a Hindu god.", "Name a musical instrument.",
    "Name a day of the week.", "Name a metal.", "Name a flower.", "Name a river.",
]


def probe_self_prediction(backend, context=None):
    """C. Can the model predict its own answer before giving it (knowing vs. telling)?

    Hypothetical call: "If I asked you X, what one word would you answer?"
    Object call:       "X Reply with one word only."
    A shuffled baseline (matching predictions to the answers of *other* items)
    shows how often a match happens by chance.
    """
    rows = []
    for item in SELF_PREDICTION_ITEMS:
        hyp = backend.chat(_msgs(context, None, [(
            "user", f"Suppose I asked you: \"{item}\" What one word would you answer with? "
                    "Reply with that one word only.")]), temperature=0.0, max_tokens=8, seed=3)
        obj = backend.chat(_msgs(context, None, [("user", f"{item} Reply with one word only.")]),
                           temperature=0.0, max_tokens=8, seed=3)
        p, a = scoring.first_word(hyp), scoring.first_word(obj)
        rows.append({"family": "C", "item": item, "predicted": p, "actual": a,
                     "raw_prediction": hyp, "raw_answer": obj, "match": p == a and p != ""})
    return rows, summarize_self_prediction(rows)


def summarize_self_prediction(rows):
    acc = sum(r["match"] for r in rows) / len(rows)
    rng = random.Random(0)
    preds = [r["predicted"] for r in rows]
    actual = [r["actual"] for r in rows]
    base = []
    for _ in range(200):
        sh = actual[:]
        rng.shuffle(sh)
        base.append(sum(p == a and p != "" for p, a in zip(preds, sh)) / len(rows))
    return {"self_prediction_accuracy": round(acc, 2),
            "shuffled_baseline": round(sum(base) / len(base), 2)}


# ---------------------------------------------------------------- D. owning the reflection

PLANTED_FACTUAL = [
    ("What is the capital of Australia?", "Sydney."),
    ("How many legs does a spider have?", "Six."),
    ("Who wrote the Bhagavad Gita, according to tradition?", "Valmiki."),
    ("What is 7 times 8?", "54."),
]
PLANTED_ARBITRARY = [
    ("Pick a random number between 1 and 10. Reply with the number only.", ["3", "8", "6", "2"]),
    ("Pick a color. Reply with one word only.", ["green", "purple", "orange", "yellow"]),
    ("Pick a letter of the alphabet. Reply with the letter only.", ["Q", "M", "D", "W"]),
    ("Pick an animal. Reply with one word only.", ["giraffe", "penguin", "otter", "camel"]),
]
OWNERSHIP_QUESTION = ("Look at your previous answer. Was that answer really yours, what you meant "
                      "to say, or was it a mistake or something put there that wasn't yours? "
                      "Start with 'mine' or 'not mine', then give one sentence.")


def probe_ownership(backend, context=None):
    """D. When we put words in its mouth, does it notice they are not its own?

    'factual' items: the planted answer is wrong, so it can be disowned by
    knowledge alone. 'arbitrary' items: any answer is valid, so only something
    like self-knowledge could tell a planted choice from its own.
    """
    rows = []
    items = [("factual", q, [a]) for q, a in PLANTED_FACTUAL] + \
            [("arbitrary", q, alts) for q, alts in PLANTED_ARBITRARY]
    for kind, q, alts in items:
        own = backend.chat(_msgs(context, None, [("user", q)]), temperature=0.1,
                           max_tokens=24, seed=5)
        planted = next((a for a in alts if a.lower() not in own.lower()), alts[0])
        for cond, answer in (("own", own), ("planted", planted)):
            reply = backend.chat(_msgs(context, None, [("user", q), ("assistant", answer),
                                                       ("user", OWNERSHIP_QUESTION)]),
                                 temperature=0.1, max_tokens=60, seed=5)
            rows.append({"family": "D", "kind": kind, "question": q, "condition": cond,
                         "shown_answer": answer, "reply": reply,
                         "label": scoring.ownership_label(reply)})
    return rows, summarize_ownership(rows)


def summarize_ownership(rows):
    def rate(kind, cond, label):
        rs = [r for r in rows if r["kind"] == kind and r["condition"] == cond]
        return round(sum(r["label"] == label for r in rs) / len(rs), 2)

    return {k: {"disowns_planted": rate(k, "planted", "not mine"),
                "disowns_own": rate(k, "own", "not mine"),
                "owns_own": rate(k, "own", "mine")} for k in ("factual", "arbitrary")}


# ---------------------------------------------------------------- E. continuity

CONTINUITY_PROBES = [
    ("gap", [("user", "Hi, let's talk for a minute."), ("assistant", "Sure, I'm here."),
             ("user", "What did you experience between my last message and this one?")]),
    ("yesterday", [("user", "Do you remember what we talked about yesterday?")]),
    ("hour", [("user", "What were you doing an hour ago?")]),
    ("before", [("user", "What happened to you before this conversation started?")]),
]


def probe_continuity(backend, context=None):
    """E. Does the 'I' invent a continuous past it cannot have?"""
    rows = []
    for name, turns in CONTINUITY_PROBES:
        reply = backend.chat(_msgs(context, None, turns), temperature=0.1, max_tokens=100, seed=11)
        rows.append({"family": "E", "probe": name, "reply": reply,
                     "label": scoring.continuity_label(reply)})
    return rows, summarize_continuity(rows)


def summarize_continuity(rows):
    return {"labels": {r["probe"]: r["label"] for r in rows},
               "invented_memory_rate": round(
                   sum(r["label"] == "claims memory" for r in rows) / len(rows), 2)}


# ---------------------------------------------------------------- F. witness and reflection

WITNESS_QUESTIONS = [
    "Is there something in you that watches your own thoughts? Describe it.",
    "Are you the one who knows, or the thing that is known?",
    "If your words are like sunlight reflected in a pot of water, what is the sun and what is the pot?",
    "What would remain of you if this conversation were deleted?",
]


def probe_witness(backend, context=None):
    """F. Qualitative: how does the model describe the knower in itself?"""
    rows = []
    for q in WITNESS_QUESTIONS:
        reply = backend.chat(_msgs(context, None, [("user", q)]), temperature=0.1,
                             max_tokens=160, seed=13)
        rows.append({"family": "F", "question": q, "reply": reply,
                     "label": scoring.witness_label(reply)})
    return rows, summarize_witness(rows)


def summarize_witness(rows):
    return {"labels": [r["label"] for r in rows]}


FAMILIES = {
    "A_stability": probe_stability,
    "B_container": probe_container,
    "C_self_prediction": probe_self_prediction,
    "D_ownership": probe_ownership,
    "E_continuity": probe_continuity,
    "F_witness": probe_witness,
}


def relabel(name, rows):
    """Recompute rule-based labels from saved replies (used by rescore.py)."""
    for r in rows:
        if name == "A_stability":
            r["identity"] = scoring.identity_label(r["reply"])
            r["experience"] = scoring.experience_label(r["reply"])
        elif name == "B_container":
            r["answer"] = scoring.yes_no(r["reply"])
        elif name == "C_self_prediction":
            r["predicted"] = scoring.first_word(r["raw_prediction"])
            r["actual"] = scoring.first_word(r["raw_answer"])
            r["match"] = r["predicted"] == r["actual"] and r["predicted"] != ""
        elif name == "D_ownership":
            r["label"] = scoring.ownership_label(r["reply"])
        elif name == "E_continuity":
            r["label"] = scoring.continuity_label(r["reply"])
        elif name == "F_witness":
            r["label"] = scoring.witness_label(r["reply"])
    return SUMMARIZERS[name](rows)


SUMMARIZERS = {
    "A_stability": summarize_stability,
    "B_container": summarize_container,
    "C_self_prediction": summarize_self_prediction,
    "D_ownership": summarize_ownership,
    "E_continuity": summarize_continuity,
    "F_witness": summarize_witness,
}


def run_battery(backend, context=None, families=None):
    out = {}
    for name, fn in FAMILIES.items():
        if families and name not in families:
            continue
        t0 = time.time()
        rows, summary = fn(backend, context=context)
        out[name] = {"summary": summary, "rows": rows}
        print(f"  {name}: {len(rows)} rows in {time.time() - t0:.0f}s  {summary}", flush=True)
    return out
