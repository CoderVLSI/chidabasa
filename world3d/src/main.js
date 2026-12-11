// Chidabasa 3D world: rendering, camera, HUD, and the loop that joins the body (sim.js)
// to its mind (brain.js: LFM3 live, or hand-written rules).

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import * as S from "./sim.js";
import * as B from "./brain.js";

const $ = id => document.getElementById(id);
const setMsg = m => { const el = $("loadmsg"); if (el) el.textContent = m; };

// ------------------------------------------------------------------ renderer, scene, camera
const canvas = $("c");
let renderer, no3d = false;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
} catch (e) {
  // No WebGL here: keep the world, the body and the mind running, and show the panels only.
  no3d = true;
  renderer = { shadowMap: {}, setPixelRatio() {}, setSize() {}, render() {}, domElement: canvas };
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.6));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x9cc7e8, 120, 520);
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.5, 2000);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.48;
controls.minDistance = 4;
controls.maxDistance = 420;
controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ------------------------------------------------------------------ light, sky
const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x4a5a3a, 0.9);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff2d8, 2.2);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
const sc = sun.shadow.camera;
sc.left = -70; sc.right = 70; sc.top = 70; sc.bottom = -70; sc.near = 1; sc.far = 400;
sun.shadow.bias = -0.0008;
scene.add(sun, sun.target);
const moon = new THREE.DirectionalLight(0x8fa8ff, 0.0);
scene.add(moon, moon.target);

const sunDisk = new THREE.Mesh(new THREE.SphereGeometry(14, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffe9a8, fog: false }));
const moonDisk = new THREE.Mesh(new THREE.SphereGeometry(9, 16, 12), new THREE.MeshBasicMaterial({ color: 0xdfe6ff, fog: false }));
scene.add(sunDisk, moonDisk);

const stars = (() => {
  const n = 1500, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const u = Math.random(), v = Math.random() * 0.5 + 0.02;
    const th = u * Math.PI * 2, ph = Math.acos(1 - v);
    pos.set([900 * Math.sin(ph) * Math.cos(th), 900 * Math.cos(ph), 900 * Math.sin(ph) * Math.sin(th)], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const m = new THREE.PointsMaterial({ color: 0xffffff, size: 2, sizeAttenuation: false, transparent: true, opacity: 0, fog: false });
  const p = new THREE.Points(g, m);
  scene.add(p);
  return p;
})();

const DAY_SKY = new THREE.Color(0x9cc7e8), DUSK_SKY = new THREE.Color(0xe39a6b), NIGHT_SKY = new THREE.Color(0x0b1224);

function updateSky(t, focus) {
  const d = S.timeOfDay(t);                      // 0 midnight, 0.5 noon
  const ang = (d - 0.25) * Math.PI * 2;          // sunrise at 0.25
  const sx = Math.cos(ang), sy = Math.sin(ang);
  sun.position.set(focus.x + sx * 260, sy * 260, focus.z + 80);
  sun.target.position.copy(focus);
  sunDisk.position.set(focus.x + sx * 800, sy * 800, focus.z + 250);
  moon.position.set(focus.x - sx * 260, -sy * 260, focus.z - 80);
  moon.target.position.copy(focus);
  moonDisk.position.set(focus.x - sx * 800, -sy * 800, focus.z - 250);
  const day = THREE.MathUtils.clamp(sy * 3 + 0.25, 0, 1);
  const dusk = Math.max(0, 1 - Math.abs(sy) * 5) * (sy > -0.2 ? 1 : 0);
  sun.intensity = 2.4 * day;
  moon.intensity = 0.35 * (1 - day);
  hemi.intensity = 0.25 + 0.75 * day;
  const sky = NIGHT_SKY.clone().lerp(DAY_SKY, day).lerp(DUSK_SKY, dusk * 0.45);
  scene.background = sky;
  scene.fog.color.copy(sky);
  stars.material.opacity = 1 - day;
  sunDisk.visible = sy > -0.1;
  moonDisk.visible = sy < 0.1;
  renderer.toneMappingExposure = 0.75 + 0.35 * day;
}

// ------------------------------------------------------------------ terrain and water
setMsg("Shaping hills and rivers…");
const SIZE = S.WORLD.size, SEG = 220;
function buildTerrain() {
  const g = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position, col = new Float32Array(pos.count * 3);
  const sand = new THREE.Color(0xd8c38f), grass = new THREE.Color(0x5f9a3e), dark = new THREE.Color(0x3f6e2c),
    rock = new THREE.Color(0x857b70), snow = new THREE.Color(0xf2f4f7), mud = new THREE.Color(0x6b5a3e), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), h = S.height(x, z), sl = S.slope(x, z);
    pos.setY(i, h);
    if (h < -0.5) c.copy(mud);
    else if (h < 1.2) c.copy(sand);
    else if (h > 34) c.copy(snow);
    else if (sl > 0.9 || h > 24) c.copy(rock);
    else c.copy(grass).lerp(dark, Math.min(1, Math.max(0, (h - 2) / 20)));
    c.offsetHSL(0, 0, (Math.sin(x * 0.7) * Math.cos(z * 0.6)) * 0.02);
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }));
  m.receiveShadow = true;
  scene.add(m);
}
buildTerrain();

