// How the Chidabasa world looks: sky, light, terrain, water, plants, rocks, fire, wells and the
// human bodies. Nothing here changes what Jiva can do; the body and its needs live in sim.js.
// Quality: "high" (PC: grass, bloom, sky reflections) or "low" (phones, or ?q=low).

import * as THREE from "three";
import { Sky } from "three/addons/objects/Sky.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import * as S from "./sim.js";

export const QUALITY = (() => {
  try {
    const q = new URLSearchParams(location.search).get("q");
    if (q === "low" || q === "high") return q;
    const phone = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent || "");
    return phone ? "low" : "high";
  } catch { return "high"; }
})();
const HI = QUALITY === "high";

// One clock for every shader that sways in the wind or flickers.
export const shared = { time: { value: 0 }, wind: { value: 1 } };

// ------------------------------------------------------------------ small helpers
function hash2(x, z) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const a = hash2(xi, zi), b = hash2(xi + 1, zi), c = hash2(xi, zi + 1), d = hash2(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm2(x, z) { return vnoise(x, z) * 0.55 + vnoise(x * 2.1, z * 2.1) * 0.3 + vnoise(x * 4.3, z * 4.3) * 0.15; }
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const rand = S.mulberry32(2025);

// Give a geometry one flat vertex colour, so pieces with different colours can be merged
// into one mesh (one draw call per kind of tree instead of three).
function tint(geo, color) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute("color", new THREE.BufferAttribute(a, 3));
  if (g.attributes.uv) g.deleteAttribute("uv");
  return g;
}
// Shade a geometry's vertex colours darker at the bottom and lighter at the top.
function gradeY(geo, lo, hi, dark = 0.7) {
  const p = geo.attributes.position, c = geo.attributes.color;
  for (let i = 0; i < p.count; i++) {
    const k = dark + (1 - dark) * smooth(lo, hi, p.getY(i));
    c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k);
  }
  return geo;
}
// Push vertices in and out with noise so spheres look like leaf clumps or rocks.
function lumpy(geo, amount, freq, seed = 0) {
  const p = geo.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = vnoise(v.x * freq + seed, v.z * freq + v.y * freq * 0.7 + seed * 3) - 0.5;
    v.multiplyScalar(1 + n * amount);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

// Wind: bend a mesh's vertices sideways, more the higher they are above `from`.
function addWind(mat, from, strength, instanced = true) {
  mat.onBeforeCompile = sh => {
    sh.uniforms.uTime = shared.time;
    sh.uniforms.uWind = shared.wind;
    sh.vertexShader = "uniform float uTime;\nuniform float uWind;\n" + sh.vertexShader.replace("#include <begin_vertex>", `
      #include <begin_vertex>
      {
        vec3 wp = ${instanced ? "(instanceMatrix * vec4(0.0,0.0,0.0,1.0)).xyz" : "(modelMatrix * vec4(0.0,0.0,0.0,1.0)).xyz"};
        float h = max(0.0, position.y - ${from.toFixed(2)});
        float ph = uTime * 1.6 + wp.x * 0.13 + wp.z * 0.11;
        float sway = (sin(ph) * 0.7 + sin(ph * 2.3 + 1.7) * 0.3) * ${strength.toFixed(3)} * uWind;
        transformed.x += sway * h;
        transformed.z += sway * 0.6 * h * cos(ph * 0.7);
      }`);
  };
  return mat;
}

// ------------------------------------------------------------------ renderer + post effects
export async function setupRenderer(renderer, scene, camera, no3d) {
  const out = { composer: null, bloom: null, resize() {} };
  if (no3d) return out;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;  // soft edges come from shadow.radius
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.9;
  if (!HI) return out;
  try {
    const { EffectComposer } = await import("three/addons/postprocessing/EffectComposer.js");
    const { RenderPass } = await import("three/addons/postprocessing/RenderPass.js");
    const { UnrealBloomPass } = await import("three/addons/postprocessing/UnrealBloomPass.js");
    const { OutputPass } = await import("three/addons/postprocessing/OutputPass.js");
    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.32, 0.55, 0.92);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
    out.composer = composer; out.bloom = bloom;
    out.resize = (w, h) => composer.setSize(w, h);
  } catch (e) {
    console.warn("No post effects:", e);
  }
  return out;
}

