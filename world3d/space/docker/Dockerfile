# Hugging Face Space (Docker, free CPU): llama.cpp's server runs LFM3-1.7B and also serves the 3D world.
FROM ghcr.io/ggml-org/llama.cpp:server

# The model: LiquidAI/LFM3-1.7B-GGUF, 4-bit Q4_K_M (1.1 GB)
ADD https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF/resolve/main/LFM3-1.7B-Q4_K_M.gguf /models/LFM3-1.7B-Q4_K_M.gguf

# The 3D world, from the Chidabasa repo at a pinned commit
ARG COMMIT=REPLACE_WITH_COMMIT
ADD https://codeload.github.com/CoderVLSI/chidabasa/tar.gz/${COMMIT} /tmp/src.tgz

RUN chmod 644 /models/LFM3-1.7B-Q4_K_M.gguf && mkdir -p /tmp/src /public \
 && tar -xzf /tmp/src.tgz -C /tmp/src --strip-components=1 \
 && cp -r /tmp/src/world3d/index.html /tmp/src/world3d/src /tmp/src/world3d/data /public/ \
 && cp /tmp/src/world3d/space/docker/start.sh /start.sh && chmod 755 /start.sh \
 && chmod -R a+rX /public && rm -rf /tmp/src /tmp/src.tgz

EXPOSE 7860
ENTRYPOINT ["/bin/sh", "/start.sh"]