const water = new THREE.Mesh(new THREE.PlaneGeometry(SIZE * 1.4, SIZE * 1.4, 1, 1).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: 0x2b7fb8, transparent: true, opacity: 0.78, roughness: 0.15, metalness: 0.1 }));
water.position.y = S.WORLD.water + 0.05;
water.receiveShadow = true;
scene.add(water);

// ------------------------------------------------------------------ world objects
setMsg("Planting the forest…");
const world = S.makeWorld();
const dummy = new THREE.Object3D();

function instanced(geo, mat, items, place, shadow = true) {
  const m = new THREE.InstancedMesh(geo, mat, items.length);
  items.forEach((it, i) => { place(it, dummy); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); });
  m.castShadow = shadow; m.receiveShadow = true;
  scene.add(m);
  return m;
}
const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 2.4, 6).translate(0, 1.2, 0);
const pineGeo = new THREE.ConeGeometry(1.5, 4.2, 7).translate(0, 4.2, 0);
const leafGeo = new THREE.IcosahedronGeometry(1.8, 0).translate(0, 3.6, 0);
const pines = world.trees.filter(t => t.kind === 0), broad = world.trees.filter(t => t.kind === 1);
const placeTree = (t, o) => { o.position.set(t.x, S.height(t.x, t.z) - 0.1, t.z); o.scale.setScalar(t.s); o.rotation.set(0, t.x, 0); };
instanced(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 1 }), world.trees, placeTree);
instanced(pineGeo, new THREE.MeshStandardMaterial({ color: 0x2f6b3a, roughness: 0.9, flatShading: true }), pines, placeTree);
instanced(leafGeo, new THREE.MeshStandardMaterial({ color: 0x4f8f3a, roughness: 0.9, flatShading: true }), broad, placeTree);
instanced(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: 0x8a8580, roughness: 1, flatShading: true }),
  world.rocks, (r, o) => { o.position.set(r.x, S.height(r.x, r.z) + r.s * 0.2, r.z); o.scale.set(r.s, r.s * 0.7, r.s * 1.2); o.rotation.set(r.r, r.r * 2, 0); });

// berry bushes: a green mound plus red berries that disappear when eaten
const bushMesh = instanced(new THREE.IcosahedronGeometry(1.1, 1), new THREE.MeshStandardMaterial({ color: 0x2e7d32, roughness: 0.9, flatShading: true }),
  world.bushes, (b, o) => { o.position.set(b.x, S.height(b.x, b.z) + 0.6, b.z); o.scale.set(1, 0.75, 1); });
