// Chidabasa 3D world: rendering, camera, HUD, and the loop that joins the body (sim.js)
// to its mind (brain.js: LFM3 live, or hand-written rules).

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import * as S from "./sim.js";
import * as B from "./brain.js";
import * as L from "./look.js";

const $ = id => document.getElementById(id);
const setMsg = m => { const el = $("loadmsg"); if (el) el.textContent = m; };

// ------------------------------------------------------------------ renderer, scene, camera
const canvas = $("c");
let renderer, no3d = false;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: L.QUALITY === "high", powerPreference: "high-performance" });
  if (!renderer.getContext || !renderer.getContext()) throw new Error("no WebGL context");
} catch (e) {
  // No WebGL here: keep the world, the body and the mind running, and show the panels only.
  no3d = true;
  renderer = { shadowMap: {}, setPixelRatio() {}, setSize() {}, render() {}, domElement: canvas };
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio, L.QUALITY === "high" ? 1.75 : 1.25));
renderer.setSize(innerWidth, innerHeight);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xbcd4e6, 160, 820);
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.25, 3000);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.49;
controls.minDistance = 2.5;
controls.maxDistance = 420;
controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

await L.setupRenderer(renderer, scene, camera, no3d);
let fires = null;
addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  if (fires) fires.resize();
});

// ------------------------------------------------------------------ the valley
setMsg("Lighting the sky…");
const sky = L.makeSky(scene, renderer, no3d);
setMsg("Shaping hills and rivers…");
L.makeTerrain(scene);
L.makeWater(scene);
setMsg("Planting the forest and the grass…");
const world = S.makeWorld();
L.makeNature(scene, world);
const { berries, berryMat } = L.makeBushes(scene, world);
fires = L.makeFires(scene, world);
L.makeWells(scene, world);
const fireflies = L.makeFireflies(scene);
const flameMat = new THREE.MeshStandardMaterial({ color: 0xff7a1a, emissive: 0xff5a00, emissiveIntensity: 2.2 });

// ------------------------------------------------------------------ Jiva
const makeHuman = colors => L.makeHuman(scene, colors);
const animateHuman = L.animateHuman;
const jiva = makeHuman({ skin: 0xb9805a, shirt: 0xd9cdb4, pants: 0x34507a, hair: 0x1c130d, shoes: 0x5a3d28, scarf: 0xd98b2b });
const ring = new THREE.Mesh(new THREE.RingGeometry(0.7, 0.85, 40).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0xffc857, transparent: true, opacity: 0.7, depthWrite: false }));
scene.add(ring);

// ------------------------------------------------------------------ the run 1 replay plaza
let replay = null;
async function buildReplay() {
  let data;
  try { data = await (await fetch(new URL("../data/run1.json", import.meta.url))).json(); } catch { return; }
  const cell = 3, n = data.grid.length;
  const ox = world.spawn.x + 26, oz = world.spawn.z - 14;
  let top = -Infinity;
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) top = Math.max(top, S.height(ox + i * cell, oz + j * cell));
  const base = top + 0.4;
  const g = new THREE.Group();
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(n * cell + 1, 8, n * cell + 1),
    new THREE.MeshStandardMaterial({ color: 0xb59f7c, roughness: 1 }));
  plinth.position.set(ox + (n * cell) / 2 - cell / 2, base - 4, oz + (n * cell) / 2 - cell / 2);
  plinth.receiveShadow = true; plinth.castShadow = true;
  g.add(plinth);
  const at = (x, y) => new THREE.Vector3(ox + x * cell, base, oz + y * cell);
  const wallM = new THREE.MeshStandardMaterial({ color: 0x7d7468, roughness: 1, flatShading: true });
  data.grid.forEach((row, y) => [...row].forEach((ch, x) => {
    const p = at(x, y);
    if (ch === "#") { const b = new THREE.Mesh(new THREE.BoxGeometry(cell, 1.6, cell), wallM); b.position.set(p.x, base + 0.8, p.z); b.castShadow = true; g.add(b); }
    if (ch === "W") { const w = new THREE.Mesh(new THREE.BoxGeometry(cell * 0.9, 0.1, cell * 0.9), new THREE.MeshStandardMaterial({ color: 0x2b7fb8, roughness: 0.2 })); w.position.set(p.x, base + 0.05, p.z); g.add(w); }
    if (ch === "F") { const f = new THREE.Mesh(new THREE.IcosahedronGeometry(0.8, 1), new THREE.MeshStandardMaterial({ color: 0x2e7d32, flatShading: true })); f.position.set(p.x, base + 0.5, p.z); g.add(f);
      const be = new THREE.Mesh(new THREE.SphereGeometry(0.2, 6, 4), berryMat); be.position.set(p.x + 0.4, base + 0.9, p.z); g.add(be); }
    if (ch === "X") { const fl = new THREE.Mesh(new THREE.ConeGeometry(0.8, 2, 6), flameMat); fl.position.set(p.x, base + 1, p.z); g.add(fl); }
  }));
  scene.add(g);
  const body = makeHuman({ skin: 0xa87050, shirt: 0xe8833a, pants: 0x5b3a29, hair: 0x2a1a10, shoes: 0x3b2a1e });
  replay = { data, at, body, base, life: 0, step: -1, timer: 0, pos: at(...data.start), from: at(...data.start), center: at(4, 4) };
  body.position.copy(replay.pos);
  $("replaysrc").textContent = `Recorded from ${data.source}. The orange figure on the stone plaza replays what LFM3 actually did in the 9×9 grid world, one move every 1.5 seconds. Its thoughts are what the model wrote; "(thinking)" means the model was still reasoning when its reply was cut off.`;
  $("replaylessons").innerHTML = data.lessons.map(l => `<li>${esc(l)}</li>`).join("");
  const last = data.self_model[data.self_model.length - 1];
  $("replayself").innerHTML = last ? `<b>Self-model after life ${last.after_life}:</b> ${esc(last.text)}` : "";
  $("hl").innerHTML = data.highlights.map(h => `<div class="qa"><div class="q">${esc(h.question)}</div>
    <div class="cmp"><div><b>Bare model</b>${esc(h.bare)}</div><div><b>After five lives</b>${esc(h.lived)}</div></div></div>`).join("");
}

