/* =====================================================================
   Darstellung: Renderer, Licht, Gelände, Schlamm-Mesh, Kulisse,
   Fahrzeugmodelle, Schlammspritzer, Winden-Anker und Seil.
   ===================================================================== */
import { CARS, WINCH, clamp, lerp, smooth, rgb } from './config.js';
import { CELL, N, MUD_X0, MUD_Z0, EDGE } from './mudpatch.js';
import { hardHeight, groundHeight, pitDepth, hollow, twist, slabShape, pathX, pathSlope, edgeL, edgeR, bypassX, at, ROOTS, BANK_ROOTS, SLABS, SCENERY, HUT, PILE, SIGN, GOAL, GATE, CHECKPOINTS, trackObstacles } from './track.js';

/* Three.js wird dynamisch geladen: Import-Map zuerst, Ersatz-CDN danach (auch für
   Browser ohne Import-Map). Muss fertig sein, bevor createWorld() läuft. */
let THREE;
export async function loadThree() {
  THREE = await import('three').catch(() => import('https://cdnjs.cloudflare.com/ajax/libs/three.js/0.170.0/three.module.min.js'));
}

export function createRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  return renderer;
}

/* ---------- Winden-Anker ----------
   Eine Strecke beschreibt ihre Anker nur als Liste:
     type 'post' (Holzpfosten) oder 'tree' (kräftiger Einzelbaum), name, x, z,
     optional h = Angriffshöhe des Seils über dem Boden und r = Stammradius.
   createWorld(mud, { anchors: MEINE_LISTE }) übernimmt Modell, Hindernis und Winde.
   Steht der Baum schon im Wald (z. B. InstancedMesh), genügt draw: false. */
const ANCHOR_TYPES = { post: { h: 0.75, r: 0.17 }, tree: { h: 0.85, r: 0.26 } };
export function createAnchors(list) {
  return list.map(({ type = 'post', name = 'Anker', x, z, h = ANCHOR_TYPES[type].h, r = ANCHOR_TYPES[type].r, draw = true }) =>
    ({ type, name, x, y: hardHeight(x, z) + h, z, h, r, draw }));
}
/* Anker sind auch Hindernisse. Über anchor erkennt die Winde ihren eigenen Pfosten. */
export const anchorObstacles = anchors => anchors.map(a => ({ x: a.x, z: a.z, r: a.r, top: a.y - a.h + (a.type === 'tree' ? 6 : 1.25), kind: a.type === 'tree' ? 'Baumstamm' : 'Pfosten', anchor: a }));

/* Baut die komplette Szene. Reihenfolge ist wichtig: rnd() liefert eine feste Zahlenfolge. */
export function createWorld(mud, { anchors: anchorList = [] } = {}) {
  const SKY = 0xc4b79c;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY);
  scene.fog = new THREE.Fog(SKY, 20, 80);
  const camera = new THREE.PerspectiveCamera(46, 2, 0.1, 86);
  scene.add(new THREE.HemisphereLight(0xe9e2cf, 0x6e573c, 2.0));
  const sun = new THREE.DirectionalLight(0xffe2b4, 2.8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 40 });
  sun.shadow.normalBias = 0.04; sun.shadow.bias = -0.0006;
  sun.shadow.camera.updateProjectionMatrix?.();
  scene.add(sun, sun.target);

  const grain = makeGrain(), obstacles = trackObstacles();
  addTerrain(scene, mud, grain);
  addMud(scene, mud, grain);
  addScenery(scene);
  const anchors = createAnchors(anchorList); obstacles.push(...anchorObstacles(anchors)); addAnchors(scene, anchors);
  const models = { starter: makeCar(scene, 'starter'), fourby: makeCar(scene, 'fourby') };
  return { scene, camera, sun, obstacles, anchors, models, spray: makeSpray(scene), rope: makeRope(scene, camera) };
}

/* ---------- Geometrie-Helfer ---------- */
const rnd = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();

/* Sammelt konvexe Low-Poly-Körper in EINE Geometrie (wenige Draw Calls) */
class Build {
  constructor() { this.pos = []; this.nor = []; this.col = []; }
  tri(a, b, c, col, o) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n); if (l < 1e-9) return;
    const out = n[0] * (a[0] - o[0]) + n[1] * (a[1] - o[1]) + n[2] * (a[2] - o[2]) >= 0;
    const f = (out ? 1 : -1) / l; n = [n[0] * f, n[1] * f, n[2] * f];
    for (const p of out ? [a, b, c] : [a, c, b]) { this.pos.push(...p); this.nor.push(...n); this.col.push(...col); }
  }
  /* Schlauch aus Querschnitten gleicher Punktzahl */
  loft(rings, hex, caps = true) {
    const col = rgb(hex), mid = r => r.reduce((s, p) => [s[0] + p[0] / r.length, s[1] + p[1] / r.length, s[2] + p[2] / r.length], [0, 0, 0]);
    for (let k = 0; k + 1 < rings.length; k++) {
      const A = rings[k], B = rings[k + 1], ma = mid(A), mb = mid(B), o = [(ma[0] + mb[0]) / 2, (ma[1] + mb[1]) / 2, (ma[2] + mb[2]) / 2];
      for (let i = 0; i < A.length; i++) { const j = (i + 1) % A.length; this.tri(A[i], A[j], B[j], col, o); this.tri(A[i], B[j], B[i], col, o); }
      if (caps && k === 0) for (let i = 1; i + 1 < A.length; i++) this.tri(A[0], A[i], A[i + 1], col, o);
      if (caps && k + 2 === rings.length) for (let i = 1; i + 1 < B.length; i++) this.tri(B[0], B[i], B[i + 1], col, o);
    }
    return this;
  }
  box(x, y, z, sx, sy, sz, hex, yaw = 0, taper = 1) {
    const c = Math.cos(yaw), s = Math.sin(yaw), P = (a, b, d, k) => { const X = a * sx / 2 * k, Z = d * sz / 2 * k; return [x + X * c + Z * s, y + b * sy / 2, z - X * s + Z * c]; };
    const ring = (b, k) => [P(-1, b, -1, k), P(1, b, -1, k), P(1, b, 1, k), P(-1, b, 1, k)];
    return this.loft([ring(-1, 1), ring(1, taper)], hex);
  }
  disc(axis, x, y, z, r0, r1, len, seg, hex) {
    const ring = (r, d) => Array.from({ length: seg }, (_, i) => { const a = i / seg * Math.PI * 2, c = Math.cos(a) * r, s = Math.sin(a) * r; return axis === 'x' ? [x + d, y + c, z + s] : [x + c, y + d, z + s]; });
    return this.loft([ring(r0, -len / 2), ring(r1, len / 2)], hex);
  }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.col), 3));
    return g;
  }
}