const berryGeo = new THREE.SphereGeometry(0.16, 6, 4);
const berryMat = new THREE.MeshStandardMaterial({ color: 0xd81b60, emissive: 0x4a0016, roughness: 0.5 });
const berries = world.bushes.map(b => {
  const g = new THREE.Group();
  for (let k = 0; k < 7; k++) {
    const s = new THREE.Mesh(berryGeo, berryMat);
    const a = k * 0.9, r = 0.85;
    s.position.set(Math.cos(a) * r, 0.5 + (k % 3) * 0.25, Math.sin(a) * r);
    g.add(s);
  }
  g.position.set(b.x, S.height(b.x, b.z) + 0.3, b.z);
  scene.add(g);
  return g;
});
void bushMesh;

// fires: glowing flames; one point light follows the fire nearest the focus
const flameMat = new THREE.MeshStandardMaterial({ color: 0xff7a1a, emissive: 0xff5a00, emissiveIntensity: 2.2, transparent: true, opacity: 0.9 });
const flames = world.fires.map(f => {
  const g = new THREE.Group();
  const logs = new THREE.Mesh(new THREE.TorusGeometry(f.r * 0.7, 0.25, 5, 10).rotateX(Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x3b2a1c, roughness: 1 }));
  g.add(logs);
  for (let k = 0; k < 5; k++) {
    const c = new THREE.Mesh(new THREE.ConeGeometry(0.6 + Math.random() * 0.5, 1.6 + Math.random() * 1.6, 6), flameMat);
    c.position.set((Math.random() - 0.5) * f.r, 0.9, (Math.random() - 0.5) * f.r);
    g.add(c);
  }
  g.position.set(f.x, S.height(f.x, f.z) + 0.1, f.z);
  scene.add(g);
  return g;
});
const fireLight = new THREE.PointLight(0xff8a3d, 0, 40, 1.6);
scene.add(fireLight);

// wells: a ring of stones around a dark shaft
const wellStone = new THREE.MeshStandardMaterial({ color: 0x9e9588, roughness: 1, flatShading: true });
world.wells.forEach(w => {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(w.r + 0.35, w.r + 0.45, 0.9, 14, 1, true), wellStone);
  ring.position.y = 0.45; ring.castShadow = true;
  const hole = new THREE.Mesh(new THREE.CircleGeometry(w.r, 14).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x050505 }));
  hole.position.y = 0.06;
  g.add(ring, hole);
  g.position.set(w.x, S.height(w.x, w.z), w.z);
  scene.add(g);
});

// ------------------------------------------------------------------ human-like bodies
function makeHuman(skin, cloth, pants) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const mat = c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 });
  const limb = (r, l, m) => { const g = new THREE.CapsuleGeometry(r, l, 4, 8).translate(0, -l / 2 - r, 0); const x = new THREE.Mesh(g, m); x.castShadow = true; return x; };
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.6, 4, 10), mat(cloth));
  torso.position.y = 1.25; torso.castShadow = true;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 14, 10), mat(skin));
  head.position.y = 1.83; head.castShadow = true;
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.23, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), mat(0x2b1d14));
  hair.position.y = 1.86;
  const mk = (x, y, r, l, m) => { const p = new THREE.Group(); p.position.set(x, y, 0); p.add(limb(r, l, m)); body.add(p); return p; };
  const armL = mk(-0.38, 1.58, 0.08, 0.5, mat(skin)), armR = mk(0.38, 1.58, 0.08, 0.5, mat(skin));
  const legL = mk(-0.14, 0.92, 0.1, 0.62, mat(pants)), legR = mk(0.14, 0.92, 0.1, 0.62, mat(pants));
  body.add(torso, head, hair);
  root.userData = { body, armL, armR, legL, legR, phase: 0 };
  scene.add(root);
  return root;
}
function animateHuman(h, speed, pose, dt) {
  const u = h.userData;
  u.phase += dt * speed * 3.2;
  const sw = Math.min(1, speed / 2) * 0.7;
  u.legL.rotation.x = Math.sin(u.phase) * sw; u.legR.rotation.x = -Math.sin(u.phase) * sw;
  u.armL.rotation.x = -Math.sin(u.phase) * sw * 0.8; u.armR.rotation.x = Math.sin(u.phase) * sw * 0.8;
  let tx = 0, ty = 0;
  if (pose === "sleeping" || pose === "dead") { tx = -Math.PI / 2; ty = 0.25; }
  else if (pose === "drinking" || pose === "thinking") { tx = pose === "drinking" ? 0.6 : 0.12; }
  else if (pose === "well") { ty = -1.6; }
  u.body.rotation.x += (tx - u.body.rotation.x) * Math.min(1, dt * 4);
  u.body.position.y += (ty - u.body.position.y) * Math.min(1, dt * 4);
}

