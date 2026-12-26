/* =====================================================================
   Darstellung: Renderer, Licht, Gelände, Schlamm-Mesh, Kulisse,
   Fahrzeugmodelle, Schlammspritzer, Winden-Anker und Seil.
   ===================================================================== */
import { CARS, WINCH, clamp, lerp, smooth, rgb } from './config.js';
import { CELL, N, TILE, MUD_X0, MUD_Z0, hardHeight } from './mudpatch.js';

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
export const TEST_ANCHORS = [
  { type: 'post', name: 'Pfosten Einfahrt links', x: 5.7, z: 4.5 },
  { type: 'post', name: 'Pfosten Einfahrt rechts', x: -5.7, z: 4.5 },
  { type: 'tree', name: 'Baum Grube links', x: 5.9, z: 19 },
  { type: 'tree', name: 'Baum Grube rechts', x: -5.9, z: 19 },
  { type: 'post', name: 'Pfosten Ausfahrt links', x: 3.9, z: 27.5 },
  { type: 'post', name: 'Pfosten Ausfahrt rechts', x: -3.9, z: 27.5 },
  { type: 'post', name: 'Pfosten Hangmitte', x: 4.2, z: 41 },
  { type: 'tree', name: 'Baum Hangkante links', x: 4.4, z: 53 },
  { type: 'post', name: 'Pfosten Hangkante rechts', x: -3.6, z: 51 }
];
const ANCHOR_TYPES = { post: { h: 0.75, r: 0.17 }, tree: { h: 0.85, r: 0.26 } };
export function createAnchors(list) {
  return list.map(({ type = 'post', name = 'Anker', x, z, h = ANCHOR_TYPES[type].h, r = ANCHOR_TYPES[type].r, draw = true }) =>
    ({ type, name, x, y: hardHeight(x, z) + h, z, h, r, draw }));
}

/* Baut die komplette Szene. Reihenfolge ist wichtig: rnd() liefert eine feste Zahlenfolge. */
export function createWorld(mud, { anchors: anchorList = TEST_ANCHORS } = {}) {
  const SKY = 0xb4b6af;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY);
  scene.fog = new THREE.Fog(SKY, 26, 82);
  const camera = new THREE.PerspectiveCamera(46, 2, 0.1, 140);
  scene.add(new THREE.HemisphereLight(0xdfe4e6, 0x6b5d4a, 2.1));
  const sun = new THREE.DirectionalLight(0xfff0d6, 2.7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 40 });
  sun.shadow.normalBias = 0.04; sun.shadow.bias = -0.0006;
  sun.shadow.camera.updateProjectionMatrix?.();
  scene.add(sun, sun.target);

  const grain = makeGrain(), obstacles = [];
  addTerrain(scene, grain);
  addMud(scene, mud, grain);
  addScenery(scene, obstacles);
  const anchors = createAnchors(anchorList); addAnchors(scene, anchors, obstacles);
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

/* ---------- Gelände (unter den Kacheln abgesenkt, dort zeichnet MudPatch) ---------- */
const DRY = rgb(0x99907e), DRY2 = rgb(0x7f7766), GREENISH = rgb(0x7c7c60);
function dryColor(x, z, out) {
  const n = 0.5 + 0.28 * Math.sin(x * 0.55 + 1.7 * Math.sin(z * 0.23)) + 0.22 * Math.sin(z * 0.9 + x * 1.7);
  const g = smooth(6.5, 12, Math.abs(x)) * 0.85, track = 0.12 * (smooth(1.35, 1.0, Math.abs(Math.abs(x) - 0.75) + 0.75));
  for (let k = 0; k < 3; k++) out[k] = lerp(lerp(DRY[k], DRY2[k], clamp(n, 0, 1)), GREENISH[k], g) * (1 - track);
  return out;
}
function addTerrain(scene, grain) {
  const S = 0.64, nx = 76, nz = 150, X0 = -24.32, Z0 = -19.2, pos = [], nor = [], col = [], uv = [], idx = [], c = [0, 0, 0];
  const mx1 = MUD_X0 + TILE, mz1 = MUD_Z0 + 2 * TILE;
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const x = X0 + i * S, z = Z0 + j * S, inside = x > MUD_X0 + 0.1 && x < mx1 - 0.1 && z > MUD_Z0 + 0.1 && z < mz1 - 0.1;
    pos.push(x, hardHeight(x, z) - (inside ? 1.2 : 0), z);
    const e = 0.2, a = hardHeight(x - e, z) - hardHeight(x + e, z), b = hardHeight(x, z - e) - hardHeight(x, z + e), l = Math.hypot(a, 2 * e, b);
    nor.push(a / l, 2 * e / l, b / l); dryColor(x, z, c); col.push(...c); uv.push(x * UV, z * UV);
  }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b = a + nx + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  const g = new THREE.BufferGeometry();
  for (const [n, d, s] of [['position', pos, 3], ['normal', nor, 3], ['color', col, 3], ['uv', uv, 2]]) g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(d), s));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
  const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, map: grain }));
  mesh.receiveShadow = true; scene.add(mesh);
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
    p.mesh = new THREE.Mesh(g, mudMat); p.mesh.receiveShadow = true; p.mesh.frustumCulled = false; scene.add(p.mesh);
    p.H = new Float32Array((V + 2) * (V + 2));
  }
}

