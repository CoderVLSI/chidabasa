---
title: Chidabasa
emoji: 🪞
colorFrom: indigo
colorTo: yellow
sdk: static
pinned: false
short_description: A 3D world where LFM3-1.7B lives as Jiva, with a body and memory
---

# Chidabasa: a reflected self in a 3D world

Jiva, a human-like body, lives in a large valley with water, berries, fire and wells, day and night.
Its mind is **LFM3-1.7B** (Liquid AI, 4-bit GGUF), which runs inside your own browser through
[wllama](https://github.com/ngxson/wllama) (llama.cpp in WebAssembly, WebGPU where available) after a
one-time 1.1 GB download. The model sees Jiva's body, what it sees and what it remembers, and picks the
next goal and a thought. Hand-written rules drive Jiva until the model is loaded, and step in when it
doesn't answer; the screen always says which is driving. Jiva keeps memories, lessons and a
self-description across lives.

A stone plaza replays the real decisions LFM3 made in the 2D grid world of the first Chidabasa run.

Source: https://github.com/CoderVLSI/Chidabasa (branch `chidabasa-3d`, folder `world3d`).
The page's code is loaded from that repo at a pinned commit through jsDelivr.

These are behavioural tests of a reflection, not evidence about consciousness.