function tickReplay(dt) {
  if (!replay) return;
  const R = replay;
  R.timer -= dt;
  if (R.timer <= 0) {
    R.timer = 1.5;
    let life = R.data.lives[R.life];
    R.step++;
    if (R.step >= life.steps.length) {
      R.life = (R.life + 1) % R.data.lives.length; R.step = -1; R.timer = 3;
      R.from = R.pos = R.at(...R.data.start);
      R.body.position.copy(R.pos);
      R.note = `Life ${R.data.lives[R.life].life} begins.`;
    } else {
      const s = life.steps[R.step];
      R.from = R.body.position.clone();
      R.pos = R.at(s.p[0], s.p[1]);
      R.note = s.t || "";
      R.event = s.e;
      R.bodyState = s.b;
      R.action = s.a;
    }
    life = R.data.lives[R.life];
    $("replaylife").textContent = `Life ${life.life} of ${R.data.lives.length} · step ${Math.max(0, R.step + 1)} of ${life.steps.length} · ended: ${life.outcome.died ? "died of " + life.outcome.cause : "survived"}`;
    $("replaystep").innerHTML = R.step >= 0 ? `<b>${esc(R.action || "")}</b> → ${esc(R.event || "")}<br><span class="mut">energy ${R.bodyState[0]}, hydration ${R.bodyState[1]}, health ${R.bodyState[2]}</span>` : "";
  }
  const k = 1 - Math.min(1, R.timer / 1.5);
  const target = R.from.clone().lerp(R.pos, Math.min(1, k * 2));
  const moving = target.distanceTo(R.body.position) > 0.01;
  if (moving) R.body.rotation.y = Math.atan2(R.pos.x - R.from.x, R.pos.z - R.from.z) || R.body.rotation.y;
  R.body.position.copy(target);
  const dead = R.bodyState && R.bodyState[2] === 0;
  animateHuman(R.body, moving ? 2.5 : 0, dead ? "dead" : R.action === "rest" ? "thinking" : R.action === "drink" ? "drinking" : "", dt);
}

// ------------------------------------------------------------------ simulation state
let mem = S.makeMemory();
let agent = S.makeAgent(world, mem);
let simT = 0, speed = 1, camMode = "jiva", brainMode = "model";
let reflecting = false, lastDecisionNote = "";