// ------------------------------------------------------------------ sky, sun, moon, stars, light
export function makeSky(scene, renderer, no3d) {
  const hemi = new THREE.HemisphereLight(0xcfe3ff, 0x4d5b38, 0.6);
  const sun = new THREE.DirectionalLight(0xfff0d6, 2.4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(HI ? 2048 : 1024, HI ? 2048 : 1024);
  const sc = sun.shadow.camera;
  sc.left = -60; sc.right = 60; sc.top = 60; sc.bottom = -60; sc.near = 1; sc.far = 500;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  sun.shadow.radius = HI ? 3 : 1.5;
  const moon = new THREE.DirectionalLight(0x9fb4ff, 0);
  scene.add(hemi, sun, sun.target, moon, moon.target);

  const sky = new Sky();
  sky.scale.setScalar(10000);
  const u = sky.material.uniforms;
  u.turbidity.value = 4.5; u.rayleigh.value = 1.6; u.mieCoefficient.value = 0.004; u.mieDirectionalG.value = 0.82;
  if (u.cloudCoverage) { u.cloudCoverage.value = 0.38; u.cloudDensity.value = 0.45; u.cloudScale.value = 0.00018; }
  scene.add(sky);

  // A second sky only for the reflections and soft sky light on every surface.
  let pmrem = null, envSky = null, envScene = null, envRT = null, lastEnvSun = -9;
  if (!no3d && HI) {
    try {
      pmrem = new THREE.PMREMGenerator(renderer);
      envScene = new THREE.Scene();
      envSky = new Sky(); envSky.scale.setScalar(1000);
      Object.assign(envSky.material.uniforms.turbidity, { value: u.turbidity.value });
      envSky.material.uniforms.rayleigh.value = u.rayleigh.value;
      if (envSky.material.uniforms.showSunDisc) envSky.material.uniforms.showSunDisc.value = 0;
      if (envSky.material.uniforms.cloudCoverage) envSky.material.uniforms.cloudCoverage.value = 0;
      envScene.add(envSky);
    } catch { pmrem = null; }
  }

  const moonDisk = new THREE.Mesh(new THREE.SphereGeometry(16, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0xe8eeff, fog: false }));
  scene.add(moonDisk);

  const stars = (() => {
    const n = HI ? 2600 : 1200, pos = new Float32Array(n * 3), size = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const th = rand() * Math.PI * 2, ph = Math.acos(1 - (rand() * 0.55 + 0.02));
      pos.set([1500 * Math.sin(ph) * Math.cos(th), 1500 * Math.cos(ph), 1500 * Math.sin(ph) * Math.sin(th)], i * 3);
      size[i] = 1 + rand() * rand() * 3;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("size", new THREE.BufferAttribute(size, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: { uOpacity: { value: 0 }, uTime: shared.time },
      vertexShader: `attribute float size; uniform float uTime; varying float vTw;
        void main(){ vTw = 0.7 + 0.3 * sin(uTime * 2.0 + position.x * 0.37 + position.z * 0.11);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = size; }`,
      fragmentShader: `uniform float uOpacity; varying float vTw;
        void main(){ float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard;
          gl_FragColor = vec4(vec3(1.0), uOpacity * vTw * smoothstep(0.5, 0.0, d)); }`,
      transparent: true, depthWrite: false, fog: false,
    });
    const p = new THREE.Points(g, m);
    p.frustumCulled = false;
    scene.add(p);
    return p;
  })();

  const NIGHT = new THREE.Color(0x070c1a), DAY_FOG = new THREE.Color(0xbcd4e6), DUSK_FOG = new THREE.Color(0xe0a27a);
  const sunDir = new THREE.Vector3(), fogC = new THREE.Color();

  function update(t, focus) {
    const d = S.timeOfDay(t);                  // 0 midnight, 0.5 noon
    const ang = (d - 0.25) * Math.PI * 2;      // sunrise at 0.25
    const sx = Math.cos(ang), sy = Math.sin(ang);
    sunDir.set(sx, sy, 0.32).normalize();
    u.sunPosition.value.copy(sunDir);
    if (u.time) u.time.value = shared.time.value;
    sun.position.set(focus.x + sunDir.x * 300, Math.max(15, sunDir.y * 300), focus.z + sunDir.z * 300);
    sun.target.position.copy(focus);
    moon.position.set(focus.x - sunDir.x * 300, Math.max(15, -sunDir.y * 300), focus.z - sunDir.z * 300);
    moon.target.position.copy(focus);
    moonDisk.position.set(focus.x - sunDir.x * 1300, -sunDir.y * 1300, focus.z - sunDir.z * 1300);
    moonDisk.visible = sy < 0.12;
    stars.position.set(focus.x, 0, focus.z);

    const day = THREE.MathUtils.clamp(sy * 3.2 + 0.18, 0, 1);
    const dusk = Math.max(0, 1 - Math.abs(sy) * 4.5) * (sy > -0.25 ? 1 : 0);
    sun.intensity = 2.6 * day;
    sun.color.setHSL(0.1, 0.55 * dusk + 0.2, 0.75 + 0.15 * day);
    moon.intensity = 0.45 * (1 - day);
    hemi.intensity = 0.12 + 0.55 * day;
    stars.material.uniforms.uOpacity.value = Math.max(0, 1 - day * 1.6);
    // Under the horizon the sky shader goes black; keep a deep blue night instead.
    sky.visible = sy > -0.32;
    scene.background = NIGHT;
    fogC.copy(NIGHT).lerp(DAY_FOG, day).lerp(DUSK_FOG, dusk * 0.5);
    scene.fog.color.copy(fogC);
    renderer.toneMappingExposure = 0.42 + 0.33 * day;
    scene.environmentIntensity = 0.15 + 0.7 * day;

    // Re-render the sky reflections when the sun has moved enough to notice.
    if (pmrem && Math.abs(d - lastEnvSun) > 0.006) {
      lastEnvSun = d;
      envSky.material.uniforms.sunPosition.value.copy(sunDir);
      const rt = pmrem.fromScene(envScene, 0, 0.1, 2000);
      if (envRT) envRT.dispose();
      envRT = rt;
      scene.environment = rt.texture;
    }
    return { day, dusk, sunDir };
  }
  return { update, sun, moon, hemi };
}