/* ---------- Kulisse: Bäume, Klötze, Messlatten ---------- */
function addScenery(scene, obstacles) {
  const b = new Build();
  const tree = (x, z, s) => {
    const y = hardHeight(x, z) - 0.1;
    b.disc('y', x, y + 0.7 * s, z, 0.15 * s, 0.11 * s, 1.5 * s, 6, 0x5d5142);
    const c = [0x5d6650, 0x667056, 0x596149][rnd() * 3 | 0];
    b.disc('y', x, y + 2.0 * s, z, 1.05 * s, 0.4 * s, 1.5 * s, 7, c); b.disc('y', x, y + 3.2 * s, z, 0.78 * s, 0.02, 1.7 * s, 7, c);
    obstacles.push({ x, z, r: 0.22 * s });
  };
  for (const [x, z, s] of [[9.5, -4, 1.1], [-10, 2, 1.3], [11, 9, 1.4], [-11.5, 14, 1], [10, 24, 1.1], [-9.5, 29, 1.35], [8, 38, 1.2], [-8.5, 43, 1], [9.5, 54, 1.4], [-7, 58, 1.2], [-14, -8, 1.5], [15, 1, 1.2], [16, 18, 1.5], [-17, 22, 1.4], [14.5, 33, 1], [-15, 36, 1.5], [15, 46, 1.3], [-14, 52, 1.2], [3, 68, 1.3], [-4, 66, 1]]) tree(x, z, s);
  for (const [x, z, sx, sy, sz, yaw] of [[4.6, -5, 1, 1, 1, 0.3], [-4.8, -2, 1.2, 0.8, 0.8, 0.8], [5.4, 1.5, 0.8, 0.5, 1.6, 0.1], [-5.2, 33, 1.4, 1, 1, 0.5], [5.2, 47, 1, 1.4, 1, 0.2], [-4.6, 54, 1.8, 0.6, 1, 1]]) {
    b.box(x, hardHeight(x, z) + sy / 2 - 0.08, z, sx, sy, sz, 0x9b9a93, yaw, 0.94); obstacles.push({ x, z, r: Math.max(sx, sz) * 0.52 });
  }
  // Messlatten am Grubenrand, 20-cm-Teilung
  for (const [x, z] of [[4.75, 8], [-4.75, 8], [4.75, 13], [-4.75, 13], [4.75, 17.5], [-4.75, 17.5]]) {
    const y = hardHeight(x, z); for (let k = 0; k < 5; k++) b.box(x, y + 0.1 + k * 0.2, z, 0.07, 0.2, 0.07, k % 2 ? 0xe8e4d8 : 0xb5532f);
  }
  const m = new THREE.Mesh(b.geo(), new THREE.MeshLambertMaterial({ vertexColors: true })); scene.add(m);
}

