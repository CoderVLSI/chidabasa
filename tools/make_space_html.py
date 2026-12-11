"""Make the Hugging Face Space's index.html: the repo's world3d/index.html, with the code loaded
from this repo at a pinned commit through jsDelivr.

    python tools/make_space_html.py <commit-sha>   -> world3d/space/index.html
"""
import sys

sha = sys.argv[1]
src = open("world3d/index.html", encoding="utf-8").read()
cdn = f"https://cdn.jsdelivr.net/gh/CoderVLSI/chidabasa@{sha}/world3d/src/main.js"
out = src.replace('<script type="module" src="./src/main.js"></script>', f'<script type="module" src="{cdn}"></script>')
assert out != src
open("world3d/space/index.html", "w", encoding="utf-8").write(out)
print("world3d/space/index.html ->", cdn)
