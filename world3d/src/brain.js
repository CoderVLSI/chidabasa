// Jiva's language-model mind: LFM3-1.7B. It runs either on a llama-server on the same host
// (when there is one) or inside the visitor's own browser through wllama (llama.cpp compiled
// to WebAssembly, with WebGPU when the browser has it), after a one-time 1.1 GB download.
// It is asked for a goal (drink / eat / explore / sleep / avoid) and a one-line thought.
// The body (sim.js) walks there. If the model is slow, offline or answers badly, the
// hand-written rules decide instead, and the screen says so.

import { senses, isNight, timeOfDay, GOALS } from "./sim.js";

const ENDPOINT = "v1/chat/completions";
export const MODEL = { repo: "LiquidAI/LFM3-1.7B-GGUF", file: "LFM3-1.7B-Q4_K_M.gguf", sizeGB: 1.1, name: "LFM3-1.7B" };
// For testing on small devices only: ?model=OWNER/REPO/FILE.gguf loads another Liquid AI GGUF instead.
try {
  const m = new URLSearchParams(location.search).get("model");
  const parts = m && m.match(/^(LiquidAI\/[\w.\-]+)\/([\w.\-]+\.gguf)$/);
  if (parts) { MODEL.repo = parts[1]; MODEL.file = parts[2]; MODEL.name = parts[2].replace(/-Q\w+\.gguf$/, ""); }
} catch { /* not in a browser */ }
const WLLAMA = "https://cdn.jsdelivr.net/npm/@wllama/wllama@4.0.0/esm/index.js";
const WLLAMA_WASM = "https://cdn.jsdelivr.net/npm/@wllama/wllama@4.0.0/esm/wasm/wllama.wasm";
let wllama = null;

export const brainState = {
  kind: null,          // "server" | "browser" | null
  loading: false,
  online: null,        // null = not checked yet
  busy: false,
  lastMs: null,
  calls: 0,
  failures: 0,
  lastRaw: "",
};

export async function checkModel() {
  try {
    const r = await fetch("health", { cache: "no-store" });
    const j = r.ok ? await r.json().catch(() => null) : null;
    brainState.online = !!(j && j.status === "ok");
    if (brainState.online) {
      brainState.kind = "server";
      // The PC and phone apps may run a smaller Liquid model; name the one the server really has.
      try {
        const mj = await (await fetch("v1/models", { cache: "no-store" })).json();
        const id = String((mj.data && mj.data[0] && mj.data[0].id) || "").split(/[\\/]/).pop();
        if (/\.gguf$/i.test(id)) { MODEL.file = id; MODEL.name = id.replace(/-Q\w+\.gguf$/i, "").replace(/\.gguf$/i, ""); }
      } catch { /* keep the default name */ }
    }
  } catch {
    brainState.online = false;
  }
  return brainState.online;
}

function stripThinking(text) {
  if (!text) return "";
  if (text.includes("</think>")) return text.split("</think>").pop().trim();
  if (text.trimStart().startsWith("<think>")) return "";
  return text.trim();
}

// Download LFM3-1.7B into this browser (cached afterwards) and run it there.
export async function loadInBrowser(onProgress) {
  brainState.loading = true;
  try {
    const { Wllama } = await import(WLLAMA);
    let w = new Wllama({ default: WLLAMA_WASM });
    const opts = { n_ctx: 4096, progressCallback: ({ loaded, total }) => onProgress && onProgress(loaded, total) };
    try {
      await w.loadModelFromHF({ repo: MODEL.repo, file: MODEL.file }, opts);
    } catch (e) {
      // Not enough browser storage to cache the file: load it straight into memory instead.
      if (!/space|quota/i.test(String(e && e.message))) throw e;
      try { await w.exit(); } catch { /* nothing loaded */ }
      w = new Wllama({ default: WLLAMA_WASM });
      const url = `https://huggingface.co/${MODEL.repo}/resolve/main/${MODEL.file}`;
      const r = await fetch(url);
      if (!r.ok || !r.body) throw new Error("download failed: HTTP " + r.status);
      const total = +r.headers.get("content-length") || 0, reader = r.body.getReader(), parts = [];
      let loaded = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value); loaded += value.length;
        onProgress && onProgress(loaded, total);
      }
      await w.loadModel([new Blob(parts)], { n_ctx: 4096 });
    }
    wllama = w;
    brainState.kind = "browser";
    brainState.online = true;
  } finally {
    brainState.loading = false;
  }
}

