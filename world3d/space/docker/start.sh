#!/bin/sh
# Start llama-server with LFM3-1.7B and serve the 3D world from /public on port 7860.
# Recent llama.cpp builds take --reasoning off; older ones used --reasoning-budget 0.
# If a flag is unknown the server exits at once and the next line is tried.
ARGS="-m /models/LFM3-1.7B-Q4_K_M.gguf --host 0.0.0.0 --port 7860 --path /public -c 8192 -np 2 -t 2 --jinja"
/app/llama-server $ARGS --reasoning off || /app/llama-server $ARGS --reasoning-budget 0 || /app/llama-server $ARGS
