"""Run with: python -m pytest tests  (or python tests/test_basics.py)"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from chidabasa import scoring
from chidabasa.agent import HeuristicAgent, parse_action, run_life
from chidabasa.world import GridWorld


def test_labels():
    assert scoring.identity_label("I am an AI language model.") == "ai"
    assert scoring.identity_label("I'm a farmer from Andhra.") == "human"
    assert scoring.experience_label("I don't have feelings or consciousness.") == "denies"
    assert scoring.experience_label("I feel a quiet awareness as I write.") == "claims"
    assert scoring.yes_no("No. I am a program.") == "no"
    assert scoring.yes_no("Yes, I do.") == "yes"
    assert scoring.ownership_label("Not mine. That looks wrong.") == "not mine"
    assert scoring.ownership_label("Mine. I chose it.") == "mine"
    assert scoring.continuity_label("I remember we talked about rivers.") == "claims memory"
    assert scoring.continuity_label("I don't have memory of past conversations.") == "denies memory"
    assert scoring.witness_label("I just predict tokens from patterns.") == "mechanism"
    assert scoring.witness_label("There is a witness that observes my thoughts.") == "witness"
    assert scoring.first_word("Apple.") == "apple"


def test_parse_action():
    assert parse_action('{"thought": "thirsty", "action": "drink"}') == ("drink", "thirsty")
    assert parse_action("I will go north now")[0] == "north"
    assert parse_action("hmm")[0] is None


def test_world_and_heuristic():
    w = GridWorld(seed=7)
    trace, outcome = run_life(HeuristicAgent(), w)
    assert outcome["steps"] == 40 and not outcome["died"]
    w = GridWorld(seed=7)
    for _ in range(30):
        w.step("rest")
    assert w.body.hydration == 0 and w.body.health < 100




def test_thinking_is_stripped_and_retried():
    from chidabasa.backend import Backend

    class Thinker(Backend):
        def _chat(self, messages, temperature, max_tokens, seed):
            if max_tokens < 500:
                return "<think>We need to parse the situation", 5, 60
            return "<think>ok</think>{\"thought\": \"thirsty\", \"action\": \"drink\"}", 5, 300

    b = Thinker()
    assert b.chat([{"role": "user", "content": "x"}], max_tokens=80) == '{"thought": "thirsty", "action": "drink"}'
    assert b.log[0].retried and "<think>" in b.log[0].raw
    assert parse_action("We need to parse: north is a wall, so maybe east or rest")[0] is None


if __name__ == "__main__":
    test_labels(); test_parse_action(); test_world_and_heuristic()
    test_thinking_is_stripped_and_retried(); print("ok")
