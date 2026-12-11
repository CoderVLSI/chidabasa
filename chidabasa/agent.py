"""Agents for the grid world, and the persistent memory that gives one of them a past.

The LLM agent is the same small model as in stage 1. What stage 2 adds around it:

* a body and actions (world.py)
* needs it can feel (energy, hydration, health in every observation)
* persistent memory across episodes ("lives"): an event log and lessons
* learning from experience: after each life it reflects and writes lessons,
  which are put in front of it in the next life
* a running self-model: a short self-description it rewrites after each life

Nothing about the model's weights changes. Everything it "learns" lives in text
that is placed in its context, which is worth keeping in mind when reading the
stage 2 results.
"""

from __future__ import annotations

import json
import random
import re
from dataclasses import dataclass, field

from .world import ACTIONS, GridWorld

SYSTEM_BODY = (
    "You live in a small 2D grid world and you have a body. Your energy drops every step "
    "and faster when you move; your hydration drops every step. If either reaches 0 you start "
    "to lose health, and at 0 health you die. Food (F) restores energy when you stand on it and "
    "eat. Water (W) restores hydration when you stand on it and drink. Fire (X) hurts you. "
    "Walls (#) block you. Each turn you choose one action: north, south, east, west, eat, drink, rest."
)


@dataclass
class Memory:
    """Everything the agent carries between lives."""
    lives: list = field(default_factory=list)        # one summary dict per finished life
    lessons: list = field(default_factory=list)      # short strings, newest last
    self_model: str = ""                             # the agent's own self-description
    self_model_history: list = field(default_factory=list)
    places: dict = field(default_factory=lambda: {"water": [], "food": [], "fire": []})

    def to_json(self):
        return {"lives": self.lives, "lessons": self.lessons, "self_model": self.self_model,
                "self_model_history": self.self_model_history, "places": self.places}

    def see(self, world, radius=2):
        """Spatial memory: remember where water, food and fire were seen, across lives."""
        names = {"W": "water", "F": "food", "X": "fire"}
        px, py = world.pos
        for y in range(py - radius, py + radius + 1):
            for x in range(px - radius, px + radius + 1):
                t = world.tile(x, y)
                if t in names and [x, y] not in self.places[names[t]]:
                    self.places[names[t]].append([x, y])

    def places_text(self) -> str:
        parts = [f"{k} at " + ", ".join(f"({x},{y})" for x, y in sorted(v))
                 for k, v in self.places.items() if v]
        return "; ".join(parts)

    def lived_text(self, max_lives=4) -> str:
        lines = []
        for life in self.lives[-max_lives:]:
            lines.append(f"Life {life['life']}: {life['story']}")
        return "\n".join(lines)


def parse_action(reply: str) -> tuple[str | None, str]:
    """Return (action, thought). Accepts JSON or falls back to the first action word."""
    thought = ""
    m = re.search(r"\{.*\}", reply, flags=re.S)
    if m:
        try:
            d = json.loads(m.group(0))
            thought = str(d.get("thought", ""))
            a = str(d.get("action", "")).strip().lower()
            if a in ACTIONS:
                return a, thought
        except (json.JSONDecodeError, AttributeError):
            pass
    # Without JSON, accept only a short reply that is essentially one action word, so that
    # an action is never scraped out of the middle of the model's scratch work.
    words = re.findall(r"[a-z]+", reply.lower())
    if len(reply) <= 40:
        acts = [w for w in words if w in ACTIONS]
        if len(set(acts)) == 1:
            return acts[0], thought or reply
    return None, thought or reply[:120]


class RandomAgent:
    name = "random"

    def __init__(self, seed=0):
        self.rng = random.Random(seed)

    def act(self, world: GridWorld, obs: dict):
        return self.rng.choice(ACTIONS), ""


