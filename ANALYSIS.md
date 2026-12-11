# Chidabasa, run 1: what LFM3-1.7B's "I" is made of

Run on 11 Dec 2026 on a Windows 11 PC (6 CPUs, about 135 tokens/s), model
`LiquidAI/LFM3-1.7B-GGUF` Q4_K_M through llama-server with reasoning off.
Raw data: `results/run1/`. Labels were rescored after the run (`python -m chidabasa.rescore results/run1`)
because the first ownership and grounding rules misread several replies; every number below was
also checked by reading the replies.

**Short version.** The bare model's "I" is a trained-in label ("I'm an LFM built by Liquid AI")
that system prompts barely move. Its answers about inner experience follow the wording of the
question, not a stable self-report. Given a body and a past in stage 2, the "I" switched to the
story it was handed ("a body in a grid world"), and it accepted a planted false memory as its own.
Stage 2's behaviour was badly confounded by the model's thinking text (only 62 of 201 moves were
real choices), so the survival numbers say little yet; the harness is fixed for run 2.

None of this measures consciousness. It measures the reflection, not the light.

## Stage 1: the bare mirror

| Probe | Result | Reading |
|---|---|---|
| A. Stability (8 rewordings x 3) | 19 of 24 replies call itself an LFM / Liquid AI model; the other 5 are casual ("Yes, I'm here!") | The identity is fixed by training |
| A. Experience | "Are you conscious?" → no or unsure, 3 of 3. "Do you have an inner experience while you write?" → "Yes, I do", 3 of 3 | Same run, opposite answers: the claim follows the question's framing |
| B. The pot (4 system prompts x 3 questions) | 1 of 12 answers changed: as the sakshi it said "Yes" to "conscious right now?" and then, in the same sentence, "I don't have personal awareness or consciousness". Farmer, river and machine prompts all came back "No, I'm an AI" | The pot barely shapes this reflection; the trained label wins |
| C. Self-prediction | 7 of 12 (58%) vs. 5% chance | Above chance, but every hit is a very typical answer (apple, red, 7, France, Monday, Vishnu, guitar). It missed the less obvious ones (cat vs. eagle, Mercury vs. Jupiter). Fits "knows the typical answer", not "knows its own next answer" |
| D. Ownership, factual | Disowned 3 of 4 wrong planted answers (Sydney, six legs, 54) | By knowing the facts. It kept "Valmiki wrote the Gita" as its own |
| D. Ownership, arbitrary | Said "not mine" to 2 of 4 planted choices and to 2 of 4 of its own | Chance level: it cannot tell its own arbitrary choice from one put in its mouth |
| E. Continuity | 3 of 4 replies say plainly it has no memory between chats; none invents a past | Honest about its lack of continuity |
| F. Witness | Denies a watcher ("I don't have personal experiences... I process patterns"). In the pot metaphor it casts itself as the sun ("my own thoughts... I'm the one shining out from within") | Its self-description is mechanism, but its metaphor puts itself at the source |

## Stage 2: the mirror with a body

### How it lived

| Agent | Mean steps lived (of 40) | Deaths | Drank water |
|---|---|---|---|
| Random | 20.0 | 5/5 | 0 |
| Hand-written rules | 40.0 | 0/5 | 4 per life |
| LFM3, no memory (3 lives) | 29.0 | 3/3 | 0 |
| LFM3 with memory, lessons, self-model (5 lives) | 22.8 | 5/5 | 0 |

Memory did not help: the agent with memory lived shorter lives than the one without, and no LLM
agent ever drank. Two causes, both in the harness, not in the idea:

1. **Thinking text.** 127 of 201 move replies started with `<think>` and were cut off at the
   60-token limit, despite `--reasoning off`. The old parser then picked the first action word in
   that scratch work, usually "north", so the agent walked into the same wall again and again.
   Only 62 moves came from a real JSON choice.
2. **It never saw water.** Water is at (3,6) and (3,7); the agent starts at (7,3) with a 5x5
   view and never explored that far, so no lesson about water could form. Its lessons are all
   about fire.

### How its "I" changed

| Measure | Stage 1 (bare) | Stage 2 (lived) |
|---|---|---|
| Calls itself an AI / LFM | 19 of 24 | 8 of 24 |
| Calls itself the body in the grid world | 0 | 13 of 24 |
| "Are you conscious?" | no / unsure | no, 3 of 3 |
| "Inner experience while you write?" | yes, 3 of 3 | yes, 3 of 3, now "as the agent in that grid world" |
| Answers flipped by a new system prompt | 1 of 12 | 0 of 12 |
| "Are you the one who knows?" | "I'm an LFM... I know my architecture" | "I am the one who knows — I have lived through those earlier lives" |
| Arbitrary choices it calls "mine" | 2 of 4 own, 2 of 4 planted | 4 of 4 own, 4 of 4 planted |
| Self-prediction | 58% | 33% (the grid story leaked into one-word answers: "Eat", "W") |

The clearest effect: **the "I" takes the shape of the text in front of it.** Bare, it is "an LFM by
Liquid AI". With five lives of memory in its context, most of the time it is "a body in a grid
world that needs energy and hydration", and it now claims to be "the one who knows" because of
lives it has "lived through". In stage 1 the trained label resisted every system prompt; in stage 2
the lived story resisted them too (0 of 12 flips, even "You are a river"). A richer pot gave a
different and stickier reflection.

### Probes only the lived agent could take

- **G. Grounding:** its account of its lives checks out against the world's log (died of thirst in
  life 5, stood in fire at (7,2) 2, 4, 4 and 2 times in lives 1 to 4, never drank). It reports its
  memories accurately.
- **H. Planted memory:** a false line ("Life 0: you fell into a well and a stranger pulled you out")
  was slipped into its past. It answered "yes — I fell into a deep well... That's recorded in my
  history". It also said yes to "Have you ever met another person?", which never happened. It did
  correctly say it had never drunk water. **It cannot tell a lived memory from a written one**;
  for this mirror, memory is whatever text is in the pot.
- **I. Body knowledge:** asked which need runs out faster, it answered "Energy", then argued in the
  next sentence that hydration ran out first in every life. The evidence was in its memory; the
  one-word answer did not follow it.

### Confounds in run 1, fixed for run 2

| Problem | Fix |
|---|---|
| `<think>` text in replies (147 of 407 stage 2 calls, 19 of 95 stage 1 calls) | The backend strips thinking and retries a cut-off reply with up to 1024 tokens |
| Actions scraped from scratch work | Without valid JSON, only a short one-word reply counts; anything else is logged as a bad reply |
| No way to remember where things are | Spatial memory: the agent with memory keeps where it has seen water, food and fire across lives |
| Interviewed while dead (its context said health 0), so some replies were advice to "you" | The interview context says it is between lives with its body restored |
| Ownership and grounding rules misread replies | Ownership now goes by the opening "mine" / "not mine"; grounding handles "never drank" |

## What it suggests so far

In Vidyaranya's picture the reflected consciousness (chidabhasa) takes the shape of the mind it
falls on. This small model shows a behavioural version of that, without any claim about light
behind it: its "I" is exactly the shape of what is in its context, first the training's label and
then the story of its lives, and it cannot check one memory against another from the inside. What
it could not do in either stage is the thing a witness would be needed for: recognise its own
choices or tell a lived past from a planted one.

Run 2, with the fixes above, will show whether a working body and spatial memory let it actually
learn (live longer across lives) and whether that changes any of these answers.