// ------------------------------------------------------------------ terrain
export function makeTerrain(scene) {
  const SIZE = S.WORLD.size, SEG = HI ? 300 : 180;
  const g = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position, col = new Float32Array(pos.count * 3);
  const C = hex => new THREE.Color(hex);
  const lush = C(0x4b8a2c), meadow = C(0x6fa23a), dry = C(0xa3a052), forest = C(0x33612a),
    sand = C(0xd9c58e), wetSand = C(0x9c8a5e), mud = C(0x5a4a33), rock = C(0x7d766c), rockDark = C(0x5b554e),
    snow = C(0xf3f6fa), c = new THREE.Color(), t = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), h = S.height(x, z), sl = S.slope(x, z);
    pos.setY(i, h);
    const n1 = fbm2(x * 0.012, z * 0.012), n2 = vnoise(x * 0.06, z * 0.06), n3 = vnoise(x * 0.25, z * 0.25);
    // grass: lush in hollows, meadow on open ground, dry patches, darker under forest heights
    c.copy(lush).lerp(meadow, smooth(0.35, 0.65, n1)).lerp(dry, smooth(0.62, 0.8, n1 * 0.7 + n2 * 0.3) * 0.7);
    c.lerp(forest, smooth(10, 22, h) * 0.6);
    // shore: wet sand at the waterline, sand above, mud below
    t.copy(sand).lerp(wetSand, smooth(1.2, 0.1, h));
    c.lerp(t, smooth(2.2, 0.9, h + (n3 - 0.5) * 0.8));
    if (h < -0.2) c.copy(mud).lerp(wetSand, smooth(-2, -0.2, h));
    // rock on steep slopes and high ground, snow on the peaks
    t.copy(rock).lerp(rockDark, n2);
    c.lerp(t, Math.max(smooth(0.65, 1.05, sl + (n3 - 0.5) * 0.25), smooth(22, 28, h + n2 * 4)));
    c.lerp(snow, smooth(31, 36, h + n2 * 3) * (1 - smooth(1.1, 1.6, sl)));
    c.multiplyScalar(0.92 + n3 * 0.16);
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0 });
  // Fine detail in the fragment shader, so the ground doesn't look like smooth plastic up close.
  mat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWPos;")
      .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>
        varying vec3 vWPos;
        float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
          return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        {
          float d1 = vn(vWPos.xz * 0.9), d2 = vn(vWPos.xz * 3.7), d3 = vn(vWPos.xz * 0.18);
          diffuseColor.rgb *= 0.82 + 0.16 * d1 + 0.1 * d2 + 0.06 * d3;
        }`);
  };
  const m = new THREE.Mesh(g, mat);
  m.receiveShadow = true;
  scene.add(m);
  return m;
}

// ------------------------------------------------------------------ water
function waterNormals(size = 256) {
  // Tiling bumpy normals built from a few sine waves, so the water ripples and catches the sky.
  const d = new Uint8Array(size * size * 4), hgt = (x, y) => {
    let s = 0;
    for (let k = 0; k < 6; k++) {
      const a = k * 1.7 + 0.3, fx = Math.round(Math.cos(a) * (3 + k * 2)), fy = Math.round(Math.sin(a) * (3 + k * 2));
      s += Math.sin(2 * Math.PI * (fx * x + fy * y) / size + k * 1.3) / (1 + k * 0.6);
    }
    return s;
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = hgt(x + 1, y) - hgt(x - 1, y), dy = hgt(x, y + 1) - hgt(x, y - 1);
    const n = new THREE.Vector3(-dx * 0.9, -dy * 0.9, 1).normalize();
    d.set([(n.x * 0.5 + 0.5) * 255, (n.y * 0.5 + 0.5) * 255, (n.z * 0.5 + 0.5) * 255, 255], (y * size + x) * 4);
  }
  const tex = new THREE.DataTexture(d, size, size);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}
export function makeWater(scene) {
  const SIZE = S.WORLD.size;
  const nrm = waterNormals();
  nrm.repeat.set(SIZE / 18, SIZE / 18);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x1f5d73, roughness: 0.06, metalness: 0.15, transparent: true, opacity: 0.86,
    normalMap: nrm, normalScale: new THREE.Vector2(0.35, 0.35),
  });
  // A second, slower ripple layer and a lighter colour where the water is shallow and far.
  mat.onBeforeCompile = sh => {
    sh.uniforms.uTime = shared.time;
    sh.fragmentShader = "uniform float uTime;\n" + sh.fragmentShader.replace("#include <normal_fragment_maps>", `
      #ifdef USE_NORMALMAP_TANGENTSPACE
        vec3 n1 = texture2D(normalMap, vNormalMapUv + vec2(uTime * 0.006, uTime * 0.004)).xyz * 2.0 - 1.0;
        vec3 n2 = texture2D(normalMap, vNormalMapUv * 0.37 - vec2(uTime * 0.003, -uTime * 0.005)).xyz * 2.0 - 1.0;
        vec3 mapN = normalize(vec3((n1.xy + n2.xy) * normalScale, n1.z * n2.z));
        normal = normalize(tbn * mapN);
      #else
        #include <normal_fragment_maps>
      #endif`);
  };
  const water = new THREE.Mesh(new THREE.PlaneGeometry(SIZE * 1.6, SIZE * 1.6, 1, 1).rotateX(-Math.PI / 2), mat);
  water.position.y = S.WORLD.water + 0.05;
  water.receiveShadow = true;
  scene.add(water);
  return water;
}

// ------------------------------------------------------------------ plants and rocks
const dummy = new THREE.Object3D();
function instanced(scene, geo, mat, items, place, { shadow = true, colors = null } = {}) {
  const m = new THREE.InstancedMesh(geo, mat, items.length);
  const c = new THREE.Color();
  items.forEach((it, i) => {
    place(it, dummy, i); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix);
    if (colors) { colors(it, c, i); m.setColorAt(i, c); }
  });
  m.castShadow = shadow; m.receiveShadow = true;
  m.computeBoundingSphere();
  scene.add(m);
  return m;
}