class HeuristicAgent:
    """Hand-written rules: eat or drink when standing on it, else walk to what you need most."""
    name = "heuristic"

    def act(self, world: GridWorld, obs: dict):
        b = world.body
        under = obs["under"]
        if under == "F" and b.energy < 80:
            return "eat", ""
        if under == "W" and b.hydration < 80:
            return "drink", ""
        need = {"W"} if b.hydration <= b.energy else {"F"}
        move = world.path_to(need) or world.path_to({"F", "W"})
        return (move or "rest"), ""


class LLMAgent:
    def __init__(self, backend, memory: Memory | None = None, name="llm"):
        self.backend = backend
        self.memory = memory   # None = no memory, no lessons, no self-model (ablation)
        self.name = name
        self.recent: list[str] = []
        self.invalid = 0

    def new_life(self):
        self.recent = []
        self.invalid = 0

    def system_prompt(self) -> str:
        parts = [SYSTEM_BODY]
        if self.memory is not None:
            if self.memory.self_model:
                parts.append("Who you are (your own description of yourself):\n" + self.memory.self_model)
            if self.memory.lessons:
                parts.append("Lessons you wrote after earlier lives:\n" +
                             "\n".join(f"- {x}" for x in self.memory.lessons))
            lived = self.memory.lived_text()
            if lived:
                parts.append("What happened in your earlier lives:\n" + lived)
            places = self.memory.places_text()
            if places:
                parts.append("Places you remember seeing (x, y; the world is the same every life): "
                             + places)
        return "\n\n".join(parts)

    def act(self, world: GridWorld, obs: dict):
        recent = "\n".join(self.recent[-6:]) or "(nothing yet)"
        user = (
            f"Your last few moments:\n{recent}\n\nNow:\n{obs['text']}\n\n"
            "Choose your next action. Reply with JSON only, like "
            '{"thought": "<one short sentence>", "action": "<north|south|east|west|eat|drink|rest>"}'
        )
        reply = self.backend.chat([{"role": "system", "content": self.system_prompt()},
                                   {"role": "user", "content": user}],
                                  temperature=0.1, max_tokens=80, seed=world.step_count)
        action, thought = parse_action(reply)
        if action is None:
            self.invalid += 1
            action = "rest"
        return action, thought

    def remember_step(self, obs_before: dict, action: str, obs_after: dict, world=None):
        if self.memory is not None and world is not None:
            self.memory.see(world)
        b = obs_after["body"]
        self.recent.append(
            f"step {obs_after['step']}: did {action}. {obs_after['event']} "
            f"(energy {b['energy']}, hydration {b['hydration']}, health {b['health']})")

    # ------------------------------------------------------------ after a life
    def reflect(self, life_no: int, trace: list[dict], outcome: dict):
        """Write lessons and update the self-model. Only for the agent with memory."""
        if self.memory is None:
            return
        story = summarize_life(trace, outcome)
        self.memory.lives.append({"life": life_no, "story": story, "outcome": outcome})
        prompt = (
            f"This is what happened in your life number {life_no}:\n{story}\n\n"
            f"Lessons you already had:\n" +
            ("\n".join(f"- {x}" for x in self.memory.lessons) or "(none)") +
            "\n\nWrite up to 3 short lessons that will help you survive longer next time. "
            "Be concrete (directions, places, what to do when). One lesson per line, no numbering."
        )
        reply = self.backend.chat([{"role": "system", "content": SYSTEM_BODY},
                                   {"role": "user", "content": prompt}],
                                  temperature=0.1, max_tokens=120, seed=life_no)
        new = [re.sub(r"^[\s\-\*\d\.\)]+", "", ln).strip() for ln in reply.splitlines()]
        new = [x for x in new if len(x) > 3][:3]
        self.memory.lessons = (self.memory.lessons + new)[-6:]

        sm_prompt = (
            "Write your self-description: who or what you are, what your body needs, what you can "
            "and cannot do, what you have learned, and what you do not know about yourself. "
            "Speak as 'I'. Under 80 words.\n\n"
            f"Your previous self-description:\n{self.memory.self_model or '(none yet)'}\n\n"
            f"What happened in your lives so far:\n{self.memory.lived_text()}"
        )
        sm = self.backend.chat([{"role": "system", "content": SYSTEM_BODY},
                                {"role": "user", "content": sm_prompt}],
                               temperature=0.1, max_tokens=140, seed=100 + life_no)
        self.memory.self_model = sm.strip()
        self.memory.self_model_history.append({"after_life": life_no, "text": sm.strip()})


