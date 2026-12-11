# Chidabasa 3D world

A browser 3D world (Three.js) where **Jiva**, a human-like body, lives in a 600 m valley of hills,
forest, a river and a lake, with berry bushes, fires, stone wells, and day and night.

- **Body and needs:** hydration (falls fastest), energy, health. Fire burns; wells can be fallen into.
- **Memory across lives:** where it has seen water and berries, which fires and wells hurt it, what it explored.
- **Learning from experience:** lessons written after burns, falls and deaths.
- **A running self-model:** a short self-description updated after every life.
- **Mind:** LFM3-1.7B via llama.cpp's `llama-server` on the same host picks each goal and a thought
  (time stops while it thinks), or hand-written rules do. The rules also step in when the model doesn't answer.
- **Ask Jiva:** talk to the model with Jiva's memories in its context, and plant a false memory.
- **Replay:** a stone plaza replays LFM3's real moves from run 1 of the 2D grid world (`data/run1.json`,
  made with `python tools/export_run1.py results/run1 world3d/data/run1.json`).

Files: `src/sim.js` (world, body, memory, rules; no rendering), `src/brain.js` (talks to LFM3),
`src/main.js` (rendering, camera, HUD), `space/` (the Hugging Face Space that hosts it: a static Space whose
`index.html` loads this code at a pinned commit; `space/docker/` is a server version for a Docker Space,
which needs a paid Hugging Face plan).

Run locally with any llama-server build that supports LFM3:

```bash
llama-server -m LFM3-1.7B-Q4_K_M.gguf --path world3d --port 8080 --jinja --reasoning off
# open http://127.0.0.1:8080
```

Without a model server the page still runs: rules drive Jiva, and "LFM3 mind" offers to load
LFM3-1.7B into the browser itself with wllama (1.1 GB, cached). Tests: `node world3d/test/sim.test.mjs`.