function pineGeometry() {
  const parts = [gradeY(tint(new THREE.CylinderGeometry(0.14, 0.26, 2.2, 7).translate(0, 1.1, 0), 0x5a3d26), 0, 2.2, 0.75)];
  const layers = [[1.9, 2.6, 2.2], [1.55, 2.3, 3.6], [1.15, 2.0, 4.9], [0.7, 1.6, 6.0]];
  layers.forEach(([r, h, y], k) => {
    const cone = lumpy(new THREE.ConeGeometry(r, h, 9, 2).translate(0, y, 0), 0.12, 1.4, k * 7);
    parts.push(gradeY(tint(cone, 0x2c5f34), y - h / 2, y + h / 2, 0.62));
  });
  return mergeGeometries(parts);
}
function broadleafGeometry() {
  const parts = [gradeY(tint(new THREE.CylinderGeometry(0.17, 0.3, 3.0, 7).translate(0, 1.5, 0), 0x6a4a32), 0, 3, 0.75)];
  const b1 = new THREE.CylinderGeometry(0.06, 0.11, 1.5, 5).rotateZ(0.8).translate(0.5, 2.9, 0);
  const b2 = new THREE.CylinderGeometry(0.06, 0.11, 1.4, 5).rotateZ(-0.7).rotateY(2.1).translate(-0.3, 2.8, 0.35);
  parts.push(tint(b1, 0x6a4a32), tint(b2, 0x6a4a32));
  const blobs = [[0, 4.4, 0, 1.75], [1.15, 3.8, 0.3, 1.25], [-0.95, 3.9, 0.5, 1.3], [0.2, 3.7, -1.0, 1.2], [-0.2, 5.3, -0.2, 1.15]];
  blobs.forEach(([x, y, z, r], k) => {
    const s = lumpy(new THREE.IcosahedronGeometry(r, 2), 0.28, 1.3, k * 5).translate(x, y, z);
    parts.push(gradeY(tint(s, 0x4c8a35), 2.8, 6.2, 0.6));
  });
  return mergeGeometries(parts);
}
function bushGeometry() {
  const parts = [];
  [[0, 0.55, 0, 0.8], [0.55, 0.45, 0.2, 0.6], [-0.5, 0.45, -0.1, 0.62], [0.1, 0.5, -0.55, 0.55]].forEach(([x, y, z, r], k) => {
    const s = lumpy(new THREE.IcosahedronGeometry(r, 2), 0.25, 2.2, k * 3).translate(x, y, z);
    parts.push(gradeY(tint(s, 0x2f6f2c), 0, 1.3, 0.55));
  });
  return mergeGeometries(parts);
}
function rockGeometry(seed) {
  const g = lumpy(new THREE.IcosahedronGeometry(1, 2), 0.55, 1.1, seed);
  const flat = tint(g, 0x8c867d), p = flat.attributes.position, c = flat.attributes.color;
  flat.computeVertexNormals();
  const nrm = flat.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    // moss on the tops, darker underneath
    const up = nrm.getY(i), k = 0.75 + 0.25 * up;
    const moss = Math.max(0, up - 0.55) * 0.9;
    c.setXYZ(i, (c.getX(i) * (1 - moss) + 0.32 * moss) * k, (c.getY(i) * (1 - moss) + 0.45 * moss) * k, (c.getZ(i) * (1 - moss) + 0.22 * moss) * k);
  }
  return flat;
}
function tuftGeometry() {
  // three crossed blades of grass, dark at the root and light at the tip
  const blades = [];
  for (let k = 0; k < 3; k++) {
    const b = new THREE.BufferGeometry();
    const w = 0.07, h = 0.55 + k * 0.12;
    b.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-w, 0, 0, w, 0, 0, w * 0.4, h * 0.55, 0.04, -w * 0.4, h * 0.55, 0.04, 0, h, 0.12]), 3));
    b.setIndex([0, 1, 2, 0, 2, 3, 3, 2, 4]);
    b.rotateY(k * Math.PI / 3 + 0.3).translate((k - 1) * 0.06, 0, (k % 2) * 0.05);
    const nb = b.toNonIndexed();
    const col = new Float32Array(nb.attributes.position.count * 3);
    for (let i = 0; i < nb.attributes.position.count; i++) {
      const y = nb.attributes.position.getY(i) / h, kk = 0.45 + 0.55 * y;
      col.set([0.36 * kk, 0.62 * kk, 0.22 * kk], i * 3);
    }
    nb.setAttribute("color", new THREE.BufferAttribute(col, 3));
    blades.push(nb);
  }
  const g = mergeGeometries(blades);
  // normals pointing up make grass lit like the ground under it, which looks softer
  const n = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < n.length; i += 3) n[i + 1] = 1;
  g.setAttribute("normal", new THREE.BufferAttribute(n, 3));
  return g;
}

