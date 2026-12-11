# Chidabasa for the PC (Windows)

`Chidabasa.exe` opens Jiva's 3D world in your browser, with Liquid AI's **LFM3-1.7B running on your own
PC** (through llama.cpp) as Jiva's mind.

## Run it

1. Put `Chidabasa.exe` in its own folder and double-click it. Windows may say it "protected your PC"
   because the program isn't signed: click **More info**, then **Run anyway**.
2. The first time, it downloads two things into `chidabasa-data` next to the exe, with progress in the window:
   - llama.cpp's `llama-server` (the official Windows build from github.com/ggml-org/llama.cpp, Vulkan, so it uses
     any GPU, about 30 MB)
   - LFM3-1.7B (`LiquidAI/LFM3-1.7B-GGUF`, Q4_K_M, about 1.1 GB, from Hugging Face)
3. It loads the model, opens http://127.0.0.1:8642 in your browser, and the top bar says
   "Driven by: LFM3-1.7B live on the server". Close the black window to stop everything.

If the model can't start, the world still opens with the hand-written rules driving Jiva, and the reason is
in `chidabasa-data/llama-server.log`.

## Options

| Option | What it does |
|---|---|
| `--backend cuda` | Use llama.cpp's NVIDIA CUDA build instead of Vulkan (also downloads the CUDA runtime) |
| `--model lfm2.5-350m` | Use Liquid AI's smaller LFM2.5-350M (229 MB) |
| `--model-file X.gguf` | Use a GGUF you already have |
| `--llama-server X` | Use a llama-server you already have (needs build b11960 or newer for LFM3) |
| `--gpu-layers 0` | Run on the CPU only |
| `--no-model` | Rules only, no download |
| `--port 9000` | Another port |

Example, from a terminal in the exe's folder: `Chidabasa.exe --backend cuda`

## Build it

```
npm install three@0.187.0          # in the repo root
THREE_DIR=$PWD/node_modules/three apps/desktop/build.sh
```
This packs `world3d/` and Three.js into the program (`tools/package_web.py`), runs the tests and makes
`dist/Chidabasa.exe` (and `dist/chidabasa-linux`). Go 1.22+, Python 3.