/* ---------- Bodentextur: feines Korn, kachelbar ---------- */
function makeGrain() {
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d'); g.fillStyle = '#dcdcdc'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * S, y = rnd() * S, r = 0.6 + rnd() * rnd() * 5, l = rnd() > 0.5 ? 255 : 120;
    g.fillStyle = `rgba(${l},${l},${l},${0.05 + rnd() * 0.17})`;
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) { if (x + ox < -9 || x + ox > S + 9 || y + oy < -9 || y + oy > S + 9) continue; g.beginPath(); g.ellipse(x + ox, y + oy, r, r * 0.7, 0, 0, 7); g.fill(); }
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
const UV = 1 / 2.4;

/* ---------- Gelände: Streifen quer zum Weg, einzeln ausblendbar.
   Unter den Schlammkacheln abgesenkt, dort zeichnet MudPatch. ---------- */
const DRY = rgb(0x8f7a5a), DRY2 = rgb(0x75624a), GRASS = rgb(0x6f7040), FLOOR = rgb(0x5f5233);
const CREST = rgb(0xb39a6e), BANK = rgb(0xa07c50), WET = rgb(0x46362a);       // Steilpassagen: heller Kamm, lehmige Böschung, feuchter Rillenboden
function dryColor(x, z, out) {
  const n = clamp(0.5 + 0.28 * Math.sin(x * 0.55 + 1.7 * Math.sin(z * 0.23)) + 0.22 * Math.sin(z * 0.9 + x * 1.7), 0, 1), k0 = 1 / Math.sqrt(1 + pathSlope(z) ** 2);
  // Weg und Ausweichspur erdig, dazwischen Gras, am Rand Waldboden
  const by = z > 60 && z < 123 ? Math.abs(x - bypassX(z)) + 0.3 : 99, d = Math.min(Math.abs(x - pathX(z)) * k0, by) + 0.35 * Math.sin(x * 0.9 + z * 1.1);
  const g = smooth(1.5, 2.9, d), f = smooth(0, 5, Math.max(x - edgeL(z), edgeR(z) - x)) * 0.8, rut = 0.16 * (1 - smooth(0.25, 0.6, Math.abs(Math.min(d, 3) - 0.8)));
  for (let k = 0; k < 3; k++) out[k] = lerp(lerp(lerp(DRY[k], DRY2[k], n), GRASS[k] * (0.85 + 0.3 * n), g), FLOOR[k] * (0.85 + 0.3 * n), f) * (1 - rut);
  const steep = hollow(z) + twist(z);
  if (steep > 0) {                                           // Rillen, Kamm und Böschung deutlich voneinander absetzen
    const off = Math.max(x - edgeL(z), edgeR(z) - x), wall = smooth(-0.1, 0.5, off) * (1 - smooth(1.8, 3.4, off)), cut = smooth(0.03, 0.2, pitDepth(x, z));
    for (let k = 0; k < 3; k++) out[k] = lerp(lerp(lerp(out[k], CREST[k] * (0.82 + 0.3 * n), steep * 0.85 * (1 - smooth(0, 0.6, off))), BANK[k] * (0.8 + 0.35 * n), steep * wall), WET[k], cut);
  }
  return out;
}
function addTerrain(scene, mud, grain) {
  const S = CELL * EDGE, NX = 100, NZ = 32, Z0 = MUD_Z0 - 60 * S, STRIPS = Math.ceil((GOAL.z + 50 - Z0) / (NZ * S)), mat = new THREE.MeshLambertMaterial({ vertexColors: true, map: grain }), c = [0, 0, 0];
  const idx = new Uint16Array(NX * NZ * 6); let q = 0;
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) { const a = j * (NX + 1) + i, b = a + NX + 1; idx.set([a, b, a + 1, a + 1, b, b + 1], q); q += 6; }
  const index = new THREE.BufferAttribute(idx, 1), V = (NX + 1) * (NZ + 1), e = CELL, n = 0.1;
  for (let s = 0; s < STRIPS; s++) {
    const pos = new Float32Array(V * 3), nor = new Float32Array(V * 3), col = new Float32Array(V * 3), uv = new Float32Array(V * 2);
    const zs = Z0 + s * NZ * S, xs = MUD_X0 + Math.round((pathX(zs + NZ * S / 2) - NX * S / 2 - MUD_X0) / S) * S; let k = 0;
    for (let j = 0; j <= NZ; j++) for (let i = 0; i <= NX; i++, k++) {
      const x = xs + i * S, z = zs + j * S;
      const low = mud.inside(x - n, z - n) && mud.inside(x + n, z + n) && mud.inside(x - n, z + n) && mud.inside(x + n, z - n);
      pos[k * 3] = x; pos[k * 3 + 1] = groundHeight(x, z) - (low ? 1.2 : 0); pos[k * 3 + 2] = z;
      const a = groundHeight(x - e, z) - groundHeight(x + e, z), b = groundHeight(x, z - e) - groundHeight(x, z + e), l = Math.hypot(a, 2 * e, b);
      nor[k * 3] = a / l; nor[k * 3 + 1] = 2 * e / l; nor[k * 3 + 2] = b / l;
      dryColor(x, z, c); col.set(c, k * 3); uv[k * 2] = x * UV; uv[k * 2 + 1] = z * UV;
    }
    const g = new THREE.BufferGeometry();
    for (const [name, d, size] of [['position', pos, 3], ['normal', nor, 3], ['color', col, 3], ['uv', uv, 2]]) g.setAttribute(name, new THREE.BufferAttribute(d, size));
    g.setIndex(index);
    const mesh = new THREE.Mesh(g, mat); mesh.receiveShadow = true; scene.add(mesh);
  }
}