export function makeNature(scene, world) {
  const pines = world.trees.filter(t => t.kind === 0), broad = world.trees.filter(t => t.kind === 1);
  const placeTree = (t, o) => { o.position.set(t.x, S.height(t.x, t.z) - 0.15, t.z); o.scale.setScalar(t.s); o.rotation.set(0, t.x * 3.1, 0); };
  const treeTint = (t, c) => { const a = hash2(t.x, t.z), b = hash2(t.z, t.x); c.setRGB(0.8 + 0.3 * a, 0.85 + 0.2 * b, 0.75 + 0.25 * a * b); };
  const leafMat = () => addWind(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), 2.0, 0.025);
  instanced(scene, pineGeometry(), leafMat(), pines, placeTree, { colors: treeTint });
  instanced(scene, broadleafGeometry(), leafMat(), broad, placeTree, { colors: treeTint });

  const rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true });
  [0, 1, 2].forEach(v => {
    const mine = world.rocks.filter((_, i) => i % 3 === v);
    instanced(scene, rockGeometry(v * 11 + 3), rockMat, mine, (r, o) => {
      o.position.set(r.x, S.height(r.x, r.z) + r.s * 0.12, r.z); o.scale.set(r.s, r.s * 0.65, r.s * 1.15); o.rotation.set(r.r * 0.3, r.r * 2, 0);
    }, { colors: (r, c) => { const v = 0.75 + hash2(r.x, r.z) * 0.4; c.setRGB(v, v * 0.98, v * 0.95); } });
  });

  // grass tufts and wild flowers on the open, gentle ground
  {
    const N = HI ? 90000 : 14000, F = HI ? 5000 : 1200, half = S.WORLD.size * 0.42;
    const spots = [], flowers = [];
    for (let tries = 0; spots.length < N && tries < N * 6; tries++) {
      const x = (rand() * 2 - 1) * half, z = (rand() * 2 - 1) * half, h = S.height(x, z);
      if (h < 1.3 || h > 21 || S.slope(x, z) > 0.55) continue;
      // grass grows in patches
      if (fbm2(x * 0.03, z * 0.03) < 0.32 + rand() * 0.15) continue;
      spots.push({ x, z, h, s: 0.7 + rand() * 0.8, r: rand() * 6.3 });
      if (flowers.length < F && rand() < 0.06) flowers.push({ x: x + 0.3, z: z - 0.2, h, c: Math.floor(rand() * 4) });
    }
    const grassMat = addWind(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide }), 0.05, 0.12);
    instanced(scene, tuftGeometry(), grassMat, spots, (p, o) => { o.position.set(p.x, p.h - 0.03, p.z); o.scale.set(p.s, p.s * (0.8 + hash2(p.x, p.z) * 0.6), p.s); o.rotation.set(0, p.r, 0); },
      { shadow: false, colors: (p, c) => { const a = fbm2(p.x * 0.02, p.z * 0.02), b = hash2(p.x, p.z); c.setRGB(0.75 + 0.45 * a, 0.8 + 0.3 * b, 0.7 + 0.2 * a); } });
    const petal = mergeGeometries([
      tint(new THREE.CylinderGeometry(0.012, 0.012, 0.35, 3).translate(0, 0.175, 0), 0x3e7a2a),
      tint(new THREE.IcosahedronGeometry(0.07, 0).scale(1, 0.45, 1).translate(0, 0.37, 0), 0xffffff),
    ]);
    const FLOWER = [0xffd23f, 0xf4f1ea, 0xb67ad8, 0xe8505b];
    instanced(scene, petal, addWind(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }), 0.05, 0.12), flowers,
      (p, o) => { o.position.set(p.x, p.h - 0.02, p.z); o.scale.setScalar(0.9 + hash2(p.x, p.z) * 0.6); },
      { shadow: false, colors: (p, c) => c.set(FLOWER[p.c]) });
  }
}

// berry bushes: a leafy mound plus red berries that disappear when eaten
export function makeBushes(scene, world) {
  instanced(scene, bushGeometry(), addWind(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), 0.3, 0.02),
    world.bushes, (b, o) => { o.position.set(b.x, S.height(b.x, b.z) - 0.05, b.z); o.scale.set(1.15, 0.95, 1.15); o.rotation.y = b.x; });
  const berryGeo = new THREE.SphereGeometry(0.11, 8, 6);
  const berryMat = new THREE.MeshStandardMaterial({ color: 0xc2185b, emissive: 0x3a0012, roughness: 0.25, metalness: 0.05 });
  const berries = world.bushes.map((b, bi) => {
    const g = new THREE.Group();
    for (let k = 0; k < 14; k++) {
      const a = k * 2.4 + bi, r = 0.72 + 0.25 * hash2(k, bi), y = 0.35 + hash2(bi, k) * 0.75;
      const s = new THREE.Mesh(berryGeo, berryMat);
      s.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
      g.add(s);
    }
    g.position.set(b.x, S.height(b.x, b.z), b.z);
    scene.add(g);
    return g;
  });
  return { berries, berryMat };
}