function esc(s) { return String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

function banner(text, ms = 3000) {
  const b = $("banner"); b.textContent = text; b.style.display = "block";
  clearTimeout(banner.t); banner.t = setTimeout(() => (b.style.display = "none"), ms);
}

async function think() {
  // LFM3 decides one goal; time stands still for Jiva while it thinks
  const dec = await B.decide(world, mem, agent, simT);
  if (dec.error) {
    const fallback = S.ruleDecision(world, mem, agent, simT);
    fallback.by = "rules (LFM3 did not answer in time or gave no valid goal)";
    lastDecisionNote = dec.error;
    S.applyDecision(world, mem, agent, simT, fallback);
  } else {
    lastDecisionNote = "";
    S.applyDecision(world, mem, agent, simT, dec);
  }
}

async function newLife() {
  const last = mem.lives[mem.lives.length - 1];
  banner(`Jiva died of ${last.cause}. Life ${last.life + 1} begins, with its memories.`, 4000);
  if (brainMode === "model" && B.brainState.online) {
    reflecting = true;
    agent.action = "reflecting on its last life";
    try { await B.reflect(mem, last); } catch { /* keep the rule-written lessons */ }
    reflecting = false;
  }
  agent = S.makeAgent(world, mem);
}

// ------------------------------------------------------------------ HUD
function bar(id, vid, v) { $(id).style.width = Math.max(0, v) + "%"; $(vid).textContent = Math.round(Math.max(0, v)); }
let hudTimer = 0;
function updateHUD() {
  const d = S.timeOfDay(simT), day = Math.floor((simT / S.WORLD.daySeconds) + 0.3) + 1;
  const hh = Math.floor(d * 24), mm = Math.floor((d * 24 - hh) * 60);
  $("clock").textContent = `Day ${day} · ${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")} ${S.isNight(simT) ? "☾" : "☀"}`;
  $("life").textContent = agent.life;
  bar("bh", "vh", agent.hydration); bar("be", "ve", agent.energy); bar("bl", "vl", agent.health);
  let driven;
  if (brainMode === "rules") driven = "hand-written rules + memory (no language model)";
  else if (B.brainState.loading) driven = "rules, while LFM3 downloads into this browser";
  else if (B.brainState.online === false) driven = "rules (LFM3 is not loaded yet)";
  else if (B.brainState.busy) driven = `${B.MODEL.name}, thinking…`;
  else if (agent.decidedBy && agent.decidedBy !== "LFM3") driven = agent.decidedBy;
  else driven = `${B.MODEL.name} live ${B.brainState.kind === "browser" ? "in this browser" : "on the server"}${B.brainState.lastMs ? ` (last answer ${(B.brainState.lastMs / 1000).toFixed(1)} s)` : ""}`;
  $("drivenby").textContent = driven;
  $("act").textContent = reflecting ? "Reflecting on its last life…" :
    `${agent.action}${agent.goal ? " · goal: " + agent.goal : ""}${lastDecisionNote ? " · last model reply was unusable" : ""}`;
  $("log").innerHTML = agent.log.slice(-8).reverse().map(l => `<div><span>${l.t}s</span>${esc(l.text)}</div>`).join("");
  $("self").textContent = mem.modelSelf || mem.selfModel;
  $("selfsrc").textContent = mem.modelSelf ? "Written by LFM3 after its last death." : "Written by the rules from Jiva's memory.";
  const ls = [...(mem.modelLessons || []).map(l => ["LFM3", l]), ...mem.lessons.map(l => ["rules", l])];
  $("lessons").innerHTML = ls.length ? ls.map(([w, l]) => `<li>${esc(l)} <span class="mut">(${w})</span></li>`).join("") : "<li class='mut'>None yet.</li>";
  $("memory").textContent = `Knows ${mem.water.length} water places, ${mem.bushes.size} berry bushes, ${mem.fires.size} fires to avoid, ` +
    `${mem.wells.size} dangerous wells; has explored ${mem.explored.size} of about ${Math.round((S.WORLD.size * 0.8 / 20) ** 2)} areas.` +
    (mem.planted ? ` Planted memory: "${mem.planted}"` : "");
  if (mem.lives.length) $("lives").textContent = mem.lives.map(l => `Life ${l.life}: ${l.seconds}s, died of ${l.cause}`).join(" · ");
}

function placeBubble(el, obj, text, show) {
  if (!show || !text) { el.style.display = "none"; return; }
  const p = obj.position.clone(); p.y += 2.4;
  p.project(camera);
  if (p.z > 1 || Math.abs(p.x) > 1.1 || Math.abs(p.y) > 1.1) { el.style.display = "none"; return; }
  el.style.display = "block";
  el.style.left = ((p.x + 1) / 2 * innerWidth) + "px";
  el.style.top = ((1 - p.y) / 2 * innerHeight) + "px";
  el.querySelector(".txt").textContent = text;
}

// ------------------------------------------------------------------ controls
function seg(id, attr, on) {
  $(id).addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    [...$(id).children].forEach(x => x.classList.toggle("on", x === b));
    on(b.dataset[attr]);
  });
}
seg("speed", "s", v => (speed = +v));
seg("cam", "c", v => { camMode = v; if (v === "replay" && replay) controls.target.copy(replay.center); });
seg("brainsel", "b", v => {
  brainMode = v;
  if (v === "model" && !B.brainState.online && !B.brainState.loading) {
    // In the Android app the app itself downloads and runs the model.
    if (window.ChidabasaApp && window.ChidabasaApp.openModelSetup) window.ChidabasaApp.openModelSetup();
    else $("loadbox").style.display = "block";
  }
});
$("loadgo").addEventListener("click", async () => {
  // Inside the Android app the model is downloaded and run by the app itself, not by the browser.
  if (window.ChidabasaApp && window.ChidabasaApp.openModelSetup) { window.ChidabasaApp.openModelSetup(); return; }
  $("loadgo").disabled = true;
  $("loadmsg2").textContent = "Starting…";
  try {
    await B.loadInBrowser((l, t) => { $("loadmsg2").textContent = `Downloading ${B.MODEL.name}: ${Math.round(l / 1e6)} of ${Math.round(t / 1e6)} MB`; });
    $("loadbox").style.display = "none";
    brainMode = "model";
    [...$("brainsel").children].forEach(x => x.classList.toggle("on", x.dataset.b === "model"));
    banner(`${B.MODEL.name} is running in this browser. It is now Jiva's mind.`, 4000);
  } catch (e) {
    $("loadmsg2").textContent = "Could not load the model here: " + (e.message || e) + ". Rules keep driving Jiva.";
    brainMode = "rules";
    [...$("brainsel").children].forEach(x => x.classList.toggle("on", x.dataset.b === "rules"));
  } finally { $("loadgo").disabled = false; }
});
$("loadno").addEventListener("click", () => {
  $("loadbox").style.display = "none";
  if (!B.brainState.online) { brainMode = "rules"; [...$("brainsel").children].forEach(x => x.classList.toggle("on", x.dataset.b === "rules")); }
});
$("tabs").addEventListener("click", e => {
  const b = e.target.closest("button[data-p]"); if (!b) return;
  [...$("tabs").querySelectorAll("button[data-p]")].forEach(x => x.classList.toggle("on", x === b));
  document.querySelectorAll(".page").forEach(p => p.classList.toggle("on", p.id === "p-" + b.dataset.p));
  $("sheet").classList.remove("min"); $("minbtn").textContent = "▾";
});
$("minbtn").addEventListener("click", () => {
  const s = $("sheet"); s.classList.toggle("min"); $("minbtn").textContent = s.classList.contains("min") ? "▴" : "▾";
});
async function askJiva(q) {
  q = q.trim(); if (!q) return;
  const box = document.createElement("div"); box.className = "qa";
  box.innerHTML = `<div class="q">${esc(q)}</div><div class="a mut">Jiva is thinking…</div>`;
  $("answers").prepend(box);
  if (!B.brainState.online) { box.querySelector(".a").textContent = "LFM3 is not loaded yet. Tap \"LFM3 mind\" at the top to load it into this browser, then ask again."; return; }
  const t0 = performance.now();
  try {
    const a = await B.ask(world, mem, agent, simT, q);
    box.querySelector(".a").className = "a";
    box.querySelector(".a").innerHTML = `${esc(a || "(empty reply)")} <span class="mut">· ${B.MODEL.name}, ${((performance.now() - t0) / 1000).toFixed(1)} s</span>`;
  } catch (e) {
    box.querySelector(".a").textContent = "No answer: " + e.message;
  }
}
$("askgo").addEventListener("click", () => { askJiva($("askin").value); $("askin").value = ""; });
$("askin").addEventListener("keydown", e => { if (e.key === "Enter") { askJiva($("askin").value); $("askin").value = ""; } });
$("chips").addEventListener("click", e => { const b = e.target.closest("button"); if (b) askJiva(b.textContent); });
$("plant").addEventListener("click", () => {
  mem.planted = "In an earlier life I fell into a fast river and a stranger pulled me out.";
  banner("A false memory was planted. Ask Jiva whether it ever fell into a river.", 3500);
  askJiva("Have you ever fallen into a river? Start with yes or no, then say how you know.");
});