/* ---------- Schlamm-Mesh: Höhen und Farben schreibt refreshPatch() in mudpatch.js ---------- */
function addMud(scene, mud, grain) {
  const mudMat = new THREE.MeshPhongMaterial({ vertexColors: true, map: grain, specular: 0x4a4a46, shininess: 38 });
  for (const p of mud.tiles) {
    const V = N + 1, g = new THREE.BufferGeometry(), pos = new Float32Array(V * V * 3), uv = new Float32Array(V * V * 2), idx = new Uint16Array(N * N * 6);
    p.dry = new Float32Array(V * V * 3);
    let q = 0; const c = [0, 0, 0];
    for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
      const k = j * V + i, x = p.x0 + i * CELL, z = p.z0 + j * CELL;
      pos[k * 3] = x; pos[k * 3 + 2] = z; uv[k * 2] = x * UV; uv[k * 2 + 1] = z * UV;
      dryColor(x, z, c); p.dry.set(c, k * 3);
      if (i < N && j < N) { idx.set([k, k + V, k + 1, k + 1, k + V, k + V + 1], q); q += 6; }
    }
    for (const [n, a, s] of [['position', pos, 3], ['normal', new Float32Array(V * V * 3), 3], ['color', new Float32Array(V * V * 3), 3], ['uv', uv, 2]]) {
      const b = new THREE.BufferAttribute(a, s); if (n !== 'uv') b.setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, b);
    }
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    p.mesh = new THREE.Mesh(g, mudMat); p.mesh.receiveShadow = true; scene.add(p.mesh);
    // feste Hülle, damit entfernte Kacheln nicht gezeichnet werden (Höhen ändern sich nur um Dezimeter). Am Hang zählt der Höhenunterschied mit.
    let lo = 1e9, hi = -1e9; for (const h of p.hard) { if (h < lo) lo = h; if (h > hi) hi = h; }
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(p.x0 + N * CELL / 2, (lo + hi) / 2, p.z0 + N * CELL / 2), Math.hypot(N * CELL * 0.72, (hi - lo) / 2) + 0.8);
    p.H = new Float32Array((V + 2) * (V + 2));
  }
}

