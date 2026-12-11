#!/usr/bin/env python3
"""Make a self-contained copy of the 3D world for the PC and phone apps.

The web page loads Three.js from a CDN. The apps must work without that, so this copies
world3d/ (page, code, run 1 data) plus the parts of Three.js it imports into OUT/, and points
the page's import map at the local copy.

    python tools/package_web.py THREE_PACKAGE_DIR OUT_DIR
    (THREE_PACKAGE_DIR is node_modules/three from `npm install three@0.187.0`)
"""
import json, os, re, shutil, sys

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(HERE, "..", "world3d")
THREE_VERSION = "0.187.0"
IMPORT_RE = re.compile(r"""(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)""")


def addon_closure(three_dir, start):
    """All files under examples/jsm that the given addon specifiers need, following relative imports."""
    jsm = os.path.join(three_dir, "examples", "jsm")
    todo, seen = [os.path.normpath(os.path.join(jsm, s)) for s in start], set()
    while todo:
        f = todo.pop()
        if f in seen:
            continue
        if not os.path.isfile(f):
            sys.exit(f"missing Three.js file: {f}")
        seen.add(f)
        for a, b in IMPORT_RE.findall(open(f, encoding="utf-8").read()):
            spec = a or b
            if spec.startswith("."):
                todo.append(os.path.normpath(os.path.join(os.path.dirname(f), spec)))
    return sorted(os.path.relpath(f, jsm) for f in seen)


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    three_dir, out = sys.argv[1], sys.argv[2]
    ver = json.load(open(os.path.join(three_dir, "package.json")))["version"]
    if ver != THREE_VERSION:
        sys.exit(f"expected three {THREE_VERSION}, found {ver}")
    if os.path.isdir(out):
        shutil.rmtree(out)
    shutil.copytree(os.path.join(WEB, "src"), os.path.join(out, "src"))
    shutil.copytree(os.path.join(WEB, "data"), os.path.join(out, "data"))

    # every "three/addons/..." the world's own code imports
    used = set()
    for name in os.listdir(os.path.join(WEB, "src")):
        for a, b in IMPORT_RE.findall(open(os.path.join(WEB, "src", name), encoding="utf-8").read()):
            spec = a or b
            if spec.startswith("three/addons/"):
                used.add(spec[len("three/addons/"):])
    vend = os.path.join(out, "vendor", "three")
    for f in ["build/three.module.js", "build/three.core.js", "LICENSE"]:
        os.makedirs(os.path.dirname(os.path.join(vend, f)), exist_ok=True)
        shutil.copy(os.path.join(three_dir, f), os.path.join(vend, f))
    files = addon_closure(three_dir, used)
    for f in files:
        dst = os.path.join(vend, "examples", "jsm", f)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy(os.path.join(three_dir, "examples", "jsm", f), dst)

    page = open(os.path.join(WEB, "index.html"), encoding="utf-8").read()
    cdn = f"https://cdn.jsdelivr.net/npm/three@{THREE_VERSION}/"
    if page.count(cdn) != 2:
        sys.exit("index.html import map is not the expected one")
    page = page.replace(cdn + "build/three.module.js", "./vendor/three/build/three.module.js")
    page = page.replace(cdn + "examples/jsm/", "./vendor/three/examples/jsm/")
    open(os.path.join(out, "index.html"), "w", encoding="utf-8").write(page)
    print(f"packaged the world into {out} with {len(files)} Three.js addon files: {', '.join(files)}")


if __name__ == "__main__":
    main()