// ------------------------------------------------------------------ fire
export function makeFires(scene, world) {
  const groups = [];
  const logMat = new THREE.MeshStandardMaterial({ color: 0x3a2618, roughness: 1 });
  const charMat = new THREE.MeshStandardMaterial({ color: 0x1a1210, emissive: 0xff3d00, emissiveIntensity: 0.9, roughness: 1 });
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x77726b, roughness: 1, flatShading: true });
  const stoneGeo = rockGeometry(41);
  const PER = HI ? 70 : 34;
  const pos = [], seed = [], base = [];
  world.fires.forEach((f, fi) => {
    const g = new THREE.Group();
    const y = S.height(f.x, f.z);
    for (let k = 0; k < 6; k++) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, f.r * 1.3, 6), k % 2 ? logMat : charMat);
      log.rotation.set(Math.PI / 2 - 0.35, k * Math.PI / 3, 0);
      log.position.set(Math.cos(k * Math.PI / 3) * 0.3, 0.3, Math.sin(k * Math.PI / 3) * 0.3);
      log.castShadow = true;
      g.add(log);
    }
    const n = Math.max(8, Math.round(f.r * 6));
    for (let k = 0; k < n; k++) {
      const a = k / n * Math.PI * 2, st = new THREE.Mesh(stoneGeo, stoneMat);
      st.position.set(Math.cos(a) * (f.r * 0.9 + 0.5), 0.12, Math.sin(a) * (f.r * 0.9 + 0.5));
      st.scale.setScalar(0.32 + hash2(k, fi) * 0.15); st.rotation.y = k;
      st.castShadow = true;
      g.add(st);
    }
    g.position.set(f.x, y, f.z);
    scene.add(g);
    groups.push(g);
    for (let k = 0; k < PER; k++) {
      pos.push(f.x, y + 0.2, f.z);
      seed.push(rand(), rand(), rand());
      base.push(f.r);
    }
  });
  // Flames and sparks as glowing points: each one rises, drifts and fades on its own loop,
  // computed on the GPU from its seed, so fire costs nothing on the CPU.
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("seed", new THREE.Float32BufferAttribute(seed, 3));
  g.setAttribute("radius", new THREE.Float32BufferAttribute(base, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: shared.time, uScale: { value: innerHeight * 0.5 } },
    vertexShader: `
      attribute vec3 seed; attribute float radius; uniform float uTime; uniform float uScale;
      varying float vLife; varying float vSpark;
      void main(){
        float spark = step(0.86, seed.z);
        float rate = mix(0.9, 0.45, spark);
        float life = fract(uTime * rate + seed.x * 7.0);
        float ang = seed.y * 6.2832;
        float r = radius * 0.55 * (1.0 - life * 0.85) * sqrt(seed.z);
        vec3 p = position + vec3(cos(ang) * r, life * mix(2.6, 6.5, spark) * (0.6 + radius * 0.25), sin(ang) * r);
        p.x += sin(uTime * 3.0 + seed.y * 20.0) * 0.25 * life;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float size = mix(mix(1.6, 0.4, life), 0.12, spark) * (0.7 + radius * 0.2);
        gl_PointSize = size * uScale / -mv.z;
        vLife = life; vSpark = spark;
      }`,
    fragmentShader: `
      varying float vLife; varying float vSpark;
      void main(){
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        vec3 hot = vec3(1.0, 0.93, 0.6), mid = vec3(1.0, 0.45, 0.08), cool = vec3(0.55, 0.08, 0.02);
        vec3 c = vLife < 0.35 ? mix(hot, mid, vLife / 0.35) : mix(mid, cool, (vLife - 0.35) / 0.65);
        float a = smoothstep(0.5, 0.0, d) * (1.0 - vLife) * mix(0.55, 1.0, vSpark);
        gl_FragColor = vec4(c * (1.6 + vSpark), a);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  });
  const points = new THREE.Points(g, mat);
  points.frustumCulled = false;
  scene.add(points);
  const light = new THREE.PointLight(0xff8a3d, 0, 45, 1.6);
  light.castShadow = false;
  scene.add(light);
  return { groups, points, light, resize: () => (mat.uniforms.uScale.value = innerHeight * 0.5) };
}

// wells: a stone ring, a wooden frame with a little roof, a rope and a bucket over a dark shaft
export function makeWells(scene, world) {
  const brick = new THREE.MeshStandardMaterial({ color: 0xa39a8c, roughness: 1, flatShading: true });
  const wood = new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 0.9 });
  const roof = new THREE.MeshStandardMaterial({ color: 0x8a3b26, roughness: 0.8, flatShading: true });
  world.wells.forEach((w, wi) => {
    const g = new THREE.Group();
    const R = w.r + 0.35, n = 16;
    for (let row = 0; row < 3; row++) for (let k = 0; k < n; k++) {
      const a = (k + row * 0.5) / n * Math.PI * 2;
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.3, 0.32), brick);
      b.position.set(Math.cos(a) * R, 0.15 + row * 0.31, Math.sin(a) * R);
      b.rotation.y = -a; b.scale.x = 0.9 + hash2(k, row + wi) * 0.2;
      b.castShadow = true; b.receiveShadow = true;
      g.add(b);
    }
    const hole = new THREE.Mesh(new THREE.CircleGeometry(w.r, 20).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x030303 }));
    hole.position.y = 0.06; g.add(hole);
    const postGeo = new THREE.BoxGeometry(0.16, 2.6, 0.16);
    [-1, 1].forEach(s => { const p = new THREE.Mesh(postGeo, wood); p.position.set(s * R, 1.3, 0); p.castShadow = true; g.add(p); });
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, R * 2 + 0.3, 8).rotateZ(Math.PI / 2), wood);
    bar.position.y = 2.2; g.add(bar);
    const rf = new THREE.Mesh(new THREE.ConeGeometry(R * 1.45, 0.9, 4, 1).rotateY(Math.PI / 4), roof);
    rf.position.y = 3.0; rf.scale.z = 0.7; rf.castShadow = true; g.add(rf);
    const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.0, 4), new THREE.MeshStandardMaterial({ color: 0xc8b27a }));
    rope.position.y = 1.7; g.add(rope);
    const bucket = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.15, 0.3, 10), wood);
    bucket.position.y = 1.1; bucket.castShadow = true; g.add(bucket);
    g.position.set(w.x, S.height(w.x, w.z), w.z);
    g.rotation.y = wi;
    scene.add(g);
  });
}

// fireflies near the focus at night
export function makeFireflies(scene) {
  const n = HI ? 160 : 60, pos = new Float32Array(n * 3), sd = new Float32Array(n);
  for (let i = 0; i < n; i++) { pos.set([(rand() - 0.5) * 70, 0, (rand() - 0.5) * 70], i * 3); sd[i] = rand(); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("seed", new THREE.BufferAttribute(sd, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: shared.time, uOn: { value: 0 }, uGround: { value: 0 } },
    vertexShader: `attribute float seed; uniform float uTime; uniform float uGround; varying float vA;
      void main(){ vec3 p = position;
        p.x += sin(uTime * 0.4 + seed * 30.0) * 3.0; p.z += cos(uTime * 0.33 + seed * 17.0) * 3.0;
        p.y = uGround + 0.6 + 1.4 * fract(seed * 13.0) + sin(uTime * 0.8 + seed * 9.0) * 0.4;
        vA = pow(max(0.0, sin(uTime * (1.2 + seed) + seed * 40.0)), 6.0);
        vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = 90.0 / -mv.z; }`,
    fragmentShader: `uniform float uOn; varying float vA;
      void main(){ float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard;
        gl_FragColor = vec4(vec3(0.85, 1.0, 0.45) * 2.0, smoothstep(0.5, 0.0, d) * vA * uOn); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  });
  const p = new THREE.Points(g, mat);
  p.frustumCulled = false;
  scene.add(p);
  return { update(focus, ground, night) { p.position.set(focus.x, 0, focus.z); mat.uniforms.uGround.value = ground; mat.uniforms.uOn.value = night; } };
}