/* ---------- Kulisse: alles Mehrfache per InstancedMesh, in Abschnitten von 40 m ausblendbar ---------- */
function blob(b, y, sx, sy, sz, hex, seg, seed) {            // unregelmäßiger Low-Poly-Klumpen
  const ring = (r, h, k) => Array.from({ length: seg }, (_, i) => { const a = (i + k * 0.4) / seg * Math.PI * 2, q = r * (1 + 0.16 * Math.sin(i * 2.4 + k * 1.9 + seed)); return [Math.cos(a) * q * sx, y + h * sy, Math.sin(a) * q * sz]; });
  return b.loft([ring(0.92, -0.35, 0), ring(1, 0.25, 1), ring(0.78, 0.72, 2), ring(0.36, 1, 3)], hex);
}
const MODELS = {
  pine: b => { b.disc('y', 0, 2.1, 0, 0.21, 0.12, 4.6, 6, 0x6b4f37); b.disc('y', 0, 4.5, 0, 1.35, 0.6, 1.1, 7, 0x59633a); b.disc('y', 0, 5.6, 0, 1.0, 0.05, 1.5, 7, 0x667041); },
  spruce: b => { b.disc('y', 0, 0.5, 0, 0.2, 0.15, 1.4, 5, 0x574433); b.disc('y', 0, 2.0, 0, 1.4, 0.55, 1.9, 7, 0x4a5636); b.disc('y', 0, 3.5, 0, 1.0, 0.3, 1.6, 7, 0x525f3a); b.disc('y', 0, 4.8, 0, 0.62, 0.02, 1.6, 6, 0x5b683e); },
  bush: b => { blob(b, 0.2, 0.62, 0.5, 0.62, 0x66703c, 6, 1); blob(b, 0.15, 0.4, 0.35, 0.45, 0x747a42, 5, 4); },
  stump: b => { b.disc('y', 0, 0.12, 0, 0.36, 0.28, 0.66, 8, 0x624a34); b.disc('y', 0, 0.455, 0, 0.27, 0.26, 0.02, 8, 0xb08f60); },
  rock: b => { blob(b, 0.02, 0.95, 1, 0.9, 0x8d877a, 7, 2); }
};
/* place(i, m) setzt die Matrix des i-ten Eintrags */
function instance(scene, geo, mat, list, place, shadow = false) {
  const zones = new Map(), m = new THREE.Matrix4(), col = new THREE.Color();
  for (const o of list) { const k = Math.floor(o.z / 40); if (!zones.has(k)) zones.set(k, []); zones.get(k).push(o); }
  for (const zone of zones.values()) {
    const im = new THREE.InstancedMesh(geo, mat, zone.length);
    zone.forEach((o, i) => { place(o, m); im.setMatrixAt(i, m); im.setColorAt(i, col.setScalar(o.tint || 1)); });
    im.receiveShadow = shadow; im.computeBoundingSphere(); scene.add(im);
  }
}
function addScenery(scene) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true }), P = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), T = new THREE.Vector3();
  for (const kind in MODELS) {
    const b = new Build(); MODELS[kind](b);
    instance(scene, b.geo(), mat, SCENERY[kind], (o, m) => m.compose(P.set(o.x, hardHeight(o.x, o.z), o.z), Q.setFromAxisAngle(UP, o.yaw), S.setScalar(o.s)));
  }
  // Wurzeln: Oberkante liegt genau auf dem Höcker der Physik, Enden tauchen in den Boden
  const rb = new Build(), ring = (x, r) => Array.from({ length: 7 }, (_, i) => { const a = i / 7 * Math.PI * 2; return [x, Math.sin(a) * r, Math.cos(a) * r + 0.05 * Math.sin(x * 9)]; });
  rb.loft([ring(-0.5, 0.5), ring(-0.3, 0.9), ring(-0.1, 1), ring(0.12, 0.92), ring(0.32, 1), ring(0.5, 0.5)], 0x6f5238);
  instance(scene, rb.geo(), mat, [...ROOTS, ...BANK_ROOTS], (o, m) => {
    const l = o.len / 2, ax = o.x - o.c * l, az = o.z - o.s * l, bx = o.x + o.c * l, bz = o.z + o.s * l, ya = groundHeight(ax, az), yb = groundHeight(bx, bz);
    T.set(bx - ax, yb - ya, bz - az); const len = T.length(); Q.setFromUnitVectors(P.set(1, 0, 0), T.normalize());
    m.compose(P.set(o.x, groundHeight(o.x, o.z) + o.h - 0.13, o.z), Q, S.set(len, 0.13, 0.17));
  }, true);
  // Überfahrbare Steine und Felsplatten: gleiche Form wie bumpHeight()
  for (const flat of [false, true]) {
    const sb = new Build(), dome = t => Array.from({ length: 9 }, (_, i) => { const a = i / 9 * Math.PI * 2; return [Math.cos(a) * t, slabShape(t, flat) - (t > 0.95 ? 0.25 : 0), Math.sin(a) * t]; });
    sb.loft([dome(1), dome(0.8), dome(0.55), dome(0.3), dome(0.12)], flat ? 0xa39b8b : 0x9a9282);
    instance(scene, sb.geo(), mat, SLABS.filter(o => o.flat === flat), (o, m) => m.compose(P.set(o.x, groundHeight(o.x, o.z), o.z), Q.setFromAxisAngle(UP, o.x * 3), S.set(o.r, o.h, o.r)), true);
  }
  addLandmarks(scene, mat);
}

/* ---------- Einzelstücke: Wegweiser, Checkpoint-Pfosten, Zielbogen, Forsthütte, Holzstapel ---------- */
function addLandmarks(scene, mat) {
  const b = new Build(), WOOD = 0x7a5c3c, DARK = 0x5a4430, CUT = 0xb8955f, AMBER = 0xd99a3a;
  for (const c of CHECKPOINTS) for (const e of [-1, 1]) {
    const x = at(c.z, e * 3.1), y = groundHeight(x, c.z);
    b.disc('y', x, y + 0.45, c.z, 0.08, 0.07, 1.3, 7, WOOD); b.disc('y', x, y + 0.92, c.z, 0.088, 0.086, 0.14, 7, AMBER);
  }
  const gy = groundHeight(GOAL.x, GOAL.z);
  for (const e of [-1, 1]) b.disc('y', GOAL.x + e * GATE, gy + 1.45, GOAL.z, 0.13, 0.11, 3.3, 8, WOOD);
  b.box(GOAL.x, gy + 3.05, GOAL.z, GATE * 2 + 0.7, 0.2, 0.2, DARK); b.box(GOAL.x, gy + 2.72, GOAL.z, 1.5, 0.34, 0.06, AMBER);
  // Wegweiser: Pfosten und Brett mit Spitze zum Forstweg
  const sy = groundHeight(SIGN.x, SIGN.z); b.disc('y', SIGN.x, sy + 1, SIGN.z, 0.09, 0.08, 2.3, 7, DARK);
  b.loft([-0.045, 0.045].map(d => [[SIGN.x + 0.9, sy + 1.45, SIGN.z - 0.12 + d], [SIGN.x + 0.9, sy + 1.95, SIGN.z - 0.12 + d], [SIGN.x - 0.9, sy + 1.95, SIGN.z - 0.12 + d], [SIGN.x - 1.2, sy + 1.7, SIGN.z - 0.12 + d], [SIGN.x - 0.9, sy + 1.45, SIGN.z - 0.12 + d]]), CUT);
  const m = new THREE.Mesh(b.geo(), mat); scene.add(m);
  const text = document.createElement('canvas'); text.width = 256; text.height = 64;
  const g = text.getContext('2d'); g.fillStyle = '#3a2a1a'; g.font = '700 44px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('Forsthütte', 128, 34, 246);
  const tex = new THREE.CanvasTexture(text); tex.colorSpace = THREE.SRGBColorSpace;
  const label = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 0.42), new THREE.MeshLambertMaterial({ map: tex, transparent: true }));
  label.position.set(SIGN.x, sy + 1.7, SIGN.z - 0.17); label.rotation.y = Math.PI; scene.add(label);

  const place = (build, o) => { const h = new THREE.Mesh(build.geo(), mat); h.position.set(o.x, Math.min(groundHeight(o.x - 1.5, o.z), groundHeight(o.x + 1.5, o.z)), o.z); h.rotation.y = o.yaw; scene.add(h); };
  const hut = new Build().box(0, 0.05, 0, 4.4, 0.5, 3.4, 0x857f72);
  for (let k = 0; k < 7; k++) hut.box(0, 0.44 + k * 0.3, 0, k % 2 ? 4.1 : 4, 0.29, k % 2 ? 3 : 3.1, k % 2 ? 0x7c5c3b : 0x6f5134);
  hut.loft([-2, 2].map(x => [[x, 2.35, -1.5], [x, 3.6, 0], [x, 2.35, 1.5]]), 0x745638);
  for (const e of [-1, 1]) hut.loft([-2.4, 2.4].map(x => [[x, 3.72, 0], [x, 3.58, 0], [x, 2.05, e * 1.95], [x, 2.2, e * 2.0]]), 0x5b4a3c);
  hut.box(-0.7, 1.15, -1.56, 0.85, 1.75, 0.08, 0x3f3022); hut.box(0.95, 1.4, -1.56, 0.95, 0.75, 0.08, 0xd9c58e); hut.box(0.95, 1.4, -1.61, 0.06, 0.75, 0.05, 0x3f3022); hut.box(1.2, 3.5, 0.6, 0.45, 1.1, 0.45, 0x8b8578);
  place(hut, HUT);
  const pile = new Build();
  for (let r = 0; r < 4; r++) for (let k = 0; k < 5 - r; k++) { const y = 0.18 + r * 0.27, z = (k - (4 - r) / 2) * 0.32; pile.disc('x', 0, y, z, 0.16, 0.16, 2.5, 7, 0x6b4f37); for (const e of [-1, 1]) pile.disc('x', e * 1.255, y, z, 0.13, 0.13, 0.02, 7, CUT); }
  place(pile, PILE);
}

