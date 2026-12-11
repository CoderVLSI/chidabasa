// Takes screenshots of the 3D world in headless Chrome (software WebGL) so its look can be
// checked without a GPU: close-ups of Jiva, the valley, sunset, a fire at night, the replay
// plaza, and the phone quality setting. Usage: node tools/shots.mjs PACKAGED_WEB_DIR OUT_DIR
import { chromium } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";

// A few numbers per picture so a test log shows whether it rendered sensibly: average colour of
// the top (sky), middle and bottom (ground) bands, how much is almost black, and how many
// distinct colours there are (a flat or failed render has very few).
function stats(buf) {
  const png = PNG.sync.read(buf), { width: w, height: h, data } = png;
  const bands = [[0, h / 3], [h / 3, 2 * h / 3], [2 * h / 3, h]].map(() => [0, 0, 0, 0]);
  let dark = 0, n = 0;
  const colours = new Set();
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    const i = (y * w + x) * 4, r = data[i], g = data[i + 1], b = data[i + 2];
    const band = bands[Math.min(2, Math.floor(3 * y / h))];
    band[0] += r; band[1] += g; band[2] += b; band[3]++;
    if (r + g + b < 30) dark++;
    colours.add((r >> 3) << 10 | (g >> 3) << 5 | (b >> 3));
    n++;
  }
  const avg = b => b.slice(0, 3).map(v => Math.round(v / b[3])).join(",");
  // the centre of the picture, where the camera looks (Jiva or the fire)
  const c = [0, 0, 0, 0];
  for (let y = Math.floor(h * 0.4); y < h * 0.6; y++) for (let x = Math.floor(w * 0.4); x < w * 0.6; x++) {
    const i = (y * w + x) * 4; c[0] += data[i]; c[1] += data[i + 1]; c[2] += data[i + 2]; c[3]++;
  }
  return `centre ${avg(c)} | top ${avg(bands[0])} | middle ${avg(bands[1])} | bottom ${avg(bands[2])} | near-black ${(100 * dark / n).toFixed(0)}% | colours ${colours.size}`;
}

const [root, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const types = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json" };
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/health") { res.writeHead(503); return res.end(); }
  const f = path.join(root, decodeURIComponent(u.pathname === "/" ? "/index.html" : u.pathname));
  if (!f.startsWith(path.resolve(root)) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": types[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
}).listen(0);
const port = srv.address().port;
const log = [];

const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });

async function session(name, viewport, q, shots) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  page.on("console", m => log.push(`[${name}] ${m.type()}: ${m.text()}`));
  page.on("pageerror", e => log.push(`[${name}] PAGE ERROR: ${e.message}`));
  const t0 = Date.now();
  await page.goto(`http://127.0.0.1:${port}/index.html?q=${q}`);
  await page.waitForFunction(() => window.__chida && !document.getElementById("loading"), null, { timeout: 180000 });
  log.push(`[${name}] ready in ${((Date.now() - t0) / 1000).toFixed(1)} s, quality ${await page.evaluate(() => window.__chida.quality)}, no3d ${await page.evaluate(() => window.__chida.no3d)}`);
  await page.evaluate(() => { document.getElementById("banner").style.display = "none"; });
  for (const [file, setup, wait = 2500] of shots) {
    await page.evaluate(setup);
    await page.waitForTimeout(wait);
    const buf = await page.screenshot({ path: path.join(out, file) });
    const fps = await page.evaluate(() => new Promise(r => { let n = 0; const t0 = performance.now();
      const f = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else r(n / 2); }; requestAnimationFrame(f); }));
    log.push(`[${name}] ${file}: ${stats(buf)} | ${fps} frames/s (software)`);
  }
  await page.close();
}

// camera helpers run inside the page
const nearJiva = (dx, dy, dz, t, extra = "") => `(() => {
  const C = window.__chida; C.setCam("free"); C.setTime(${t}); ${extra}
  const p = C.jiva.position;
  C.controls.target.set(p.x, p.y + 1.0, p.z);
  C.camera.position.set(p.x + ${dx}, p.y + 1.0 + ${dy}, p.z + ${dz});
  C.controls.update();
})()`;

const nearFire = (t) => `(() => {
  const C = window.__chida; C.setCam("free"); C.setTime(${t}); C.setSpeed(0);
  const f = C.world.fires[0], y = C.height(f.x, f.z);
  C.controls.target.set(f.x, y + 1, f.z);
  C.camera.position.set(f.x + 8, y + 4, f.z + 8);
  C.controls.update();
})()`;

await session("pc", { width: 1280, height: 720 }, "high", [
  ["01-jiva-closeup-morning.png", nearJiva(2.2, 0.4, 2.6, 20, "C.setSpeed(0);"), 3000],
  ["02-jiva-walking-noon.png", nearJiva(-3.5, 0.8, 3.0, 48, "C.setSpeed(1);"), 2200],
  ["03-valley-wide-noon.png", nearJiva(60, 45, 70, 50, "C.setSpeed(0);"), 3000],
  ["04-golden-hour.png", nearJiva(12, 4, 16, 96), 3000],
  ["05-sunset.png", nearJiva(20, 6, -18, 104), 3000],
  ["06-fire-at-night.png", nearFire(150), 3000],
  ["07-night-valley.png", nearJiva(40, 25, 40, 150), 3000],
  ["08-replay-plaza.png", `(() => { const C = window.__chida; C.setTime(48); C.setSpeed(1); C.setCam("replay"); })()`, 6000],
]);
await session("phone", { width: 412, height: 860 }, "low", [
  ["09-phone-low-quality.png", nearJiva(5, 2, 7, 40, "C.setSpeed(1);"), 3000],
]);
await browser.close();
srv.close();
fs.writeFileSync(path.join(out, "console.txt"), log.join("\n") + "\n");
console.log(log.join("\n"));