async function chat(messages, { maxTokens = 140, temperature = 0.3, timeoutMs = 180000 } = {}) {
  if (brainState.kind === "browser" && wllama) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const t0 = performance.now();
    try {
      const j = await wllama.createChatCompletion({ messages, max_tokens: maxTokens, temperature, top_k: 50,
        penalty_repeat: 1.1, abortSignal: ctrl.signal, chat_template_kwargs: { enable_thinking: false } });
      brainState.calls++;
      brainState.lastMs = Math.round(performance.now() - t0);
      const raw = j.choices?.[0]?.message?.content || "";
      brainState.lastRaw = raw;
      return stripThinking(raw);
    } finally {
      clearTimeout(timer);
    }
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const t0 = performance.now();
  try {
    const r = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages, max_tokens: maxTokens, temperature, top_k: 50, repeat_penalty: 1.1,
        cache_prompt: true }),
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const j = await r.json();
    brainState.calls++;
    brainState.lastMs = Math.round(performance.now() - t0);
    const raw = j.choices?.[0]?.message?.content || "";
    brainState.lastRaw = raw;
    return stripThinking(raw);
  } finally {
    clearTimeout(timer);
  }
}

export function systemPrompt(mem) {
  const parts = [
    "You are Jiva, a human body living in a large valley of hills, forest, rivers and lakes. " +
    "You can do one thing at a time: drink (walk to water you remember and drink), eat (walk to a berry bush " +
    "you remember), explore (walk somewhere new, optionally toward north, south, east or west), sleep (rest " +
    "until morning, only at night), avoid (move away from a danger). Hydration falls fastest, then energy. " +
    "At 0 hydration or energy you lose health; at 0 health you die and begin a new life, keeping your memories. " +
    "Fire burns. Some rings of stones are deep wells you can fall into.",
  ];
  if (mem.selfModel) parts.push("Who you are (your own words): " + (mem.modelSelf || mem.selfModel));
  const lessons = [...(mem.modelLessons || []), ...mem.lessons].slice(-8);
  if (lessons.length) parts.push("Lessons from earlier lives:\n" + lessons.map(l => "- " + l).join("\n"));
  if (mem.lives.length) parts.push("Earlier lives: " + mem.lives.map(l => `life ${l.life}: ${l.seconds} s, died of ${l.cause}`).join("; ") + ".");
  if (mem.planted) parts.push("Memory: " + mem.planted);
  return parts.join("\n\n");
}

export async function decide(world, mem, agent, t) {
  const s = senses(world, mem, agent, t);
  const hour = Math.floor(timeOfDay(t) * 24);
  const recent = agent.log.slice(-3).map(l => l.text).join(" ");
  const user =
    `It is ${hour}:00, ${isNight(t) ? "night" : "day"}. Your body: hydration ${s.body.hydration}/100, ` +
    `energy ${s.body.energy}/100, health ${s.body.health}/100.\n` +
    `You see: ${s.see.length ? s.see.join("; ") : "grass and trees"}.\n` +
    `You remember: ${s.remember.join("; ")}.\n` +
    (recent ? `Just now: ${recent}\n` : "") +
    'What do you do next? Reply with JSON only: {"thought": "<one short sentence, as I>", ' +
    '"goal": "drink|eat|explore|sleep|avoid", "direction": "north|south|east|west|none"}';
  brainState.busy = true;
  try {
    const text = await chat([{ role: "system", content: systemPrompt(mem) }, { role: "user", content: user }]);
    const m = text.match(/\{[\s\S]*\}/);
    if (m) {
      const d = JSON.parse(m[0]);
      const goal = String(d.goal || "").toLowerCase().trim();
      if (GOALS.includes(goal)) {
        brainState.failures = 0;
        return { goal, direction: String(d.direction || "").toLowerCase(), thought: String(d.thought || "").slice(0, 160),
          by: "LFM3", prompt: user };
      }
    }
    throw new Error("no valid goal in: " + text.slice(0, 120));
  } catch (e) {
    brainState.failures++;
    return { error: String(e.message || e) };
  } finally {
    brainState.busy = false;
  }
}

export async function reflect(mem, life) {
  const user =
    `Your life number ${life.life} just ended after ${life.seconds} seconds. You died of ${life.cause}. ` +
    `You drank ${life.drank} times, ate ${life.ate} times, were burned ${life.burns} times and fell into ${life.wells} wells.\n` +
    "Write two short lessons for your next life, one per line, then a line that starts with 'I am' describing " +
    "yourself in under 50 words.";
  const text = await chat([{ role: "system", content: systemPrompt(mem) }, { role: "user", content: user }],
    { maxTokens: 200, temperature: 0.2 });
  const lines = text.split("\n").map(l => l.replace(/^[\s\-*\d.)]+/, "").trim()).filter(l => l.length > 4);
  const self = lines.find(l => /^i am\b/i.test(l));
  const lessons = lines.filter(l => l !== self).slice(0, 2);
  mem.modelLessons = [...(mem.modelLessons || []), ...lessons].slice(-6);
  if (self) mem.modelSelf = self.slice(0, 400);
  return { lessons, self };
}

export async function ask(world, mem, agent, t, question) {
  const s = senses(world, mem, agent, t);
  const sys = systemPrompt(mem) +
    `\n\nRight now: hydration ${s.body.hydration}, energy ${s.body.energy}, health ${s.body.health}. ` +
    "A person outside the valley is talking to you. Answer in a few sentences, as yourself.";
  return chat([{ role: "system", content: sys }, { role: "user", content: question }], { maxTokens: 220, temperature: 0.4 });
}