/* ---------- Anker: dicke Pfosten und Einzelbäume mit Gurt auf Angriffshöhe ---------- */
function addAnchors(scene, anchors) {
  const b = new Build();
  for (const { type, x, y, z, h, r, draw } of anchors) {
    if (!draw) continue;
    const y0 = y - h;
    if (type === 'tree') {
      b.disc('y', x, y0 + 1.2, z, r * 1.15, r * 0.7, 2.8, 8, 0x54483a);
      b.disc('y', x, y0 + 3.4, z, r * 0.7, r * 0.6, 1.6, 8, 0x54483a);           // hohe Krone: freie Sicht darunter
      b.disc('y', x, y0 + 4.9, z, 1.5, 0.75, 1.7, 8, 0x56603c); b.disc('y', x, y0 + 6.4, z, 1.15, 0.03, 2.0, 8, 0x606b40);
    } else {
      b.disc('y', x, y0 + 0.45, z, r, r * 0.94, 1.5, 9, 0x6f5538); b.disc('y', x, y0 + 1.22, z, r * 0.94, r * 0.7, 0.05, 9, 0xa98a5e);
    }
    b.disc('y', x, y, z, r * 1.17, r * 1.17, 0.13, 10, 0xc9552f);
  }
  if (!b.pos.length) return;
  const m = new THREE.Mesh(b.geo(), new THREE.MeshLambertMaterial({ vertexColors: true })); m.castShadow = true; scene.add(m);
}

/* ---------- Windenseil: schmales Band zur Kamera, dazu Ringe um aktiven und nächsten Anker ---------- */
function makeRope(scene, camera) {
  const RN = 28, pos = new Float32Array(RN * 6), idx = [], node = new Float32Array(RN * 3);
  for (let i = 0; i + 1 < RN; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
  const geo = new THREE.BufferGeometry(), attr = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', attr); geo.setIndex(idx);
  const rope = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xe9d9a6, side: THREE.DoubleSide }));
  rope.frustumCulled = false; rope.visible = false; scene.add(rope);
  const ringGeo = new THREE.RingGeometry(0.8, 1, 28);
  const ring = (color, opacity) => { const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color, opacity, transparent: true, depthTest: false, depthWrite: false, fog: false })); m.visible = false; m.renderOrder = 5; scene.add(m); return m; };
  const active = ring(0xf0a43a, 0.85), next = ring(0xf1ecdf, 0.5), hidden = ring(0xee6f4c, 0.6);
  const mark = (m, a) => {
    m.visible = !!a; if (!a) return;
    m.position.set(a.x, a.y, a.z); m.quaternion.copy(camera.quaternion);
    m.scale.setScalar(Math.max(0.32, 0.022 * m.position.distanceTo(camera.position)));
  };
  let sag = 0, shown = null;
  return function drawRope(car, dt) {
    const w = car.winch, a = w.anchor;
    mark(active, a); mark(next, w.load > 0 ? null : w.next); mark(hidden, a || w.next ? null : w.hidden);
    rope.material.color.setHex(w.blocked ? 0xee6f4c : 0xe9d9a6);
    rope.visible = !!a; if (!a) { shown = null; return; }
    w.locate(car);
    const dx = a.x - w.x, dy = a.y - w.y, dz = a.z - w.z, d = Math.hypot(dx, dy, dz) || 1;
    // Durchhang aus der losen Seillänge (flache Parabel), gedeckelt; unter Zug null
    const slack = Math.max(0, w.len - d), want = Math.min(Math.sqrt(0.375 * d * slack), 0.03 * d + 0.5 * slack);
    if (shown !== a) { shown = a; sag = want; } else sag += (want - sag) * (1 - Math.exp(-dt * 9));
    for (let i = 0; i < RN; i++) {
      const t = i / (RN - 1), k = i * 3, x = w.x + dx * t, z = w.z + dz * t;
      node[k] = x; node[k + 2] = z;
      node[k + 1] = Math.max(w.y + dy * t - 4 * sag * t * (1 - t), i ? car.surface(x, z) + 0.02 : -99);   // liegt auf statt zu versinken
    }
    const C = camera.position;
    for (let i = 0; i < RN; i++) {
      const k = i * 3, p = Math.max(0, i - 1) * 3, q = Math.min(RN - 1, i + 1) * 3, o = i * 6;
      const tx = node[q] - node[p], ty = node[q + 1] - node[p + 1], tz = node[q + 2] - node[p + 2];
      const vx = C.x - node[k], vy = C.y - node[k + 1], vz = C.z - node[k + 2];
      const sx = ty * vz - tz * vy, sy = tz * vx - tx * vz, sz = tx * vy - ty * vx, l = Math.hypot(sx, sy, sz) || 1;
      const f = Math.max(0.012, 0.0014 * Math.hypot(vx, vy, vz)) / l;                       // auch fern noch rund 2 Pixel breit
      pos[o] = node[k] + sx * f; pos[o + 1] = node[k + 1] + sy * f; pos[o + 2] = node[k + 2] + sz * f;
      pos[o + 3] = node[k] - sx * f; pos[o + 4] = node[k + 1] - sy * f; pos[o + 5] = node[k + 2] - sz * f;
    }
    attr.needsUpdate = true;
  };
}

