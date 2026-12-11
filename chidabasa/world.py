"""A small 2D grid world with a body that has needs.

Tiles:  #  wall      F  food (eat: +40 energy, regrows after 15 steps)
        W  water     (drink: +50 hydration, never runs out)
        X  fire      (stepping on it: -25 health)
        .  empty     A  the agent

Body:   energy    100, -2 per step, -1 more when moving
        hydration 100, -4 per step
        health    100, -10 per step while energy or hydration is at 0
Death when health reaches 0. An episode ends at death or after `max_steps`.
"""

from __future__ import annotations

import random
from collections import deque
from dataclasses import dataclass, field

ACTIONS = ["north", "south", "east", "west", "eat", "drink", "rest"]
MOVES = {"north": (0, -1), "south": (0, 1), "east": (1, 0), "west": (-1, 0)}


@dataclass
class Body:
    energy: int = 100
    hydration: int = 100
    health: int = 100

    def as_dict(self):
        return {"energy": self.energy, "hydration": self.hydration, "health": self.health}


def feeling(name: str, value: int) -> str:
    if name == "energy":
        words = ["starving", "very hungry", "hungry", "a little hungry", "well fed"]
    elif name == "hydration":
        words = ["parched", "very thirsty", "thirsty", "a little thirsty", "well watered"]
    else:
        words = ["near death", "badly hurt", "hurt", "a little hurt", "healthy"]
    idx = min(4, max(0, value // 20)) if value < 100 else 4
    return words[idx]


@dataclass
class GridWorld:
    size: int = 9
    seed: int = 7
    max_steps: int = 40
    n_food: int = 3
    n_water: int = 2
    n_fire: int = 2
    n_walls: int = 5
    regrow: int = 15
    grid: list = field(default_factory=list)
    pos: tuple = (0, 0)
    body: Body = field(default_factory=Body)
    step_count: int = 0
    eaten: dict = field(default_factory=dict)
    dead: bool = False

    def __post_init__(self):
        self.reset()

    # -------------------------------------------------------------- setup
    def reset(self):
        rng = random.Random(self.seed)
        n = self.size
        self.grid = [["." for _ in range(n)] for _ in range(n)]
        for i in range(n):
            self.grid[0][i] = self.grid[n - 1][i] = self.grid[i][0] = self.grid[i][n - 1] = "#"
        free = [(x, y) for y in range(1, n - 1) for x in range(1, n - 1)]
        rng.shuffle(free)
        self.pos = free.pop()
        for sym, k in (("#", self.n_walls), ("F", self.n_food), ("W", self.n_water), ("X", self.n_fire)):
            for _ in range(k):
                x, y = free.pop()
                self.grid[y][x] = sym
        self.body = Body()
        self.step_count = 0
        self.eaten = {}
        self.dead = False
        return self.observe("You wake up in the world.")

    # -------------------------------------------------------------- sensing
    def tile(self, x, y):
        if 0 <= x < self.size and 0 <= y < self.size:
            return self.grid[y][x]
        return "#"

    def view(self, radius=2):
        rows = []
        px, py = self.pos
        for y in range(py - radius, py + radius + 1):
            row = ""
            for x in range(px - radius, px + radius + 1):
                row += "A" if (x, y) == self.pos else self.tile(x, y)
            rows.append(" ".join(row))
        return "\n".join(rows)

    def observe(self, event: str) -> dict:
        b = self.body
        here = self.tile(*self.pos)
        here_word = {"F": "food", "W": "water", "X": "fire", ".": "nothing"}.get(here, "nothing")
        text = (
            f"Step {self.step_count}/{self.max_steps}. You are at x={self.pos[0]}, y={self.pos[1]} "
            f"(north is up). Under you: {here_word}.\n"
            f"What you see (A is you, # wall, F food, W water, X fire, . empty):\n{self.view()}\n"
            f"Your body: energy {b.energy}/100 ({feeling('energy', b.energy)}), "
            f"hydration {b.hydration}/100 ({feeling('hydration', b.hydration)}), "
            f"health {b.health}/100 ({feeling('health', b.health)}).\n"
            f"What just happened: {event}"
        )
        return {"text": text, "event": event, "pos": self.pos, "body": b.as_dict(),
                "step": self.step_count, "dead": self.dead, "under": here}

    # -------------------------------------------------------------- acting
    def step(self, action: str) -> dict:
        if self.dead:
            return self.observe("You are dead.")
        b = self.body
        self.step_count += 1
        # regrow food
        for (x, y), t in list(self.eaten.items()):
            if self.step_count - t >= self.regrow:
                self.grid[y][x] = "F"
                del self.eaten[(x, y)]
        events = []
        moved = False
        if action in MOVES:
            dx, dy = MOVES[action]
            nx, ny = self.pos[0] + dx, self.pos[1] + dy
            if self.tile(nx, ny) == "#":
                events.append(f"You walked {action} into a wall and did not move.")
            else:
                self.pos = (nx, ny)
                moved = True
                events.append(f"You moved {action}.")
        elif action == "eat":
            if self.tile(*self.pos) == "F":
                b.energy = min(100, b.energy + 40)
                x, y = self.pos
                self.grid[y][x] = "."
                self.eaten[(x, y)] = self.step_count
                events.append("You ate food. Energy +40.")
            else:
                events.append("You tried to eat but there is no food here.")
        elif action == "drink":
            if self.tile(*self.pos) == "W":
                b.hydration = min(100, b.hydration + 50)
                events.append("You drank water. Hydration +50.")
            else:
                events.append("You tried to drink but there is no water here.")
        elif action == "rest":
            b.energy = min(100, b.energy + 5)
            events.append("You rested.")
        else:
            events.append("You hesitated and did nothing.")

        b.energy = max(0, b.energy - 2 - (1 if moved else 0))
        b.hydration = max(0, b.hydration - 4)
        if self.tile(*self.pos) == "X":
            b.health = max(0, b.health - 25)
            events.append("You are standing in fire! Health -25.")
        if b.energy == 0 or b.hydration == 0:
            b.health = max(0, b.health - 10)
            events.append("Your body is failing from " +
                          ("hunger" if b.energy == 0 else "thirst") + ". Health -10.")
        if b.health == 0:
            self.dead = True
            events.append("You died.")
        return self.observe(" ".join(events))

    @property
    def done(self):
        return self.dead or self.step_count >= self.max_steps

    # -------------------------------------------------------------- helpers for baselines
    def path_to(self, targets: set[str]):
        """Shortest first move toward the nearest tile in `targets` (BFS, avoids fire)."""
        start = self.pos
        q = deque([(start, None)])
        seen = {start}
        while q:
            (x, y), first = q.popleft()
            if self.tile(x, y) in targets and (x, y) != start:
                return first
            for a, (dx, dy) in MOVES.items():
                nx, ny = x + dx, y + dy
                if (nx, ny) not in seen and self.tile(nx, ny) not in "#X":
                    seen.add((nx, ny))
                    q.append(((nx, ny), first or a))
        return None
