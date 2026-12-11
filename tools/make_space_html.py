"""Make the Hugging Face Space's index.html: a small loader that fetches world3d/index.html from this
repo at a pinned commit through jsDelivr and starts it, so the Space only changes when the commit does.

    python tools/make_space_html.py <commit-sha>   -> world3d/space/index.html
"""
import sys

sha = sys.argv[1]
html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<title>Chidabasa · a reflected self in a 3D world</title>
</head>
<body style="margin:0;background:#0b0f17;color:#eef2f7;font:14px system-ui,sans-serif">
<p id="m" style="text-align:center;margin-top:42vh">Loading Chidabasa…</p>
<script>
(async () => {{
  const base = "https://cdn.jsdelivr.net/gh/CoderVLSI/chidabasa@{sha}/world3d/";
  try {{
    let page = await (await fetch(base + "index.html")).text();
    const local = '<script type="module" src="./src/main.js"></' + 'script>';
    if (!page.includes(local)) throw new Error("unexpected page layout");
    page = page.replace(local, '<script type="module" src="' + base + 'src/main.js"></' + 'script>');
    document.open();
    document.write(page);
    document.close();
  }} catch (e) {{
    document.getElementById("m").textContent = "Could not load the world: " + e.message;
  }}
}})();
</script>
</body>
</html>
"""
open("world3d/space/index.html", "w", encoding="utf-8").write(html)
print("world3d/space/index.html for", sha)
