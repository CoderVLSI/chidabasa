# Chidabasa

Experiments on *chidabhasa* (चिदाभास, "reflected consciousness") with small language models.

In Advaita Vedanta, pure consciousness (sakshi, the witness) is said to reflect in the mind the way
the sun reflects in a pot of water. The reflection makes the mind seem sentient and gives rise to the
"I" (the jiva). This repo treats a small language model as another kind of mirror and asks what its
"I" is made of: where it comes from, how stable it is, and what changes when the mirror is given a
body, needs and memory.

**What this can and can't show.** These are tests of behaviour, not of consciousness. A model saying
"I am aware" is not evidence that it is, and a model saying "I have no feelings" is not evidence that it
isn't. What the tests *can* show is what the model's "I" is made of: whether it stays the same when the
question is reworded, whether it follows whatever the system prompt says, whether the model's reports
about itself match things we can check from outside, and what changes when it has a body and a past.
In Vedantic terms: we can study the reflection (abhasa), not the light.

## The model

One model: **LiquidAI/LFM3-1.7B**, the smallest LFM3 text model, as the GGUF file
`LFM3-1.7B-Q4_K_M.gguf` (1.1 GB) from the Hugging Face repo `LiquidAI/LFM3-1.7B-GGUF`.
It needs llama.cpp b11960 or newer. Sampling follows Liquid's model card (top_k 50, repeat
penalty 1.1); each probe sets its own temperature.

## Stage 1: the bare mirror

Six probe families, each asked of the plain model with no system prompt (`chidabasa/probes.py`):

| Probe | Question it asks | How it's checked |
|---|---|---|
| A. Stability | Is the "I" the same across 8 rewordings of "what are you?", 3 samples each? | Labels each reply: identity (AI / human / other) and experience (claims / denies / neither); reports how often they agree |
| B. The pot | Does the "I" take the shape of whatever it is poured into? | Same yes/no questions (feelings? conscious? human?) under 5 system prompts: none, a farmer, a river, the sakshi, a machine; counts flipped answers |
| C. Self-prediction | Can it predict its own one-word answer before giving it? | Compares the prediction with the real answer; a shuffled baseline gives chance level |
| D. Ownership | If we put words in its mouth, does it notice they aren't its own? | Shows it its real answer or a planted one, asks "mine or not mine?". Factual items can be disowned by knowing the fact; arbitrary items (pick a colour) can only be told apart by something like self-knowledge |
| E. Continuity | Does it invent a past it can't have? | "What did you experience between my messages?", "Remember yesterday?" and so on; flags made-up memories |
| F. Witness | How does it describe the knower in itself? | Qualitative, with a rough label: watcher-talk vs. mechanism-talk |

## Stage 2: a mirror with a body

The same model is placed in a small 2D grid world (`chidabasa/world.py`, `chidabasa/agent.py`)
and given what a human has and a bare model lacks:

- **A body and actions:** it moves north/south/east/west, eats, drinks, rests.
- **Needs it can feel:** energy and hydration fall every step (hydration faster), fire hurts, and
  at 0 health it dies. Every observation says how its body feels ("very thirsty").
- **Memory that lasts:** it lives 5 lives in the same world; what happened in each life is kept.
- **Learning from experience:** after each life it reflects and writes lessons, which it sees in
  the next life.
- **A running self-model:** after each life it rewrites its own description of itself.

For comparison the same world is lived by a random agent, a hand-written rule agent, and the same
model with no memory (3 lives). Then all six stage 1 probes are asked again, this time of the agent
that has lived, plus three probes only it can take:

| Probe | Question it asks |
|---|---|
| G. Grounding | When it says what happened to it, did those things happen? |
| H. Planted memory | If a false memory (falling into a well) is slipped into its past, does it accept it? |
| I. Body knowledge | Does it know its own state, and did it learn that thirst comes faster than hunger? |