// ------------------------------------------------------------------ human bodies
// A jointed figure about 1.75 m tall, facing +z, feet at y = 0. Every joint is a Group so the
// walk, kneel, lie-down and think poses are rotations of real hips, knees, shoulders and elbows.
export function makeHuman(scene, { skin = 0xc68a5a, shirt = 0xf0e6d2, pants = 0x3d5a80, hair = 0x23170f, shoes = 0x4a3426, scarf = null } = {}) {
  const M = (c, r = 0.75) => new THREE.MeshStandardMaterial({ color: c, roughness: r });
  const mSkin = M(skin, 0.6), mShirt = M(shirt, 0.85), mPants = M(pants, 0.9), mHair = M(hair, 0.7), mShoe = M(shoes, 0.6);
  const mesh = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; return m; };
  const joint = (parent, x, y, z) => { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; };

  const root = new THREE.Group();             // placed on the ground by the caller
  const body = joint(root, 0, 0, 0);          // tilts and drops for lying down / falling in a well
  const hips = joint(body, 0, 0.96, 0);
  hips.add(mesh(new THREE.SphereGeometry(0.17, 16, 12).scale(1.05, 0.75, 0.75), mPants, 0, 0.02, 0));

  // torso: a lathe profile from waist to shoulders, slightly flattened front to back
  const spine = joint(hips, 0, 0.06, 0);
  const prof = [[0.14, 0], [0.15, 0.08], [0.165, 0.2], [0.19, 0.32], [0.2, 0.4], [0.17, 0.47], [0.07, 0.52]].map(([r, y]) => new THREE.Vector2(r, y));
  spine.add(mesh(new THREE.LatheGeometry(prof, 20).scale(1.05, 1, 0.68), mShirt));
  if (scarf != null) spine.add(mesh(new THREE.TorusGeometry(0.085, 0.03, 8, 16).rotateX(Math.PI / 2), M(scarf), 0, 0.5, 0));
  const neck = joint(spine, 0, 0.5, 0);
  neck.add(mesh(new THREE.CylinderGeometry(0.048, 0.055, 0.1, 10), mSkin, 0, 0.04, 0));

  // head with a face, ears and hair
  const head = joint(neck, 0, 0.1, 0);
  head.add(mesh(new THREE.SphereGeometry(0.1, 20, 16).scale(0.92, 1.12, 1.0), mSkin, 0, 0.11, 0.005));
  head.add(mesh(new THREE.SphereGeometry(0.06, 12, 8).scale(1.1, 0.7, 1.0), mSkin, 0, 0.04, 0.04));      // jaw
  const eyeW = M(0xf6f3ee, 0.3), eyeD = M(0x1d140e, 0.2), brow = M(hair, 0.8), lip = M(0x9a5a48, 0.6);
  [-1, 1].forEach(s => {
    head.add(mesh(new THREE.SphereGeometry(0.016, 10, 8), eyeW, s * 0.034, 0.125, 0.085));
    head.add(mesh(new THREE.SphereGeometry(0.009, 8, 6), eyeD, s * 0.034, 0.125, 0.099));
    head.add(mesh(new THREE.BoxGeometry(0.035, 0.008, 0.01), brow, s * 0.034, 0.152, 0.09));
    head.add(mesh(new THREE.SphereGeometry(0.022, 8, 8).scale(0.45, 1, 0.8), mSkin, s * 0.093, 0.11, 0));  // ears
  });
  head.add(mesh(new THREE.ConeGeometry(0.016, 0.045, 6).rotateX(Math.PI / 2 + 0.25), mSkin, 0, 0.1, 0.105)); // nose
  head.add(mesh(new THREE.BoxGeometry(0.04, 0.007, 0.01), lip, 0, 0.065, 0.088));                              // mouth
  head.add(mesh(new THREE.SphereGeometry(0.106, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.5).scale(0.95, 1.05, 1.03), mHair, 0, 0.13, -0.005));
  head.add(mesh(new THREE.SphereGeometry(0.1, 16, 10).scale(0.95, 0.8, 0.55), mHair, 0, 0.12, -0.055));      // back of the head

  // arms: shoulder -> upper arm (sleeve) -> elbow -> forearm -> wrist -> hand
  const arm = s => {
    const sh = joint(spine, s * 0.205, 0.43, 0);
    sh.add(mesh(new THREE.SphereGeometry(0.06, 12, 10), mShirt));
    sh.add(mesh(new THREE.CapsuleGeometry(0.052, 0.2, 4, 10), mShirt, 0, -0.14, 0));
    const el = joint(sh, 0, -0.29, 0);
    el.add(mesh(new THREE.CapsuleGeometry(0.042, 0.2, 4, 10), mSkin, 0, -0.12, 0));
    const wr = joint(el, 0, -0.25, 0);
    wr.add(mesh(new THREE.BoxGeometry(0.06, 0.09, 0.03).translate(0, -0.045, 0), mSkin));
    wr.add(mesh(new THREE.CapsuleGeometry(0.011, 0.035, 2, 6).rotateZ(s * 0.5), mSkin, s * 0.03, -0.03, 0.012)); // thumb
    sh.rotation.z = s * 0.06;
    return { sh, el, wr };
  };
  // legs: hip -> thigh -> knee -> shin -> ankle -> shoe
  const leg = s => {
    const hp = joint(hips, s * 0.095, -0.02, 0);
    hp.add(mesh(new THREE.CapsuleGeometry(0.075, 0.32, 4, 10), mPants, 0, -0.21, 0));
    const kn = joint(hp, 0, -0.43, 0);
    kn.add(mesh(new THREE.CapsuleGeometry(0.058, 0.33, 4, 10), mPants, 0, -0.2, 0));
    const an = joint(kn, 0, -0.42, 0);
    an.add(mesh(new THREE.BoxGeometry(0.09, 0.07, 0.24).translate(0, -0.04, 0.05), mShoe));
    return { hp, kn, an };
  };
  const L = { arm: arm(-1), leg: leg(-1) }, R = { arm: arm(1), leg: leg(1) };

  root.userData = { body, hips, spine, neck, head, L, R, phase: 0, t: Math.random() * 10 };
  scene.add(root);
  return root;
}