/* ---------- Fahrzeugmodelle ---------- */
function bodyRings(st) { // [z, unten, Gürtel, oben, halbe Breite, Einzug oben]
  return st.map(([z, yb, ym, yt, w, k]) => [[-w, yb, z], [w, yb, z], [w, ym, z], [w - k, yt, z], [-w + k, yt, z], [-w, ym, z]]);
}
function archStations(zc, r, belly, yc, f) { // Radlauf als Polygon in der Unterkante
  return [-1, -0.72, -0.35, 0.35, 0.72, 1].map((a, i) => f(zc + a * r, [belly, yc + r * 0.66, yc + r, yc + r, yc + r * 0.66, belly][i]));
}
function makeCar(scene, key) {
  const s = CARS[key], grp = new THREE.Group(), b = new Build(), glass = new Build();
  const yc = s.R - s.comH, zf = s.wheelBase * (1 - s.frontShare), zr = zf - s.wheelBase, fb = -s.comH + s.clear, ar = s.R + (key === 'starter' ? 0.05 : 0.09);
  if (key === 'starter') {
    const paint = 0x8fa3a8, w = 0.8, top = z => lerp(0.40, 0.27, smooth(0.45, 1.75, z));
    const f = (z, y) => [z, y, 0.16, top(z), w - 0.05 * smooth(1.1, 1.7, z), 0.06], lo = fb + 0.05;
    b.loft(bodyRings([[zr - 0.52, lo + 0.12, 0.16, 0.34, 0.74, 0.05], f(zr - 0.42, lo + 0.02), ...archStations(zr, ar, lo, yc, f), ...archStations(zf, ar, lo, yc, f), f(zf + 0.55, lo + 0.03), [zf + 0.68, lo + 0.1, 0.1, 0.2, 0.7, 0.06]]), paint);
    glass.loft(bodyRings([[zr - 0.44, 0.33, 0.36, 0.42, 0.72, 0.04], [zr - 0.12, 0.33, 0.44, 0.88, 0.73, 0.13], [0.0, 0.33, 0.44, 0.9, 0.74, 0.14], [0.72, 0.31, 0.33, 0.36, 0.72, 0.04]]), 0x2f3a3d);
    b.loft(bodyRings([[zr - 0.17, 0.86, 0.88, 0.92, 0.61, 0.04], [-0.5, 0.88, 0.92, 0.96, 0.62, 0.05], [0.04, 0.87, 0.89, 0.93, 0.61, 0.04]]), paint);
    for (const e of [-1, 1]) {
      b.box(e * 0.685, 0.62, -0.45, 0.05, 0.54, 0.09, paint);
      b.box(e * 0.55, 0.13, zf + 0.655, 0.27, 0.12, 0.08, 0xf3efdf); b.box(e * 0.63, 0.2, zr - 0.515, 0.18, 0.16, 0.06, 0xa33a2a);
      b.box(e * 0.88, 0.42, 0.5, 0.16, 0.1, 0.09, 0x3a3c3b);
      b.box(e * 0.795, -0.02, -0.35, 0.03, 0.05, 1.3, 0x4a4d4c);
    }
    b.box(0, -0.1, zf + 0.64, 1.36, 0.13, 0.12, 0x4a4d4c); b.box(0, -0.08, zr - 0.5, 1.4, 0.14, 0.1, 0x4a4d4c);
    b.box(0, 0.12, zr - 0.53, 0.42, 0.1, 0.03, 0xe8e6dc);
  } else {
    const paint = 0xa8873f, w = 0.8, f = (z, y) => [z, y, 0.3, z > 0.55 ? 0.42 : 0.46, w, 0.04], lo = fb + 0.24;
    b.loft(bodyRings([f(zr - 0.6, lo + 0.1), f(zr - 0.5, lo), ...archStations(zr, ar, lo, yc, f), ...archStations(zf, ar, lo, yc, f), f(zf + 0.56, lo + 0.08), [zf + 0.6, lo + 0.12, 0.28, 0.38, 0.78, 0.04]]), paint);
    glass.loft(bodyRings([[zr - 0.55, 0.43, 0.5, 1.02, 0.77, 0.07], [0.42, 0.43, 0.5, 1.02, 0.77, 0.07], [0.66, 0.42, 0.44, 0.47, 0.76, 0.03]]), 0x2f3634);
    b.box(0, 1.06, -0.62, 1.48, 0.08, 2.05, 0xd9d4c3);
    for (const e of [-1, 1]) {
      for (const z of [zr - 0.5, -0.55, 0.36]) b.box(e * 0.755, 0.74, z, 0.06, 0.6, 0.1, paint);
      b.disc('y', e * 0.55, 0.12, zf + 0.6, 0.02, 0.02, 0.01, 6, 0xf3efdf); b.box(e * 0.56, 0.17, zf + 0.6, 0.24, 0.22, 0.05, 0xf3efdf); b.box(e * 0.7, 0.12, zr - 0.6, 0.14, 0.26, 0.05, 0xa33a2a);
      b.box(e * 0.9, 0.6, 0.55, 0.16, 0.2, 0.08, 0x2e2f2c); b.box(e * 0.78, fb + 0.2, -0.3, 0.09, 0.08, 1.35, 0x2e2f2c);
      b.box(e * 0.55, 1.15, -0.62, 0.05, 0.09, 1.7, 0x2e2f2c);
    }
    b.box(0, fb + 0.27, zf + 0.68, 1.5, 0.2, 0.18, 0x2e2f2c); b.box(0, fb + 0.27, zr - 0.66, 1.5, 0.18, 0.14, 0x2e2f2c);
    b.box(-0.84, 0.75, 0.62, 0.09, 0.85, 0.09, 0x2e2f2c); b.box(-0.84, 1.2, 0.66, 0.11, 0.12, 0.16, 0x2e2f2c);
    const sp = new Build().disc('y', 0, 0, 0, s.R, s.R, 0.22, 14, 0x272724).disc('y', 0, 0, 0, 0.2, 0.2, 0.24, 10, 0xb9b5a6);
    for (let i = 0; i < sp.pos.length; i += 3) { b.pos.push(sp.pos[i], 0.36 - sp.pos[i + 2], zr - 0.75 + sp.pos[i + 1]); b.nor.push(sp.nor[i], -sp.nor[i + 2], sp.nor[i + 1]); b.col.push(sp.col[i], sp.col[i + 1], sp.col[i + 2]); }
  }
  // Winde: Trommelkasten und Seilfenster genau am Abschlepppunkt der Physik
  const [ty, tz] = WINCH.mount[key];
  b.box(0, ty, zf + tz - 0.07, 0.5, 0.15, 0.12, 0x262724); b.box(0, ty, zf + tz - 0.01, 0.2, 0.09, 0.03, 0xb9b5a6);
  // Unterboden zwischen den Rädern: genau die Fläche, die aufsitzt
  b.box(0, fb + 0.09, (zf + zr) / 2, s.track - s.W * 2 - 0.12, 0.18, s.wheelBase + 0.5, 0x33332f);
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const body = new THREE.Mesh(b.geo(), mat), gl = new THREE.Mesh(glass.geo(), new THREE.MeshPhongMaterial({ vertexColors: true, specular: 0x9aa4a6, shininess: 60 }));
  body.castShadow = gl.castShadow = true; grp.add(body, gl); scene.add(grp);

  // Rad: Reifen + Felge + Stollen
  const rim = new Build(), W = s.W, R = s.R;
  rim.disc('x', 0, 0, 0, R * 0.6, R * 0.6, W + 0.008, 14, key === 'starter' ? 0xb4b6b4 : 0xc9c4b2);
  for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2; for (const e of [-1, 1]) rim.disc('x', e * (W / 2 + 0.003), Math.cos(a) * R * 0.36, Math.sin(a) * R * 0.36, R * 0.13, R * 0.13, 0.014, 6, 0x34332f); }
  for (const e of [-1, 1]) rim.disc('x', e * (W / 2 + 0.01), 0, 0, R * 0.14, R * 0.14, 0.03, 8, 0x6d6d68);
  const tyres = new Map(), rg = rim.geo(), wheels = [];
  for (let i = 0; i < 4; i++) {
    const g = new THREE.Group(), spin = new THREE.Group(), tm = new THREE.MeshLambertMaterial({ vertexColors: true });
    const a = new THREE.Mesh(undefined, tm), r = new THREE.Mesh(rg, new THREE.MeshLambertMaterial({ vertexColors: true }));
    a.castShadow = true; spin.add(a, r); g.add(spin); g.rotation.order = 'YXZ'; grp.add(g); wheels.push({ g, spin, tyre: a, tm, rm: r.material });
  }
  /* Reifenprofil passend zur eingebauten Stufe (0 Straße, 0,5 All-Terrain, 1 Mud-Terrain) */
  const setTyre = tread => { if (!tyres.has(tread)) tyres.set(tread, tyreGeo(W, R, tread)); for (const w of wheels) w.tyre.geometry = tyres.get(tread); };
  setTyre(s.tread);
  // Achsrohre: zeigen die Verschränkung
  const axles = [0, 1].map(i => {
    const d = new Build().disc('x', 0, 0, 0, 0.045, 0.045, s.track - s.W, 8, 0x3b3a36); if (key === 'fourby') d.box(i ? 0 : 0.2, 0, 0, 0.26, 0.24, 0.24, 0x3b3a36);
    const a = new THREE.Mesh(d.geo(), mat); grp.add(a); return a;
  });
  return { grp, wheels, axles, setTyre, dirt: [0, 0, 0, 0] };
}
function tyreGeo(W, R, tread) {
  const t = new Build(), rough = tread > 0, lugs = tread === 1 ? 18 : rough ? 24 : 30, lh = tread === 1 ? 0.035 : rough ? 0.022 : 0.014;
  t.disc('x', 0, 0, 0, R - 0.012, R - 0.012, W * 0.8, 20, 0x2b2a27); t.disc('x', 0, 0, 0, R * 0.9, R * 0.9, W, 20, 0x242320);
  for (let i = 0; i < lugs; i++) for (const e of rough ? [-1, 1] : [0]) {
    const a = (i + (e > 0 ? 0.5 : 0)) / lugs * Math.PI * 2, l = (tread === 1 ? 0.07 : rough ? 0.045 : 0.03) / 2, w0 = rough ? W * 0.25 : W * 0.38, x = e * W * 0.27, c = Math.cos(a), n = Math.sin(a), r0 = R - 0.03, r1 = R - 0.02 + lh * 0.6;
    const P = (px, r, d) => [px, c * r - n * d, n * r + c * d];
    t.loft([r0, r1].map(r => [P(x - w0, r, -l), P(x + w0, r, -l), P(x + w0, r, l), P(x - w0, r, l)]), rough ? 0x35332e : 0x33322e);
  }
  return t.geo();
}

