// node world3d/test/sim.test.mjs  -> runs the rule brain for several lives and checks the basics
import * as S from "../src/sim.js";

const world = S.makeWorld();
console.log("bushes", world.bushes.length, "fires", world.fires.length, "wells", world.wells.length,
  "trees", world.trees.length, "rocks", world.rocks.length, "spawn", world.spawn);
const mem = S.makeMemory();
let t = 0;
const dt = 0.1;
for (let life = 1; life <= 8; life++) {
  const a = S.makeAgent(world, mem);
  let guard = 0;
  while (a.alive && guard++ < 20000) { S.step(world, mem, a, t, dt); t += dt; }
  if (a.alive) { a.cause = "old age (test cut-off)"; S.endLife(mem, a); }
}
console.log(S.summary(mem));
console.log("lessons", mem.lessons);
console.log("self", mem.selfModel);
console.log("senses", JSON.stringify(S.senses(world, mem, S.makeAgent(world, mem), t)));
// external mode: agent waits for a decision
const a = S.makeAgent(world, mem);
S.step(world, mem, a, t, dt, { external: true });
if (!a.waiting) throw new Error("expected waiting");
S.applyDecision(world, mem, a, t, { goal: "drink", thought: "test", by: "LFM3" });
if (a.waiting || !a.goal) throw new Error("decision not applied");
const lives = mem.lives.map(l => l.seconds);
console.log("first 2 avg", (lives[0] + lives[1]) / 2, "last 3 avg", (lives[5] + lives[6] + lives[7]) / 3);
console.log("ok");