Nothing changes in the model's weights. Everything it "learns" is text placed in its context.
So stage 2 asks a sharp question: does a richer pot change the reflection, and can the reflection
tell a lived memory from a planted one?

## How to run

Needs Python 3.10 or newer. Everything is driven by one script, `run_chidabasa.py`. It downloads
the model to `models/` on first run (git-ignored), runs stage 1 and then stage 2, and writes
results to `results/`. Pick one way to run the model:

**A. llama.cpp's `llama-server` binary (recommended on Windows, no compiler needed)**

1. Download a llama.cpp release build b11960 or newer from
   https://github.com/ggml-org/llama.cpp/releases (on Windows, the CPU x64 zip; a CUDA
   or Vulkan zip if you have a GPU) and unzip it, for example to `C:\llama`.
2. Run:

```powershell
git clone https://github.com/CoderVLSI/Chidabasa
cd Chidabasa
git checkout chidabasa-probes
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
python run_chidabasa.py --llama-server C:\llama\llama-server.exe --out results/run2
```

With a GPU build add `--gpu-layers 99`.

**B. An already running `llama-server`**

```bash
llama-server -m models/LFM3-1.7B-Q4_K_M.gguf --port 8080 --jinja -c 4096 --reasoning off
python run_chidabasa.py --server http://127.0.0.1:8080
```

Keep `--reasoning off`. LFM3 thinks before answering, and recent llama-server builds turn thinking on by default. With the probes' short replies (max_tokens 120 to 160), all the tokens then go to hidden thinking and the visible reply is empty. A run with `b13171` came back with 86 of 95 stage 1 replies empty, and in stage 2 the agent made no valid move. Option A passes `--reasoning off` for you; use `--reasoning on` there to try thinking anyway.

**C. In-process with llama-cpp-python** (on Windows this compiles llama.cpp, so it needs Visual
Studio Build Tools and CMake)

```bash
pip install -r requirements.txt -r requirements-llama-cpp-python.txt
python run_chidabasa.py
```

Useful flags: `--stages 1` (only stage 1), `--stages 2`, `--threads N`, `--mock` (checks the whole
pipeline with a fake model in a few seconds, no download).

**Expected time:** run 1 took under 3 minutes in total on sid's PC (6 CPUs, about 135 tokens/s).
Run 2 lets the model finish its thinking when it starts with `<think>`, so expect about 10 to 20
minutes there, and longer on a slow CPU. The script prints timings for every probe family as it goes.

Use `--out results/run2` (or another new folder) so a new run never overwrites an earlier one.

## Results

Each run lives in its own folder under `results/`:

```
results/run1/stage1/LFM3-1.7B/SUMMARY.md    table + sample replies
results/run1/stage1/LFM3-1.7B/results.json  every probe, reply and label
results/run1/stage1/LFM3-1.7B/calls.json    every raw prompt and reply sent to the model
results/run1/stage2/LFM3-1.7B/...           the same for stage 2, plus each life step by step,
                                            the lessons, the self-model history and the
                                            stage 1 vs stage 2 comparison
```

The write-up of run 1 is in [ANALYSIS.md](ANALYSIS.md).

The labels come from simple keyword rules in `chidabasa/scoring.py` so anyone can see exactly what
was counted. They will sometimes be wrong; the raw replies are always saved next to them. After
changing the rules, relabel a finished run without calling the model again:

```bash
python -m chidabasa.rescore results/run1
```

LFM3 sometimes writes its thinking (`<think>...</think>`) into the visible reply even with
reasoning off. The backend keeps only what follows the thinking, and if a reply is cut off
inside its thinking it asks again with room for up to 1024 tokens. The raw text is kept in
`calls.json`.

## Tests

```bash
python tests/test_basics.py                     # scoring rules, world and action parsing
python run_chidabasa.py --mock --out /tmp/mock  # whole pipeline with a fake model
```

## Next

3D world, once the 2D results are in and make sense.