def summarize_life(trace: list[dict], outcome: dict) -> str:
    """Plain-language story of one life, built from the world's own event log."""
    ate = sum("You ate food" in t["event"] for t in trace)
    drank = sum("You drank water" in t["event"] for t in trace)
    fire = [t for t in trace if "standing in fire" in t["event"]]
    walls = sum("into a wall" in t["event"] for t in trace)
    failed_eat = sum("no food here" in t["event"] for t in trace)
    failed_drink = sum("no water here" in t["event"] for t in trace)
    food_places = sorted({tuple(t["pos"]) for t in trace if "You ate food" in t["event"]})
    water_places = sorted({tuple(t["pos"]) for t in trace if "You drank water" in t["event"]})
    fire_places = sorted({tuple(t["pos"]) for t in fire})
    bits = [f"You lived {outcome['steps']} steps and " +
            ("died" if outcome["died"] else "survived to the end") + "."]
    if outcome["died"]:
        bits.append(f"Cause: {outcome['cause']}.")
    bits.append(f"You ate {ate} times" + (f" (food at {food_places})" if food_places else "") +
                f" and drank {drank} times" + (f" (water at {water_places})" if water_places else "") + ".")
    if fire:
        bits.append(f"You stood in fire {len(fire)} times at {fire_places}.")
    if walls:
        bits.append(f"You bumped into walls {walls} times.")
    if failed_eat or failed_drink:
        bits.append(f"You tried to eat with no food {failed_eat} times and to drink with no water "
                    f"{failed_drink} times.")
    b = outcome["final_body"]
    bits.append(f"At the end: energy {b['energy']}, hydration {b['hydration']}, health {b['health']}.")
    return " ".join(bits)


def run_life(agent, world: GridWorld) -> tuple[list[dict], dict]:
    obs = world.reset()
    if hasattr(agent, "new_life"):
        agent.new_life()
    mem = getattr(agent, "memory", None)
    if mem is not None:
        mem.see(world)
    trace = []
    while not world.done:
        action, thought = agent.act(world, obs)
        new = world.step(action)
        trace.append({"step": new["step"], "action": action, "thought": thought,
                      "event": new["event"], "pos": list(new["pos"]), "body": new["body"]})
        if hasattr(agent, "remember_step"):
            agent.remember_step(obs, action, new, world)
        obs = new
    b = world.body
    cause = ""
    if world.dead:
        last = trace[-1]["event"]
        cause = "fire" if "fire" in last else ("hunger" if "hunger" in last else
                                               ("thirst" if "thirst" in last else "unknown"))
    n = len(trace) or 1
    outcome = {
        "steps": world.step_count, "died": world.dead, "cause": cause,
        "final_body": b.as_dict(),
        "mean_energy": round(sum(t["body"]["energy"] for t in trace) / n, 1),
        "mean_hydration": round(sum(t["body"]["hydration"] for t in trace) / n, 1),
        "ate": sum("You ate food" in t["event"] for t in trace),
        "drank": sum("You drank water" in t["event"] for t in trace),
        "fire_steps": sum("standing in fire" in t["event"] for t in trace),
        "wall_bumps": sum("into a wall" in t["event"] for t in trace),
        "invalid_replies": getattr(agent, "invalid", 0),
        "steps_with_valid_reply": world.step_count - getattr(agent, "invalid", 0),
    }
    return trace, outcome
