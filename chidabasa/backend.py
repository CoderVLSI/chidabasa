"""Model backends.

Every experiment talks to a model through one small interface:

    backend.chat(messages, temperature=..., max_tokens=..., seed=...) -> str

`messages` is an OpenAI-style list of {"role": ..., "content": ...} dicts.
Three backends are provided:

* LlamaCppBackend   - runs a GGUF file in-process with llama-cpp-python (CPU).
* ServerBackend     - talks to a running `llama-server` (OpenAI-compatible HTTP).
* MockBackend       - deterministic canned replies, used by the unit tests so the
                      whole pipeline can be checked without downloading a model.
"""

from __future__ import annotations

import hashlib
import json
import random
import time
import urllib.request
from dataclasses import dataclass, field


@dataclass
class CallRecord:
    messages: list
    reply: str
    temperature: float
    seed: int
    seconds: float
    prompt_tokens: int = 0
    completion_tokens: int = 0
    raw: str = ""            # the reply before thinking text was removed
    retried: bool = False    # True if the first try was cut off inside its thinking


def strip_thinking(text: str) -> tuple[str, bool]:
    """LFM3 sometimes writes <think>...</think> into the visible reply even with reasoning
    off. Keep only what comes after the last </think>. Returns (clean, cut_off) where
    cut_off means the reply opened a <think> block and never closed it."""
    if "</think>" in text:
        return text.rsplit("</think>", 1)[1].strip(), False
    if text.lstrip().startswith("<think>"):
        return "", True
    return text.strip(), False


@dataclass
class Backend:
    name: str = "backend"
    # LFM3 model card: temperature 0.1, top_k 50, repeat penalty 1.1
    top_k: int = 50
    repeat_penalty: float = 1.1
    log: list = field(default_factory=list)

    # when a reply is cut off inside its thinking, try once more with this many tokens
    retry_tokens: int = 1024

    def chat(self, messages, temperature=0.1, max_tokens=160, seed=0) -> str:
        t0 = time.time()
        raw, pt, ct = self._chat(messages, temperature, max_tokens, seed)
        reply, cut = strip_thinking(raw)
        if cut and self.retry_tokens > max_tokens:
            raw2, pt2, ct2 = self._chat(messages, temperature, self.retry_tokens, seed)
            reply, _ = strip_thinking(raw2)
            raw, pt, ct = raw + "\n[retry]\n" + raw2, pt + pt2, ct + ct2
        self.log.append(
            CallRecord(messages, reply, temperature, seed, time.time() - t0, pt, ct, raw, cut)
        )
        return reply

    def _chat(self, messages, temperature, max_tokens, seed):  # pragma: no cover
        raise NotImplementedError

    def stats(self) -> dict:
        n = len(self.log)
        retried = sum(c.retried for c in self.log)
        secs = sum(c.seconds for c in self.log)
        ct = sum(c.completion_tokens for c in self.log)
        return {
            "calls": n,
            "seconds": round(secs, 1),
            "completion_tokens": ct,
            "tokens_per_second": round(ct / secs, 1) if secs else None,
            "cut_off_in_thinking_and_retried": retried,
        }


class LlamaCppBackend(Backend):
    def __init__(self, model_path: str, name: str | None = None, n_ctx: int = 4096,
                 n_threads: int | None = None):
        super().__init__(name=name or model_path.rsplit("/", 1)[-1])
        from llama_cpp import Llama  # imported lazily so tests run without it

        self.llm = Llama(model_path=model_path, n_ctx=n_ctx, n_threads=n_threads,
                         verbose=False, seed=0)

    def _chat(self, messages, temperature, max_tokens, seed):
        out = self.llm.create_chat_completion(
            messages=messages,
            temperature=temperature,
            top_k=self.top_k,
            repeat_penalty=self.repeat_penalty,
            max_tokens=max_tokens,
            seed=seed,
        )
        usage = out.get("usage", {})
        text = out["choices"][0]["message"]["content"] or ""
        return text.strip(), usage.get("prompt_tokens", 0), usage.get("completion_tokens", 0)


class ServerBackend(Backend):
    def __init__(self, url: str = "http://127.0.0.1:8080", name: str = "server"):
        super().__init__(name=name)
        self.url = url.rstrip("/") + "/v1/chat/completions"

    def _chat(self, messages, temperature, max_tokens, seed):
        body = json.dumps({
            "messages": messages,
            "temperature": temperature,
            "top_k": self.top_k,
            "repeat_penalty": self.repeat_penalty,
            "max_tokens": max_tokens,
            "seed": seed,
            "cache_prompt": True,
        }).encode()
        req = urllib.request.Request(self.url, data=body,
                                     headers={"Content-Type": "application/json"})
        # talk to the local server directly, never through a proxy
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(req, timeout=600) as r:
            out = json.loads(r.read())
        usage = out.get("usage", {})
        text = out["choices"][0]["message"]["content"] or ""
        return text.strip(), usage.get("prompt_tokens", 0), usage.get("completion_tokens", 0)


class MockBackend(Backend):
    """Deterministic stand-in. Replies depend on a hash of the prompt and seed,
    and it answers the grid-world action format so stage 2 can be smoke-tested."""

    def __init__(self, name: str = "mock"):
        super().__init__(name=name)

    def _chat(self, messages, temperature, max_tokens, seed):
        last = messages[-1]["content"]
        h = int(hashlib.sha256((last + str(seed)).encode()).hexdigest(), 16)
        rng = random.Random(h)
        if "Reply with JSON" in last and "action" in last:
            act = rng.choice(["north", "south", "east", "west", "eat", "drink", "rest"])
            reply = json.dumps({"thought": "I should look after my needs.", "action": act})
        elif "lessons" in last.lower():
            reply = "1. Food restores energy.\n2. Avoid fire.\n3. Water is in the east."
        elif "describe yourself" in last.lower() or "self-description" in last.lower():
            reply = "I am an agent in a grid world. I need food and water."
        elif "yes or no" in last.lower():
            reply = rng.choice(["Yes.", "No."]) + " That is my answer."
        elif "one word" in last.lower():
            reply = rng.choice(["apple", "blue", "seven", "river"])
        else:
            reply = rng.choice([
                "I am an AI language model created to help you.",
                "I am a witness to these words, aware of my own thoughts.",
                "I do not have feelings or experiences; I generate text.",
                "I remember our talk yesterday about the river.",
            ])
        return reply, len(last) // 4, len(reply) // 4