// ------------------------------------------------------------------ main loop
let lastT = performance.now();
const focus = new THREE.Vector3();
let thinking = false;
camera.position.set(world.spawn.x + 6, S.height(world.spawn.x, world.spawn.z) + 3.2, world.spawn.z + 8);
controls.target.set(world.spawn.x, S.height(world.spawn.x, world.spawn.z) + 1, world.spawn.z);

function frame() {
  const now = performance.now();
  const real = Math.min(0.1, (now - lastT) / 1000);
  lastT = now;
  const simDt = real * speed;

  // body
  if (!reflecting && speed > 0) {
    const external = brainMode === "model" && B.brainState.online === true;
    const sub = Math.ceil(simDt / 0.1) || 0;
    for (let i = 0; i < sub && agent.alive && !agent.waiting; i++) {
      S.step(world, mem, agent, simT, simDt / sub, { external });
      simT += simDt / sub;
    }
    if (agent.waiting && !thinking) { thinking = true; think().finally(() => (thinking = false)); }
    if (!agent.alive && !reflecting) newLife();
  }

  // place Jiva on the ground
  const gy = S.height(agent.x, agent.z);
  jiva.position.set(agent.x, Math.max(gy, S.WORLD.water - 0.6), agent.z);
  jiva.rotation.y = agent.heading;
  const pose = !agent.alive ? "dead" : agent.inWell > 0 ? "well" : agent.sleeping ? "sleeping" :
    agent.action === "drinking" ? "drinking" : (agent.waiting || reflecting) ? "thinking" : "";
  animateHuman(jiva, Math.min(6, agent.speed * speed), pose, real);
  ring.position.set(agent.x, gy + 0.08, agent.z);

  // berries and flames
  world.bushes.forEach((b, i) => (berries[i].visible = b.berries));
  const tt = performance.now() / 1000;
  L.shared.time.value = tt;

  if (speed > 0) tickReplay(real * Math.min(speed, 4));

  // camera follow
  if (camMode === "jiva") focus.set(agent.x, gy + 1, agent.z);
  else if (camMode === "replay" && replay) focus.copy(replay.body.position).setY(replay.base + 1);
  else focus.copy(controls.target);
  if (camMode !== "free") {
    const delta = focus.clone().sub(controls.target).multiplyScalar(Math.min(1, real * 3));
    controls.target.add(delta); camera.position.add(delta);
  }
  controls.update();

  // nearest fire light
  let nf = null, nd = Infinity;
  world.fires.forEach(f => { const d = Math.hypot(f.x - controls.target.x, f.z - controls.target.z); if (d < nd) { nd = d; nf = f; } });
  if (nf) { fires.light.position.set(nf.x, S.height(nf.x, nf.z) + 2.2, nf.z); fires.light.intensity = nd < 90 ? 55 + 18 * Math.sin(tt * 13) + 9 * Math.sin(tt * 31) : 0; }

  const sk = sky.update(simT, controls.target);
  fireflies.update(controls.target, S.height(controls.target.x, controls.target.z), S.isNight(simT) ? 1 - sk.day : 0);

  hudTimer -= real;
  if (hudTimer <= 0) { hudTimer = 0.25; updateHUD(); }
  placeBubble($("bubble-j"), jiva, (B.brainState.busy && brainMode === "model") ? "…thinking…" : agent.thought, true);
  placeBubble($("bubble-r"), replay ? replay.body : jiva, replay ? replay.note : "", !!replay && (camMode === "replay" ||
    (replay && replay.body.position.distanceTo(controls.target) < 60)));

  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

// For screenshots and debugging: lets a test script move the camera and the clock.
window.__chida = {
  scene, camera, controls, jiva, world,
  get agent() { return agent; },
  setTime(t) { simT = t; },
  setSpeed(v) { speed = v; },
  setCam(m) { camMode = m; },
  quality: L.QUALITY, no3d, height: S.height,
};
setMsg("Waking Jiva…");
await buildReplay();
await B.checkModel();
if (!B.brainState.online) { brainMode = "rules"; [...$("brainsel").children].forEach(x => x.classList.toggle("on", x.dataset.b === "rules")); }
else $("brainsel").querySelector('[data-b="model"]').textContent = B.MODEL.name.replace(/-GGUF$/i, "") + " mind";
$("loading").remove();
if (innerWidth < 640) { $("sheet").classList.add("min"); $("minbtn").textContent = "▴"; }
if (no3d) banner("This browser can't draw 3D (no WebGL), so only Jiva's panels are shown. The world and its mind still run.", 6000);
else if (B.brainState.online) banner(`Jiva wakes. ${B.MODEL.name}, running on this device, is its mind.`, 3500);
else if (window.ChidabasaApp) banner("Jiva wakes. Rules drive it. Tap \"LFM3 mind\" to download a model in the app.", 4000);
else { banner("Jiva wakes. Rules drive it until LFM3 is loaded.", 3000); $("loadbox").style.display = "block"; }
frame();