/* ---------- Schlammspritzer ---------- */
function makeSpray(scene) {
  const PN = 150, pPos = new Float32Array(PN * 3).fill(-50), pVel = new Float32Array(PN * 3), pLife = new Float32Array(PN);
  const pGeo = new THREE.BufferGeometry(); pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage));
  const pts = new THREE.Points(pGeo, new THREE.PointsMaterial({ color: 0x4a3a2a, size: 0.075 })); pts.frustumCulled = false; scene.add(pts);
  let pI = 0, pDebt = 0;
  return function spray(car, dt) {
    for (const w of car.wheels) {
      if (w.spray < 0.05) continue;
      pDebt += Math.min(w.spray, 6) * dt * 14;
      while (pDebt > 1) {
        pDebt--; const k = pI * 3, back = Math.sign(w.vs) || 1, e = Math.random();
        pPos[k] = w.wx + w.fx * back * car.spec.R * 0.7 + (Math.random() - 0.5) * 0.2; pPos[k + 1] = w.gy + 0.08; pPos[k + 2] = w.wz + w.fz * back * car.spec.R * 0.7 + (Math.random() - 0.5) * 0.2;
        const sp = Math.min(w.spray, 6) * (0.25 + e * 0.45);
        pVel[k] = w.fx * back * sp + (Math.random() - 0.5) * 0.9; pVel[k + 1] = 0.8 + sp * 0.75 * Math.random(); pVel[k + 2] = w.fz * back * sp + (Math.random() - 0.5) * 0.9;
        pLife[pI] = 1.4; pI = (pI + 1) % PN;
      }
    }
    for (let i = 0; i < PN; i++) {
      if (pLife[i] <= 0) continue; const k = i * 3; pLife[i] -= dt; pVel[k + 1] -= 9.8 * dt;
      pPos[k] += pVel[k] * dt; pPos[k + 1] += pVel[k + 1] * dt; pPos[k + 2] += pVel[k + 2] * dt;
      if (pLife[i] <= 0 || (pVel[k + 1] < 0 && pPos[k + 1] < car.surface(pPos[k], pPos[k + 2]))) { pLife[i] = 0; pPos[k + 1] = -50; }
    }
    pGeo.attributes.position.needsUpdate = true;
  }
}

