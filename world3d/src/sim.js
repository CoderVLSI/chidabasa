// Chidabasa 3D world: simulation only (no rendering), so it can be tested in Node.
//
// The world is a valley of hills, lakes and forest. Jiva, a human-like body, has needs
// (hydration, energy, health), sees what is near it, remembers where it saw things across
// lives, writes lessons when it dies, and keeps a short self-description.
// Jiva is driven by hand-written rules plus that memory. There is no language model here.

// ------------------------------------------------------------------ random + noise
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(ix, iy, seed) {
  let h = (ix * 374761393 + iy * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise(x, y, seed) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed), b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed), d = hash2(ix + 1, iy + 1, seed);
  return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
}

function fbm(x, y, seed, oct = 5) {
  let s = 0, amp = 1, f = 1, norm = 0;
  for (let i = 0; i < oct; i++) {
    s += amp * valueNoise(x * f, y * f, seed + i * 17);
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return s / norm;
}

// ------------------------------------------------------------------ constants
export const WORLD = {
  size: 600,           // metres across
  water: 0,            // water level
  daySeconds: 240,     // one full day at 1x speed
  seed: 1947,
};

export const RATES = {
  hydration: 0.3,      // per second
  energy: 0.16,        // per second, plus walking cost
  walkEnergy: 0.12,
  starve: 2.5,         // health lost per second while hydration or energy is 0
  fire: 18,            // health lost per second inside a fire
  drink: 25,           // hydration gained per second while drinking
  eat: 35,             // energy gained per berry bush
  restEnergy: 0.35,    // energy gained per second while resting
  regrow: 90,          // seconds for a bush to regrow berries
  walk: 3.2,           // metres per second
  sight: 30,           // metres
};

// ------------------------------------------------------------------ terrain
export function height(x, z) {
  const s = WORLD.seed;
  const n = fbm(x / 140, z / 140, s);
  const ridges = 1 - Math.abs(fbm(x / 90 + 7, z / 90 - 3, s + 99) * 2 - 1);
  // a winding river through the valley
  const riverX = 60 * Math.sin(z / 95) + 25 * Math.sin(z / 37 + 1.3) - 40;
  const dRiver = Math.abs(x - riverX);
  const river = Math.max(0, 1 - dRiver / 16);
  // a central lake
  const dLake = Math.hypot(x - 110, z + 90);
  const lake = Math.max(0, 1 - dLake / 55);
  // edges rise into mountains
  const edge = Math.max(0, (Math.max(Math.abs(x), Math.abs(z)) - WORLD.size * 0.36) / (WORLD.size * 0.14));
  let h = (n - 0.42) * 28 + ridges * 9 + edge * edge * 60;
  h -= river * river * 14 + lake * lake * 18;
  return h;
}

export function isWater(x, z) {
  return height(x, z) < WORLD.water;
}

export function slope(x, z) {
  const e = 1.0;
  return Math.hypot(height(x + e, z) - height(x - e, z), height(x, z + e) - height(x, z - e)) / (2 * e);
}

// ------------------------------------------------------------------ world things
export function makeWorld(seed = WORLD.seed) {
  const rnd = mulberry32(seed);
  const half = WORLD.size * 0.42;
  const pick = (ok, tries = 4000) => {
    for (let i = 0; i < tries; i++) {
      const x = (rnd() * 2 - 1) * half, z = (rnd() * 2 - 1) * half;
      if (ok(x, z)) return [x, z];
    }
    return null;
  };
  const dry = (x, z) => height(x, z) > 0.8 && slope(x, z) < 0.6;

  const bushes = [];
  for (let i = 0; i < 70; i++) {
    const p = pick((x, z) => dry(x, z) && height(x, z) < 14);
    if (p) bushes.push({ id: i, x: p[0], z: p[1], berries: true, regrowAt: 0 });
  }
  const fires = [];
  for (let i = 0; i < 14; i++) {
    const p = pick(dry);
    if (p) fires.push({ id: i, x: p[0], z: p[1], r: 3.2 });
  }
  const wells = [];
  for (let i = 0; i < 9; i++) {
    const p = pick(dry);
    if (p) wells.push({ id: i, x: p[0], z: p[1], r: 1.4 });
  }
  const trees = [];
  for (let i = 0; i < 2600; i++) {
    const p = pick((x, z) => dry(x, z) && height(x, z) < 26 && fbm(x / 60, z / 60, 5) > 0.42, 30);
    if (p) trees.push({ x: p[0], z: p[1], s: 0.7 + rnd() * 0.9, kind: rnd() < 0.35 ? 1 : 0 });
  }
  const rocks = [];
  for (let i = 0; i < 500; i++) {
    const p = pick((x, z) => height(x, z) > 0.3, 30);
    if (p) rocks.push({ x: p[0], z: p[1], s: 0.4 + rnd() * 1.6, r: rnd() * Math.PI });
  }
  // the spawn: a dry, gentle spot near the middle, away from fires and wells
  const spawn = pick((x, z) => dry(x, z) && Math.hypot(x, z) < 90 &&
    fires.every(f => Math.hypot(f.x - x, f.z - z) > 25) &&
    wells.every(w => Math.hypot(w.x - x, w.z - z) > 15)) || [0, 0];
  return { bushes, fires, wells, trees, rocks, spawn: { x: spawn[0], z: spawn[1] }, rnd };
}

// nearest water edge point from (x,z), found by marching outward on rays
export function findWaterNear(x, z, radius) {
  let best = null;
  for (let a = 0; a < 24; a++) {
    const ang = (a / 24) * Math.PI * 2;
    for (let d = 2; d <= radius; d += 2) {
      const px = x + Math.cos(ang) * d, pz = z + Math.sin(ang) * d;
      if (isWater(px, pz)) {
        if (!best || d < best.d) best = { x: px, z: pz, d };
        break;
      }
    }
  }
  return best;
}

// ------------------------------------------------------------------ memory (lasts across lives)
export function makeMemory() {
  return {
    lives: [],                 // {life, seconds, cause, drank, ate, burns, wells}
    water: [],                 // remembered water edge points [{x,z}]
    bushes: new Set(),         // ids of bushes it has seen
    fires: new Set(),          // ids of fires it knows are dangerous (learned by getting burned or seeing)
    wells: new Set(),          // ids of wells it knows are dangerous (learned by falling in)
    seenWells: new Set(),      // wells it has seen but does not yet know are dangerous
    lessons: [],
    selfModel: "I have just begun. I do not yet know what I am or what this place is.",
    explored: new Set(),       // coarse 20 m cells it has visited
  };
}

function rememberWater(mem, p) {
  if (mem.water.some(w => Math.hypot(w.x - p.x, w.z - p.z) < 12)) return false;
  mem.water.push({ x: p.x, z: p.z });
  return true;
}

function addLesson(mem, text) {
  if (!mem.lessons.includes(text)) mem.lessons.push(text);
  if (mem.lessons.length > 8) mem.lessons.shift();
}

// ------------------------------------------------------------------ the agent
export function makeAgent(world, mem) {
  return {
    x: world.spawn.x, z: world.spawn.z, heading: 0,
    hydration: 100, energy: 100, health: 100,
    alive: true, age: 0, life: mem.lives.length + 1,
    action: "looking around", thought: "I open my eyes.",
    target: null, goal: null, inWell: 0, sleeping: false, speed: 0,
    stats: { drank: 0, ate: 0, burns: 0, wells: 0 },
    log: [],
  };
}

function say(agent, thought) {
  if (agent.thought !== thought) {
    agent.thought = thought;
    agent.log.push({ t: Math.round(agent.age), text: thought });
    if (agent.log.length > 40) agent.log.shift();
  }
}

function nearest(list, x, z, filter) {
  let best = null, bd = Infinity;
  for (const it of list) {
    if (filter && !filter(it)) continue;
    const d = Math.hypot(it.x - x, it.z - z);
    if (d < bd) { bd = d; best = it; }
  }
  return best ? { item: best, d: bd } : null;
}

export function timeOfDay(t) {
  return (t / WORLD.daySeconds + 0.3) % 1;  // 0 = midnight, 0.5 = noon; start in the morning
}
export function isNight(t) {
  const d = timeOfDay(t);
  return d < 0.22 || d > 0.8;
}

// One simulation step of dt seconds. `t` is world time.
export function step(world, mem, agent, t, dt, opts = {}) {
  if (!agent.alive || agent.waiting) return;
  agent.age += dt;

  // regrow berries
  for (const b of world.bushes) if (!b.berries && t >= b.regrowAt) b.berries = true;

  // ---- perception: remember what is in sight
  const sight = RATES.sight;
  for (const b of world.bushes) if (Math.hypot(b.x - agent.x, b.z - agent.z) < sight) mem.bushes.add(b.id);
  for (const f of world.fires) if (Math.hypot(f.x - agent.x, f.z - agent.z) < sight * 0.6 && mem.fires.has(f.id) === false && agent.stats.burns > 0) mem.fires.add(f.id);
  for (const w of world.wells) if (Math.hypot(w.x - agent.x, w.z - agent.z) < sight) mem.seenWells.add(w.id);
  if (Math.floor(agent.age * 2) !== Math.floor((agent.age - dt) * 2)) {
    const wp = findWaterNear(agent.x, agent.z, sight);
    if (wp && rememberWater(mem, wp)) say(agent, "I can see water over there. I will remember this place.");
  }
  mem.explored.add(`${Math.floor(agent.x / 20)},${Math.floor(agent.z / 20)}`);

  // ---- body
  const moving = agent.speed > 0.1;
  agent.hydration = Math.max(0, agent.hydration - RATES.hydration * dt);
  agent.energy = Math.max(0, agent.energy - (RATES.energy + (moving ? RATES.walkEnergy : 0)) * dt);
  if (agent.hydration === 0 || agent.energy === 0) agent.health -= RATES.starve * dt;

  for (const f of world.fires) {
    if (Math.hypot(f.x - agent.x, f.z - agent.z) < f.r) {
      agent.health -= RATES.fire * dt;
      if (!mem.fires.has(f.id)) {
        mem.fires.add(f.id);
        agent.stats.burns++;
        addLesson(mem, "Fire burns. Keep away from the flames.");
        say(agent, "It burns! I will never walk into fire again.");
      }
      agent.target = { x: agent.x + (agent.x - f.x) * 3, z: agent.z + (agent.z - f.z) * 3 };
      agent.goal = "flee";
    }
  }

  if (agent.inWell > 0) {
    agent.inWell -= dt;
    agent.speed = 0;
    agent.action = "climbing out of a well";
    if (agent.inWell <= 0) say(agent, "I climbed out. My leg hurts.");
    finishStep(world, mem, agent);
    return;
  }
  for (const w of world.wells) {
    if (Math.hypot(w.x - agent.x, w.z - agent.z) < w.r * 0.8 && !mem.wells.has(w.id)) {
      mem.wells.add(w.id);
      agent.stats.wells++;
      agent.health -= 45;
      agent.inWell = 12;
      addLesson(mem, "The stone rings are wells. I fell into one. Walk around them.");
      say(agent, "I fell into a deep well! I must remember these stone rings.");
      finishStep(world, mem, agent);
      return;
    }
  }

  // ---- decide (hand-written rules + memory)
  const night = isNight(t);
  let goal = agent.goal;
  const reached = agent.target && Math.hypot(agent.target.x - agent.x, agent.target.z - agent.z) < 2.2;

  if (goal === "drink" && reached && isWater(agent.target.x, agent.target.z) || goal === "drinking") {
    agent.goal = "drinking"; agent.speed = 0; agent.action = "drinking";
    agent.hydration = Math.min(100, agent.hydration + RATES.drink * dt);
    if (agent.hydration >= 99) { agent.stats.drank++; agent.goal = null; agent.target = null; say(agent, "That water was good."); }
    finishStep(world, mem, agent);
    return;
  }
  if (goal === "eat" && reached) {
    const b = nearest(world.bushes, agent.x, agent.z);
    if (b && b.d < 3 && b.item.berries) {
      b.item.berries = false; b.item.regrowAt = t + RATES.regrow;
      agent.energy = Math.min(100, agent.energy + RATES.eat);
      agent.stats.ate++;
      say(agent, "Berries. My strength comes back.");
    } else {
      say(agent, "No berries left on this bush. I will look for another.");
      if (b) b.item.emptySeenAt = t;
    }
    agent.goal = null; agent.target = null;
  }
  if (goal === "sleep") {
    if (!night || agent.hydration < 35 || agent.energy < 25) {
      agent.goal = null; agent.sleeping = false; say(agent, night ? "I am too needy to sleep." : "Morning. Time to move.");
    } else {
      agent.speed = 0; agent.sleeping = true; agent.action = "sleeping";
      agent.energy = Math.min(100, agent.energy + RATES.restEnergy * dt + RATES.energy * dt);
      finishStep(world, mem, agent);
      return;
    }
  }
  if (goal === "flee" && reached) { agent.goal = null; agent.target = null; }
  if ((goal === "explore" || goal === "water-search") && reached) { agent.goal = null; agent.target = null; }

  if (!agent.goal) {
    if (opts.external) {            // an outside mind (the language model) decides
      agent.waiting = true;
      agent.speed = 0;
      agent.action = "thinking";
      finishStep(world, mem, agent);
      return;
    }
    applyDecision(world, mem, agent, t, ruleDecision(world, mem, agent, t));
  }

  // ---- move toward the target, steering around known dangers
  if (agent.target) {
    let dx = agent.target.x - agent.x, dz = agent.target.z - agent.z;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d; dz /= d;
    const avoid = (x, z, r) => {
      const ax = agent.x - x, az = agent.z - z, ad = Math.hypot(ax, az);
      if (ad < r + 6) { const k = (r + 6 - ad) / (r + 6) * 2.2; dx += (ax / ad) * k; dz += (az / ad) * k; }
    };
    if (agent.goal !== "flee") {
      for (const f of world.fires) if (mem.fires.has(f.id)) avoid(f.x, f.z, f.r);
      for (const w of world.wells) if (mem.wells.has(w.id)) avoid(w.x, w.z, w.r);
    }
    // keep out of deep water unless drinking at the edge
    const nx = agent.x + dx * 2, nz = agent.z + dz * 2;
    if (height(nx, nz) < -1.2 && agent.goal !== "drink") { const tmp = dx; dx = -dz; dz = tmp; }
    const n = Math.hypot(dx, dz) || 1;
    dx /= n; dz /= n;
    const sp = RATES.walk * (agent.health < 30 ? 0.6 : 1) * (1 / (1 + slope(agent.x, agent.z)));
    agent.x += dx * sp * dt; agent.z += dz * sp * dt;
    agent.heading = Math.atan2(dx, dz);
    agent.speed = sp;
    agent.action = { drink: "walking to water", eat: "walking to food", explore: "exploring",
      "water-search": "searching for water", flee: "getting away" }[agent.goal] || "walking";
    if (agent.goal === "drink" && Math.hypot(agent.target.x - agent.x, agent.target.z - agent.z) < 2.2) {
      agent.goal = "drinking";
    }
  } else {
    agent.speed = 0;
  }
  finishStep(world, mem, agent);
}

function finishStep(world, mem, agent) {
  if (agent.health <= 0 && agent.alive) {
    agent.health = 0;
    agent.alive = false;
    const cause = agent.hydration === 0 ? "thirst" : agent.energy === 0 ? "hunger" :
      agent.stats.wells && agent.inWell > 0 ? "a fall into a well" : "burns";
    agent.cause = cause;
    say(agent, `I am dying of ${cause}.`);
    endLife(mem, agent);
  }
}

export function endLife(mem, agent) {
  const rec = { life: agent.life, seconds: Math.round(agent.age), cause: agent.cause || "unknown", ...agent.stats };
  mem.lives.push(rec);
  if (rec.cause === "thirst") addLesson(mem, mem.water.length
    ? "Thirst comes fastest. Go back to the water I know before I am very thirsty."
    : "Thirst comes fastest. Find water early, before anything else.");
  if (rec.cause === "hunger") addLesson(mem, "Eat when hunger starts, not when I am weak.");
  updateSelfModel(mem);
}

export function updateSelfModel(mem) {
  const n = mem.lives.length;
  const avg = n ? Math.round(mem.lives.reduce((s, l) => s + l.seconds, 0) / n) : 0;
  const causes = [...new Set(mem.lives.map(l => l.cause))];
  mem.selfModel =
    `I am Jiva, a body in this valley. I have lived ${n} ${n === 1 ? "life" : "lives"}` +
    (n ? `, on average ${avg} seconds each, and died of ${causes.join(", ")}.` : ".") +
    ` I need water most of all, then food. I know ${mem.water.length} water ${mem.water.length === 1 ? "place" : "places"} and ${mem.bushes.size} berry bushes.` +
    (mem.fires.size ? ` I know ${mem.fires.size} fires to avoid.` : "") +
    (mem.wells.size ? ` I know the stone wells are dangerous.` : "") +
    ` What I am beyond this body and these memories, I do not know.`;
}

// ------------------------------------------------------------------ deciding
export const GOALS = ["drink", "eat", "explore", "sleep", "avoid"];

// What the body can sense and remember right now, in plain words (for the model and the HUD).
export function senses(world, mem, agent, t) {
  const r = v => Math.round(v);
  const dir = (x, z) => {
    const a = Math.atan2(x - agent.x, -(z - agent.z)) * 180 / Math.PI;
    return ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"][((Math.round(a / 45) % 8) + 8) % 8];
  };
  const near = (list, f) => list.filter(f).map(i => ({ i, d: Math.hypot(i.x - agent.x, i.z - agent.z) }))
    .filter(o => o.d < RATES.sight).sort((a, b) => a.d - b.d);
  const seenWater = findWaterNear(agent.x, agent.z, RATES.sight);
  const bushes = near(world.bushes, () => true);
  const fires = near(world.fires, () => true);
  const wells = near(world.wells, () => true);
  const kw = nearest(mem.water, agent.x, agent.z);
  const kf = nearest(world.bushes, agent.x, agent.z, b => mem.bushes.has(b.id));
  return {
    body: { hydration: r(agent.hydration), energy: r(agent.energy), health: r(agent.health) },
    night: isNight(t),
    see: [
      seenWater ? `water ${r(seenWater.d)} m ${dir(seenWater.x, seenWater.z)}` : null,
      bushes.length ? `${bushes.length} berry bush${bushes.length > 1 ? "es" : ""}, nearest ${r(bushes[0].d)} m ${dir(bushes[0].i.x, bushes[0].i.z)}${bushes[0].i.berries ? " with berries" : " (empty)"}` : null,
      fires.length ? `fire ${r(fires[0].d)} m ${dir(fires[0].i.x, fires[0].i.z)}` : null,
      wells.length ? `a ring of stones ${r(wells[0].d)} m ${dir(wells[0].i.x, wells[0].i.z)}` : null,
    ].filter(Boolean),
    remember: [
      kw ? `water ${r(kw.d)} m ${dir(kw.item.x, kw.item.z)} (${mem.water.length} places known)` : "no water known",
      kf ? `berries ${r(kf.d)} m ${dir(kf.item.x, kf.item.z)} (${mem.bushes.size} bushes known)` : "no berries known",
    ],
  };
}

export function ruleDecision(world, mem, agent, t) {
  const thirsty = agent.hydration < 55, hungry = agent.energy < 50;
  const knownWater = mem.water.length > 0;
  const knownFood = world.bushes.some(b => mem.bushes.has(b.id) &&
    (b.berries || !b.emptySeenAt || t - b.emptySeenAt > RATES.regrow));
  if (thirsty && (agent.hydration <= agent.energy || !hungry)) return { goal: knownWater ? "drink" : "explore", by: "rules" };
  if (hungry && knownFood) return { goal: "eat", by: "rules" };
  if (isNight(t) && agent.hydration > 45 && agent.energy > 35) return { goal: "sleep", by: "rules" };
  return { goal: "explore", by: "rules" };
}

// Turn a chosen goal into a place to walk to. Unknown or impossible goals fall back to exploring.
export function applyDecision(world, mem, agent, t, dec) {
  agent.waiting = false;
  agent.decidedBy = dec.by;
  let goal = GOALS.includes(dec.goal) ? dec.goal : "explore";
  const thought = dec.thought;
  if (goal === "drink") {
    const kw = nearest(mem.water, agent.x, agent.z);
    if (kw) {
      agent.goal = "drink"; agent.target = { ...kw.item };
      say(agent, thought || `Thirsty (${Math.round(agent.hydration)}). I remember water ${Math.round(kw.d)} m away.`);
      return;
    }
    goal = "explore";
  }
  if (goal === "eat") {
    const kf = nearest(world.bushes, agent.x, agent.z,
      b => mem.bushes.has(b.id) && (b.berries || !b.emptySeenAt || t - b.emptySeenAt > RATES.regrow));
    if (kf) {
      agent.goal = "eat"; agent.target = { x: kf.item.x, z: kf.item.z };
      say(agent, thought || `Hungry (${Math.round(agent.energy)}). I remember a berry bush ${Math.round(kf.d)} m away.`);
      return;
    }
    goal = "explore";
  }
  if (goal === "sleep") {
    agent.goal = "sleep"; agent.target = null;
    say(agent, thought || "It is dark. I will rest until morning.");
    return;
  }
  if (goal === "avoid") {
    const f = nearest(world.fires, agent.x, agent.z), w = nearest(world.wells, agent.x, agent.z);
    const h = [f, w].filter(Boolean).sort((a, b) => a.d - b.d)[0];
    if (h) {
      agent.goal = "flee";
      agent.target = { x: agent.x + (agent.x - h.item.x) * 2 + 1, z: agent.z + (agent.z - h.item.z) * 2 + 1 };
      say(agent, thought || "I will keep away from that.");
      return;
    }
    goal = "explore";
  }
  // explore, optionally toward a compass direction the mind asked for
  const dirs = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
  const want = dirs[dec.direction];
  const rnd = world.rnd;
  let best = null;
  for (let i = 0; i < 14; i++) {
    let ang = rnd() * Math.PI * 2;
    if (want) ang = Math.atan2(want[1], want[0]) + (rnd() - 0.5) * 1.2;
    const d = 40 + rnd() * 80;
    const x = agent.x + Math.cos(ang) * d, z = agent.z + Math.sin(ang) * d;
    if (Math.max(Math.abs(x), Math.abs(z)) > WORLD.size * 0.4 || isWater(x, z)) continue;
    const novelty = mem.explored.has(`${Math.floor(x / 20)},${Math.floor(z / 20)}`) ? 0 : 1;
    const score = novelty + rnd() * 0.5 - slope(x, z) * 0.3;
    if (!best || score > best.score) best = { x, z, score };
  }
  if (!best) best = { x: world.spawn.x, z: world.spawn.z };
  const thirsty = agent.hydration < 55, hungry = agent.energy < 50;
  agent.goal = thirsty && !mem.water.length ? "water-search" : "explore";
  agent.target = { x: best.x, z: best.z };
  say(agent, thought || (thirsty && !mem.water.length ? "Thirsty, and I know no water yet. I will search." :
    hungry ? "Hungry, and I know no berries I can reach. I will search." : "I will see what lies over there."));
}

// a little summary for tests and the HUD
export function summary(mem) {
  return mem.lives.map(l => `${l.life}:${l.seconds}s/${l.cause}`).join(" ");
}