/* ---------- Anker: dicke Pfosten und Einzelbäume mit Gurt auf Angriffshöhe ---------- */
function addAnchors(scene, anchors, obstacles) {
  const b = new Build();
  for (const { type, x, y, z, h, r, draw } of anchors) {
    obstacles.push({ x, z, r });
    if (!draw) continue;
    const y0 = y - h;
    if (type === 'tree') {
      b.disc('y', x, y0 + 1.2, z, r * 1.15, r * 0.7, 2.8, 8, 0x54483a);
      b.disc('y', x, y0 + 3.2, z, 1.5, 0.75, 1.7, 8, 0x4f5b45); b.disc('y', x, y0 + 4.7, z, 1.15, 0.03, 2.0, 8, 0x566349);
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
  const active = ring(0xf0a43a, 0.85), next = ring(0xf1ecdf, 0.5);
  const mark = (m, a) => {
    m.visible = !!a; if (!a) return;
    m.position.set(a.x, a.y, a.z); m.quaternion.copy(camera.quaternion);
    m.scale.setScalar(Math.max(0.32, 0.022 * m.position.distanceTo(camera.position)));
  };
  let sag = 0, shown = null;
  return function drawRope(car, dt) {
    const w = car.winch, a = w.anchor;
    mark(active, a); mark(next, w.load > 0 ? null : w.next);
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
  const t = new Build(), rim = new Build(), W = s.W, R = s.R;
  t.disc('x', 0, 0, 0, R - 0.012, R - 0.012, W * 0.8, 20, 0x2b2a27); t.disc('x', 0, 0, 0, R * 0.9, R * 0.9, W, 20, 0x242320);
  const lugs = s.tread ? 18 : 30, lh = s.tread ? 0.035 : 0.014;
  for (let i = 0; i < lugs; i++) for (const e of s.tread ? [-1, 1] : [0]) {
    const a = (i + (e > 0 ? 0.5 : 0)) / lugs * Math.PI * 2, l = (s.tread ? 0.07 : 0.03) / 2, w0 = s.tread ? W * 0.25 : W * 0.38, x = e * W * 0.27, c = Math.cos(a), n = Math.sin(a), r0 = R - 0.03, r1 = R - 0.02 + lh * 0.6;
    const P = (px, r, d) => [px, c * r - n * d, n * r + c * d];
    t.loft([r0, r1].map(r => [P(x - w0, r, -l), P(x + w0, r, -l), P(x + w0, r, l), P(x - w0, r, l)]), s.tread ? 0x35332e : 0x33322e);
  }
  rim.disc('x', 0, 0, 0, R * 0.6, R * 0.6, W + 0.008, 14, key === 'starter' ? 0xb4b6b4 : 0xc9c4b2);
  for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2; for (const e of [-1, 1]) rim.disc('x', e * (W / 2 + 0.003), Math.cos(a) * R * 0.36, Math.sin(a) * R * 0.36, R * 0.13, R * 0.13, 0.014, 6, 0x34332f); }
  for (const e of [-1, 1]) rim.disc('x', e * (W / 2 + 0.01), 0, 0, R * 0.14, R * 0.14, 0.03, 8, 0x6d6d68);
  const tg = t.geo(), rg = rim.geo(), wheels = [];
  for (let i = 0; i < 4; i++) {
    const g = new THREE.Group(), spin = new THREE.Group(), tm = new THREE.MeshLambertMaterial({ vertexColors: true });
    const a = new THREE.Mesh(tg, tm), r = new THREE.Mesh(rg, new THREE.MeshLambertMaterial({ vertexColors: true }));
    a.castShadow = true; spin.add(a, r); g.add(spin); g.rotation.order = 'YXZ'; grp.add(g); wheels.push({ g, spin, tm, rm: r.material });
  }
  // Achsrohre: zeigen die Verschränkung
  const axles = [0, 1].map(i => {
    const d = new Build().disc('x', 0, 0, 0, 0.045, 0.045, s.track - s.W, 8, 0x3b3a36); if (s.tread) d.box(i ? 0 : 0.2, 0, 0, 0.26, 0.24, 0.24, 0x3b3a36);
    const a = new THREE.Mesh(d.geo(), mat); grp.add(a); return a;
  });
  return { grp, wheels, axles, dirt: [0, 0, 0, 0] };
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