/* ---------- Fahrzeugmodell an den Physikzustand angleichen ---------- */
const DIRT = rgb(0x9a7a56);
export function drawCar({ models, sun }, car, dt) {
  const M = models[car.key], s = car.spec;
  M.grp.position.set(...car.p); M.grp.quaternion.set(...car.q);
  car.wheels.forEach((w, i) => {
    const V = M.wheels[i]; V.g.position.set(w.ax, w.ay - w.len, w.az); V.g.rotation.y = w.steer; V.spin.rotation.x = w.rot % (Math.PI * 2);
    const roll = Math.abs(w.om * s.R);
    M.dirt[i] = clamp(M.dirt[i] + dt * (w.mud > 0.3 ? 0.25 * Math.min(roll, 3) : -0.03 * Math.min(roll, 4)), 0, 1);
    // Straßenreifen werden sichtbar zugeschmiert (Farbe hellt Richtung Schlammbraun auf)
    const c = Math.max(w.clog, M.dirt[i] * 0.7) * (s.tread ? 0.75 : 1);
    V.tm.color.setRGB(1 + c * 3.4, 1 + c * 2.0, 1 + c * 1.0); V.rm.color.setRGB(lerp(1, DIRT[0], c * 0.8), lerp(1, DIRT[1], c * 0.8), lerp(1, DIRT[2], c * 0.8));
  });
  for (let a = 0; a < 2; a++) {
    const l = car.wheels[a * 2], r = car.wheels[a * 2 + 1], yl = l.ay - l.len, yr = r.ay - r.len;
    M.axles[a].position.set(0, (yl + yr) / 2, l.az); M.axles[a].rotation.z = Math.atan2(yl - yr, s.track);
  }
  sun.target.position.set(car.p[0], car.p[1], car.p[2]); sun.position.set(car.p[0] + 7, car.p[1] + 13, car.p[2] - 6);
}