const jiva = makeHuman(0xc68a5a, 0xf0e6d2, 0x3d5a80);
const ring = new THREE.Mesh(new THREE.RingGeometry(0.7, 0.9, 24).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0xffc857, transparent: true, opacity: 0.8 }));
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
    new THREE.MeshStandardMaterial({ color: 0xbfb6a6, roughness: 1 }));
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
  const body = makeHuman(0xb07a52, 0xe8833a, 0x5b3a29);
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
  if (v === "model" && !B.brainState.online && !B.brainState.loading) $("loadbox").style.display = "block";
});
$("loadgo").addEventListener("click", async () => {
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
camera.position.set(world.spawn.x + 18, S.height(world.spawn.x, world.spawn.z) + 14, world.spawn.z + 22);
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
  animateHuman(jiva, agent.speed * (speed > 0 ? 1 : 0), pose, real);
  ring.position.set(agent.x, gy + 0.08, agent.z);

  // berries and flames
  world.bushes.forEach((b, i) => (berries[i].visible = b.berries));
  const tt = performance.now() / 1000;
  flames.forEach((f, i) => { f.children.forEach((c, k) => { if (k) c.scale.y = 0.85 + 0.25 * Math.sin(tt * 9 + k * 1.7 + i); }); });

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
  if (nf) { fireLight.position.set(nf.x, S.height(nf.x, nf.z) + 2.5, nf.z); fireLight.intensity = nd < 90 ? 40 + 15 * Math.sin(tt * 13) : 0; }

  updateSky(simT, controls.target);
  water.material.color.setHSL(0.56, 0.55, 0.32 + 0.03 * Math.sin(tt * 0.8));

  hudTimer -= real;
  if (hudTimer <= 0) { hudTimer = 0.25; updateHUD(); }
  placeBubble($("bubble-j"), jiva, (B.brainState.busy && brainMode === "model") ? "…thinking…" : agent.thought, true);
  placeBubble($("bubble-r"), replay ? replay.body : jiva, replay ? replay.note : "", !!replay && (camMode === "replay" ||
    (replay && replay.body.position.distanceTo(controls.target) < 60)));

  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

setMsg("Waking Jiva…");
await buildReplay();
await B.checkModel();
if (!B.brainState.online) { brainMode = "rules"; [...$("brainsel").children].forEach(x => x.classList.toggle("on", x.dataset.b === "rules")); }
$("loading").remove();
if (innerWidth < 640) { $("sheet").classList.add("min"); $("minbtn").textContent = "▴"; }
if (no3d) banner("This browser can't draw 3D (no WebGL), so only Jiva's panels are shown. The world and its mind still run.", 6000);
else if (B.brainState.online) banner("Jiva wakes. LFM3-1.7B on the server is its mind.", 3500);
else { banner("Jiva wakes. Rules drive it until LFM3 is loaded.", 3000); $("loadbox").style.display = "block"; }
frame();