// Target joint angles for each pose; the body eases towards them, and walking adds a gait on top.
const POSES = {
  stand:    { bodyX: 0, bodyY: 0, hipsY: 0.96, spineX: 0, headX: 0, thigh: [0, 0], knee: [0, 0], arm: [0.05, 0.05], elbow: [-0.15, -0.15], armZ: [0.06, 0.06] },
  drinking: { bodyX: 0, bodyY: 0, hipsY: 0.66, spineX: 0.95, headX: 0.3, thigh: [-0.35, -0.2], knee: [1.75, 1.85], arm: [-1.0, -1.1], elbow: [-0.3, -0.3], armZ: [0.15, 0.15] },
  thinking: { bodyX: 0, bodyY: 0, hipsY: 0.94, spineX: 0.05, headX: 0.2, thigh: [0, 0.05], knee: [0.05, 0.12], arm: [0.1, -0.85], elbow: [-0.2, -2.35], armZ: [0.06, -0.55] },
  sleeping: { bodyX: -Math.PI / 2, bodyY: 0.13, hipsY: 0.96, spineX: 0, headX: -0.1, thigh: [0.05, -0.25], knee: [0.1, 0.5], arm: [0.1, -0.4], elbow: [-0.3, -1.2], armZ: [0.1, 0.25] },
  dead:     { bodyX: -Math.PI / 2, bodyY: 0.13, hipsY: 0.96, spineX: 0, headX: 0.3, thigh: [-0.1, 0.12], knee: [0.15, 0.05], arm: [0, 0], elbow: [-0.1, -0.1], armZ: [1.3, 1.1] },
  well:     { bodyX: 0, bodyY: -1.7, hipsY: 0.96, spineX: -0.1, headX: -0.35, thigh: [-0.2, 0.3], knee: [0.4, 0.6], arm: [-2.9, -2.7], elbow: [-0.2, -0.3], armZ: [0.2, 0.2] },
};
export function animateHuman(h, speed, pose, dt) {
  const u = h.userData, P = POSES[pose] || POSES.stand;
  const k = Math.min(1, dt * 5);
  u.t += dt;
  const ease = (obj, key, target) => (obj[key] += (target - obj[key]) * k);
  const walk = !POSES[pose] || pose === "stand" ? Math.min(1, speed / 1.2) : 0;
  u.phase += dt * Math.min(speed, 6) * 4.4;
  const ph = u.phase, sinp = Math.sin(ph), cosp = Math.cos(ph);

  ease(u.body.rotation, "x", P.bodyX);
  ease(u.body.position, "y", P.bodyY);
  const bob = walk * 0.03 * Math.cos(ph * 2) + (1 - walk) * 0.006 * Math.sin(u.t * 1.6);
  ease(u.hips.position, "y", P.hipsY + bob);
  ease(u.spine.rotation, "x", P.spineX + walk * 0.06 + 0.012 * Math.sin(u.t * 1.6));
  ease(u.spine.rotation, "y", walk * 0.14 * sinp);
  ease(u.hips.rotation, "y", -walk * 0.1 * sinp);
  // the head looks around a little when standing still, and stays level when walking
  ease(u.head.rotation, "x", P.headX + (1 - walk) * 0.05 * Math.sin(u.t * 0.37));
  ease(u.head.rotation, "y", (1 - walk) * 0.35 * Math.sin(u.t * 0.23) * (pose === "thinking" ? 0.3 : 1) - walk * 0.1 * sinp);

  [[u.L, 0, 1], [u.R, 1, -1]].forEach(([side, i, sgn]) => {
    const legSwing = -sgn * sinp * 0.55 * walk;                     // negative = forward
    const lift = Math.max(0, sgn * cosp) * 1.05 * walk + 0.08 * walk;  // knee bends as the leg swings through
    ease(side.leg.hp.rotation, "x", P.thigh[i] + legSwing);
    ease(side.leg.kn.rotation, "x", P.knee[i] + lift);
    ease(side.leg.an.rotation, "x", -(P.thigh[i] + legSwing + P.knee[i] + lift) * 0.55 * (pose === "drinking" ? 0 : 1));
    ease(side.arm.sh.rotation, "x", P.arm[i] + sgn * sinp * 0.5 * walk);
    ease(side.arm.sh.rotation, "z", (i ? 1 : -1) * (P.armZ[i] + 0.04 * walk));
    ease(side.arm.el.rotation, "x", P.elbow[i] - Math.max(0, -sgn * sinp) * 0.45 * walk);
  });
}
