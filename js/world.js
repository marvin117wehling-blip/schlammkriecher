/* =====================================================================
   Darstellung: Renderer, Gelände, Schlamm-Mesh, Kulisse, Fahrzeugmodelle, Winden-Anker und Seil.
   Texturen: textures.js, Himmel und Licht: sky.js, Bodenshader: ground.js, Matsch am Auto: dirt.js, Partikel: effects.js.
   ===================================================================== */
import { CARS, WINCH, clamp, lerp, smooth, rgb } from './config.js';
import { CELL, N, MUD_X0, MUD_Z0, EDGE, prepareLook } from './mudpatch.js';
import { createEffects, tailpipe } from './effects.js';
import { createTextures, GAIN } from './textures.js';
import { createSky, tuneShadows } from './sky.js';
import { createGround } from './ground.js';
import { Dirt, dirty, dirtUniforms } from './dirt.js';
import { hardHeight, groundHeight, pitDepth, hollow, twist, slabShape, pathX, pathSlope, edgeL, edgeR, trailDist, at, ROOTS, BANK_ROOTS, SLABS, SCENERY, HUT, PILE, SIGN, GOAL, GATE, CHECKPOINTS, trackObstacles } from './track.js';

/* Three.js wird dynamisch geladen: Import-Map zuerst, Ersatz-CDN danach (auch für
   Browser ohne Import-Map). Muss fertig sein, bevor createWorld() läuft. */
let THREE;
export async function loadThree() {
  THREE = await import('three').catch(() => import('https://cdnjs.cloudflare.com/ajax/libs/three.js/0.170.0/three.module.min.js'));
}

export function createRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.3;
  tuneShadows(THREE);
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

/* Baut die komplette Szene. boot = Dauer der Texturen und der gebackenen Umgebung in ms. */
export function createWorld(mud, renderer, { anchors: anchorList = [] } = {}) {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(46, 2, 0.1, 86);
  const tex = createTextures(THREE, renderer), t0 = performance.now(), sky = createSky(THREE, scene, renderer, tex), boot = { textures: tex.ms, sky: performance.now() - t0 }, t1 = performance.now();
  const obstacles = trackObstacles(), ground = createGround(THREE, tex, sky.glossy), mats = sceneryMaterials(tex);
  const land = addTerrain(scene, mud, ground), pits = addMud(scene, mud, ground), wood = addScenery(scene, mats);
  const anchors = createAnchors(anchorList); obstacles.push(...anchorObstacles(anchors)); addAnchors(scene, anchors, mats, wood);
  const models = { starter: makeCar(scene, 'starter', tex, sky.glossy), fourby: makeCar(scene, 'fourby', tex, sky.glossy) }, effects = createEffects(THREE, scene);
  /* Stufe 0 hoch, 1 mittel, 2 niedrig. Wird nur beim Wechsel gerufen, danach übersetzt Three.js die betroffenen Shader neu. */
  function setLevel(level) {
    const cast = sky.setLevel(level), low = level > 1;
    renderer.shadowMap.type = low ? THREE.BasicShadowMap : THREE.PCFShadowMap;
    for (const m of wood) m.castShadow = cast > 0;
    land.setLevel(low); for (const m of land.meshes) m.castShadow = cast > 1;
    pits.setLevel(low, cast > 0); tex.setLevel(level); effects.setLevel(level); for (const k in models) models[k].setLevel(low);
    scene.traverse(o => { if (o.material) o.material.needsUpdate = true; });
  }
  setLevel(0); boot.scene = performance.now() - t1;
  return { scene, camera, sky, sun: sky.sun, obstacles, anchors, models, effects, tex, boot, setLevel, shade: makeContact(scene, tex), rope: makeRope(scene, camera) };
}

/* ---------- Geometrie-Helfer ---------- */
const AXIS = { x: 0, y: 1, z: 2 };
/* Sammelt konvexe Low-Poly-Körper in EINE Geometrie (wenige Draw Calls).
   Jede Fläche bekommt gleich Texturkoordinaten in Metern × scale: Kastenprojektion oder, nach round(), um einen Zylinder gewickelt.
   grain = Achse, entlang der die Maserung (v) läuft. */
class Build {
  constructor(scale = 1) { this.pos = []; this.nor = []; this.col = []; this.uv = []; this.scale = scale; this.grain = 1; this.wrap = null; }
  /* Um Achse axis durch (cx, cz) wickeln, n Wiederholungen je Umfang */
  round(axis, a, b, n) { this.wrap = { g: AXIS[axis], a, b, n }; this.grain = AXIS[axis]; return this; }
  flat(grain = 1) { this.wrap = null; this.grain = grain; return this; }
  _uv(ps, n) {
    const g = this.grain, w = this.wrap, k = this.scale, ax = Math.abs(n[0]), ay = Math.abs(n[1]), az = Math.abs(n[2]);
    if (w && Math.abs(n[g]) < 0.92) {
      const i = g === 0 ? 1 : 0, j = g === 2 ? 1 : 2; let ref = null;
      for (const p of ps) { let u = Math.atan2(p[j] - w.b, p[i] - w.a) / (2 * Math.PI); if (ref === null) ref = u; else u -= Math.round(u - ref); this.uv.push(u * w.n, p[g] * k); }
      return;
    }
    const m = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2; let u = (m + 1) % 3, v = (m + 2) % 3; if (u === g || (v !== g && v < u)) { const t = u; u = v; v = t; }
    for (const p of ps) this.uv.push(p[u] * k, p[v] * k);
  }
  tri(a, b, c, col, o) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n); if (l < 1e-9) return;
    const out = n[0] * (a[0] - o[0]) + n[1] * (a[1] - o[1]) + n[2] * (a[2] - o[2]) >= 0;
    const f = (out ? 1 : -1) / l, ps = out ? [a, b, c] : [a, c, b]; n = [n[0] * f, n[1] * f, n[2] * f];
    for (const p of ps) { this.pos.push(...p); this.nor.push(...n); this.col.push(...col); }
    this._uv(ps, n);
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
    this.flat(sx >= sy && sx >= sz ? 0 : sy >= sz ? 1 : 2);
    return this.loft([ring(-1, 1), ring(1, taper)], hex);
  }
  disc(axis, x, y, z, r0, r1, len, seg, hex) {
    const ring = (r, d) => Array.from({ length: seg }, (_, i) => { const a = i / seg * Math.PI * 2, c = Math.cos(a) * r, s = Math.sin(a) * r; return axis === 'x' ? [x + d, y + c, z + s] : [x + c, y + d, z + s]; });
    const n = Math.max(1, Math.round(Math.max(r0, r1) * 6.283 * this.scale)); if (axis === 'x') this.round('x', y, z, n); else this.round('y', x, z, n);
    return this.loft([ring(r0, -len / 2), ring(r1, len / 2)], hex);
  }
  /* Andere Baugruppe gedreht oder verschoben übernehmen: f bildet Punkte ab, Richtungen ohne Verschiebung */
  add(o, f) {
    const z = f([0, 0, 0]);
    for (let i = 0; i < o.pos.length; i += 3) { const n = f([o.nor[i], o.nor[i + 1], o.nor[i + 2]]); this.pos.push(...f([o.pos[i], o.pos[i + 1], o.pos[i + 2]])); this.nor.push(n[0] - z[0], n[1] - z[1], n[2] - z[2]); }
    this.col.push(...o.col); this.uv.push(...o.uv); return this;
  }
  /* crease = Kosinus des Winkels, bis zu dem benachbarte Flächen ineinander übergehen (ohne Angabe bleiben alle Kanten hart) */
  geo(crease = 1) {
    const g = new THREE.BufferGeometry();
    for (const [name, d, n] of [['position', this.pos, 3], ['normal', crease < 1 ? smoothNormals(this.pos, this.nor, crease) : this.nor, 3], ['color', this.col, 3], ['uv', this.uv, 2]]) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(d), n));
    return g;
  }
}
/* Mittelt die Flächennormalen aller Dreiecke an einem Punkt, soweit sie höchstens um crease auseinanderliegen. Gewicht = Fläche. */
function smoothNormals(pos, nor, crease) {
  const at = new Map(), out = new Float32Array(nor.length), area = new Float32Array(pos.length / 9);
  for (let i = 0; i < pos.length; i += 3) {
    if (i % 9 === 0) { const u = [pos[i + 3] - pos[i], pos[i + 4] - pos[i + 1], pos[i + 5] - pos[i + 2]], v = [pos[i + 6] - pos[i], pos[i + 7] - pos[i + 1], pos[i + 8] - pos[i + 2]]; area[i / 9] = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]); }
    const k = Math.round(pos[i] * 2000) + ',' + Math.round(pos[i + 1] * 2000) + ',' + Math.round(pos[i + 2] * 2000), l = at.get(k); if (l) l.push(i); else at.set(k, [i]);
  }
  for (const list of at.values()) for (const i of list) {
    let x = 0, y = 0, z = 0;
    for (const j of list) if (nor[i] * nor[j] + nor[i + 1] * nor[j + 1] + nor[i + 2] * nor[j + 2] > crease) { const w = area[j / 9 | 0]; x += nor[j] * w; y += nor[j + 1] * w; z += nor[j + 2] * w; }
    const l = Math.hypot(x, y, z) || 1; out[i] = x / l; out[i + 1] = y / l; out[i + 2] = z / l;
  }
  return out;
}

/* ---------- Materialien der Kulisse. bumpScale ist die Tiefe des Reliefs in Metern ---------- */
function sceneryMaterials(tex) {
  const std = (t, bump) => { const m = new THREE.MeshStandardMaterial({ vertexColors: true, map: t.color, bumpMap: t.detail, bumpScale: bump, roughnessMap: t.detail }); m.color.setScalar(GAIN); return m; };
  const leaf = new THREE.MeshLambertMaterial({ vertexColors: true, map: tex.leaf.color }); leaf.color.setScalar(GAIN);
  return { bark: std(tex.bark, 0.03), wood: std(tex.wood, 0.008), rock: std(tex.rock, 0.06), leaf };
}

/* ---------- Gelände: Streifen quer zum Weg, einzeln ausblendbar.
   Unter den Schlammkacheln abgesenkt, dort zeichnet MudPatch. ---------- */
const DRY = rgb(0x7d6c57), DRY2 = rgb(0x625443), GRASS = rgb(0x515038), FLOOR = rgb(0x433b2c);
const CREST = rgb(0x8f7f66), BANK = rgb(0x73604a), WET = rgb(0x3d3127);       // Steilpassagen: heller Kamm, lehmige Böschung, feuchter Rillenboden
/* out: Farbe (linear) und an vierter Stelle der Anteil Waldboden für die Textur */
function dryColor(x, z, out) {
  const n = clamp(0.5 + 0.28 * Math.sin(x * 0.55 + 1.7 * Math.sin(z * 0.23)) + 0.22 * Math.sin(z * 0.9 + x * 1.7), 0, 1);
  // Weg und Ausweichspur erdig, dazwischen Gras, am Rand Waldboden
  const d = trailDist(x, z) + 0.35 * Math.sin(x * 0.9 + z * 1.1);
  const g = smooth(1.5, 2.9, d), f = smooth(0, 5, Math.max(x - edgeL(z), edgeR(z) - x)) * 0.8, rut = 0.16 * (1 - smooth(0.25, 0.6, Math.abs(Math.min(d, 3) - 0.8)));
  for (let k = 0; k < 3; k++) out[k] = lerp(lerp(lerp(DRY[k], DRY2[k], n), GRASS[k] * (0.85 + 0.3 * n), g), FLOOR[k] * (0.85 + 0.3 * n), f) * (1 - rut);
  const steep = hollow(z) + twist(z);
  if (steep > 0) {                                           // Rillen, Kamm und Böschung deutlich voneinander absetzen
    const off = Math.max(x - edgeL(z), edgeR(z) - x), wall = smooth(-0.1, 0.5, off) * (1 - smooth(1.8, 3.4, off)), cut = smooth(0.03, 0.2, pitDepth(x, z));
    for (let k = 0; k < 3; k++) out[k] = lerp(lerp(lerp(out[k], CREST[k] * (0.82 + 0.3 * n), steep * 0.85 * (1 - smooth(0, 0.6, off))), BANK[k] * (0.8 + 0.35 * n), steep * wall), WET[k], cut);
    out[3] = Math.max(g, f) * (1 - steep * (1 - smooth(1.4, 3.2, off)));
  } else out[3] = Math.max(g, f);
  return out;
}
function addTerrain(scene, mud, ground) {
  const S = CELL * EDGE, NX = 100, NZ = 32, Z0 = MUD_Z0 - 60 * S, STRIPS = Math.ceil((GOAL.z + 50 - Z0) / (NZ * S)), c = [0, 0, 0, 0], meshes = [], mats = [ground.ground({}), ground.ground({ plain: true })];
  const idx = new Uint16Array(NX * NZ * 6); let q = 0;
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) { const a = j * (NX + 1) + i, b = a + NX + 1; idx.set([a, b, a + 1, a + 1, b, b + 1], q); q += 6; }
  const index = new THREE.BufferAttribute(idx, 1), V = (NX + 1) * (NZ + 1), e = CELL, n = 0.1;
  for (let s = 0; s < STRIPS; s++) {
    const pos = new Float32Array(V * 3), nor = new Float32Array(V * 3), col = new Float32Array(V * 3), splat = new Float32Array(V);
    const zs = Z0 + s * NZ * S, xs = MUD_X0 + Math.round((pathX(zs + NZ * S / 2) - NX * S / 2 - MUD_X0) / S) * S; let k = 0;
    for (let j = 0; j <= NZ; j++) for (let i = 0; i <= NX; i++, k++) {
      const x = xs + i * S, z = zs + j * S;
      const low = mud.inside(x - n, z - n) && mud.inside(x + n, z + n) && mud.inside(x - n, z + n) && mud.inside(x + n, z - n);
      pos[k * 3] = x; pos[k * 3 + 1] = groundHeight(x, z) - (low ? 1.2 : 0); pos[k * 3 + 2] = z;
      const a = groundHeight(x - e, z) - groundHeight(x + e, z), b = groundHeight(x, z - e) - groundHeight(x, z + e), l = Math.hypot(a, 2 * e, b);
      nor[k * 3] = a / l; nor[k * 3 + 1] = 2 * e / l; nor[k * 3 + 2] = b / l;
      dryColor(x, z, c); col[k * 3] = c[0]; col[k * 3 + 1] = c[1]; col[k * 3 + 2] = c[2]; splat[k] = c[3];
    }
    const g = new THREE.BufferGeometry();
    for (const [name, d, size] of [['position', pos, 3], ['normal', nor, 3], ['color', col, 3], ['splat', splat, 1]]) g.setAttribute(name, new THREE.BufferAttribute(d, size));
    g.setIndex(index);
    const mesh = new THREE.Mesh(g, mats[0]); mesh.receiveShadow = true; scene.add(mesh); meshes.push(mesh);
  }
  return { meshes, setLevel(low) { for (const m of meshes) m.material = mats[low ? 1 : 0]; } };
}

/* ---------- Schlamm-Mesh: Höhen, Farben und Nässekarte schreibt refreshPatch() in mudpatch.js ---------- */
function addMud(scene, mud, ground) {
  const V = N + 1, c = [0, 0, 0, 0], q0 = [0, 0, 0, 0], sum = [0, 0, 0, 0], pits = [];
  for (const p of mud.tiles) {
    const g = new THREE.BufferGeometry(), pos = new Float32Array(V * V * 3), uv = new Float32Array(V * V * 2), splat = new Float32Array(V * V), idx = new Uint16Array(N * N * 6), widx = [];
    p.dry = new Float32Array(V * V * 3); prepareLook(mud, p);
    let q = 0;
    for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
      const k = j * V + i, x = p.x0 + i * CELL, z = p.z0 + j * CELL;
      pos[k * 3] = x; pos[k * 3 + 2] = z; uv[k * 2] = (0.5 + (N - 1) * i / N) / N; uv[k * 2 + 1] = (0.5 + (N - 1) * j / N) / N;   // Punkt 0 und 64 liegen genau auf den Randtexeln
      dryColor(x, z, c);
      // Zum offenen Rand hin auf die gröbere Farbgebung des Geländes überblenden, sonst zeichnet sich die Kachel ab
      const d = Math.min(p.open[0] ? i : 99, p.open[1] ? N - i : 99, p.open[2] ? j : 99, p.open[3] ? N - j : 99), f = smooth(0, 10, d);
      if (f < 1) {
        const a = Math.min(N - EDGE, i - i % EDGE), b = Math.min(N - EDGE, j - j % EDGE), u = (i - a) / EDGE, v = (j - b) / EDGE; sum.fill(0);
        for (const [e, h, w] of [[0, 0, (1 - u) * (1 - v)], [1, 0, u * (1 - v)], [0, 1, (1 - u) * v], [1, 1, u * v]]) if (w > 0) { dryColor(p.x0 + (a + e * EDGE) * CELL, p.z0 + (b + h * EDGE) * CELL, q0); for (let n = 0; n < 4; n++) sum[n] += w * q0[n]; }
        for (let n = 0; n < 4; n++) c[n] = lerp(sum[n], c[n], f);
      }
      p.dry[k * 3] = c[0]; p.dry[k * 3 + 1] = c[1]; p.dry[k * 3 + 2] = c[2]; splat[k] = c[3];
      if (i < N && j < N) {
        idx.set([k, k + V, k + 1, k + 1, k + V, k + V + 1], q); q += 6;
        const a = p.tx * N + i, b = p.tz * N + j; if (Math.max(mud.get0(a, b), mud.get0(a + 1, b), mud.get0(a, b + 1), mud.get0(a + 1, b + 1)) > 0.03) widx.push(k, k + V, k + 1, k + 1, k + V, k + V + 1);
      }
    }
    for (const [n, a, s] of [['position', pos, 3], ['normal', new Float32Array(V * V * 3), 3], ['color', new Float32Array(V * V * 4), 4]]) g.setAttribute(n, new THREE.BufferAttribute(a, s).setUsage(THREE.DynamicDrawUsage));
    const cell = new THREE.BufferAttribute(uv, 2); g.setAttribute('uv', cell); g.setAttribute('splat', new THREE.BufferAttribute(splat, 1)); g.setIndex(new THREE.BufferAttribute(idx, 1));
    const wet = p.wetMap = new THREE.DataTexture(p.wet, N, N, THREE.RGBAFormat); wet.magFilter = wet.minFilter = THREE.LinearFilter; wet.generateMipmaps = false; wet.colorSpace = THREE.NoColorSpace; wet.needsUpdate = true;
    p.mesh = new THREE.Mesh(g); p.mesh.receiveShadow = true; scene.add(p.mesh);
    // feste Hülle, damit entfernte Kacheln nicht gezeichnet werden (Höhen ändern sich nur um Dezimeter). Am Hang zählt der Höhenunterschied mit.
    let lo = 1e9, hi = -1e9; for (const h of p.hard) { if (h < lo) lo = h; if (h > hi) hi = h; }
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(p.x0 + N * CELL / 2, (lo + hi) / 2, p.z0 + N * CELL / 2), Math.hypot(N * CELL * 0.72, (hi - lo) / 2) + 0.8);
    // Wasserfläche: feste Geometrie auf der Höhe, bis zu der Wasser stehen kann
    const wg = new THREE.BufferGeometry(), wp = new Float32Array(V * V * 3), wn = new Float32Array(V * V * 3);
    for (let k = 0; k < V * V; k++) { wp[k * 3] = pos[k * 3]; wp[k * 3 + 1] = p.level[k]; wp[k * 3 + 2] = pos[k * 3 + 2]; wn[k * 3 + 1] = 1; }
    wg.setAttribute('position', new THREE.BufferAttribute(wp, 3)); wg.setAttribute('normal', new THREE.BufferAttribute(wn, 3)); wg.setAttribute('uv', cell); wg.setIndex(widx); wg.boundingSphere = g.boundingSphere;
    const pool = new THREE.Mesh(wg, ground.water(wet)); pool.receiveShadow = true; pool.renderOrder = 1; scene.add(pool);
    pits.push({ mesh: p.mesh, pool, mats: [ground.ground({ wet }), ground.ground({ wet, plain: true })] });
  }
  return { setLevel(low, cast) { for (const o of pits) { o.mesh.material = o.mats[low ? 1 : 0]; o.mesh.castShadow = cast; o.pool.visible = !low; } } };
}

/* ---------- Kulisse: alles Mehrfache per InstancedMesh, in Abschnitten von 40 m ausblendbar ---------- */
function blob(b, y, sx, sy, sz, hex, seg, seed) {            // unregelmäßiger Klumpen
  const ring = (r, h, k) => Array.from({ length: seg }, (_, i) => { const a = (i + k * 0.4) / seg * Math.PI * 2, q = r * (1 + 0.13 * Math.sin(i * 2.4 + k * 1.9 + seed) + 0.07 * Math.sin(i * 4.1 - k * 2.7)); return [Math.cos(a) * q * sx, y + (h + 0.05 * Math.sin(i * 3.3 + k + seed)) * sy, Math.sin(a) * q * sz]; });
  b.round('y', 0, 0, Math.max(2, Math.round(4 * sx * b.scale)));
  return b.loft([ring(0.92, -0.35, 0), ring(1, 0.12, 1), ring(0.93, 0.45, 2), ring(0.68, 0.79, 3), ring(0.3, 1, 4)], hex);
}
/* Ein Astkranz: gezackter, hängender Kegel mit dunkler Unterseite */
function branches(b, y, r, h, seed, hex, dark) {
  const n = 18, top = rgb(hex), low = rgb(dark), tip = [0, y + h, 0], ring = [];
  for (let i = 0; i < n; i++) { const a = (i + 0.35 * Math.sin(i * 2.7 + seed)) / n * Math.PI * 2, q = r * (i % 2 ? 0.66 : 0.92 + 0.12 * Math.sin(i * 1.9 + seed * 3)); ring.push([Math.cos(a) * q, y + (i % 2 ? 0.16 : -0.05 + 0.07 * Math.sin(i * 3.1 + seed)) * r, Math.sin(a) * q]); }
  b.round('y', 0, 0, Math.max(2, Math.round(r * 3)));
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; b.tri(ring[i], ring[j], tip, top, [0, y - h, 0]); b.tri(ring[i], ring[j], [0, y + 0.3 * r, 0], low, [0, y + h, 0]); }
}
/* Zweige statt Kegelflächen: Normalen zeigen vom Stamm weg nach oben, dadurch rundet sich das Licht weich */
function leafGeo(b, lift) {
  const g = b.geo(), P = g.attributes.position.array, M = g.attributes.normal.array;
  for (let i = 0; i < P.length; i += 3) { const down = M[i + 1] < -0.2, l = Math.hypot(P[i], P[i + 2]) || 1, x = P[i] / l, z = P[i + 2] / l, y = down ? -0.6 : lift, k = 1 / Math.hypot(1, y); M[i] = x * k; M[i + 1] = y * k; M[i + 2] = z * k; }
  return g;
}
/* Je Material eine Geometrie: [Material, Bauanleitung, Kantenglättung] */
const MODELS = {
  pine: [['bark', b => { b.disc('y', 0, 2.1, 0, 0.21, 0.12, 4.6, 8, 0x5e5247); }], ['leaf', b => { branches(b, 4.0, 1.4, 1.5, 1, 0x4c5634, 0x242a1a); branches(b, 4.7, 1.12, 1.35, 2, 0x525c38, 0x2a301d); branches(b, 5.4, 0.8, 1.2, 3, 0x59633c, 0x2f3520); }]],
  spruce: [['bark', b => { b.disc('y', 0, 0.8, 0, 0.2, 0.13, 2, 6, 0x4d443a); }], ['leaf', b => { branches(b, 1.05, 1.45, 1.7, 4, 0x363f28, 0x1a2014); branches(b, 1.95, 1.2, 1.6, 5, 0x3c462c, 0x1e2416); branches(b, 2.85, 0.95, 1.5, 6, 0x424c30, 0x222919); branches(b, 3.75, 0.7, 1.3, 7, 0x485234, 0x262d1c); branches(b, 4.5, 0.44, 1.15, 8, 0x4f5938, 0x2a311e); }]],
  bush: [['leaf', b => { branches(b, 0.1, 0.72, 0.5, 1, 0x434a2c, 0x1d2215); branches(b, 0.26, 0.6, 0.46, 5, 0x4c5432, 0x232919); branches(b, 0.42, 0.4, 0.38, 9, 0x565e39, 0x2a301d); }]],
  stump: [['bark', b => { b.disc('y', 0, 0.12, 0, 0.36, 0.28, 0.66, 10, 0x5c4938); }], ['wood', b => { b.disc('y', 0, 0.455, 0, 0.27, 0.26, 0.02, 10, 0xa98d66); }]],
  rock: [['rock', b => { blob(b, 0.02, 0.95, 1, 0.9, 0x7d786c, 11, 2); }]]
};
const SCALE = { bark: 0.8, leaf: 0.9, rock: 0.55, wood: 1.1 };   // Kacheln je Meter
/* place(i, m) setzt die Matrix des i-ten Eintrags */
function instance(scene, geo, mat, list, place, cast, shadow = false) {
  const zones = new Map(), m = new THREE.Matrix4(), col = new THREE.Color();
  for (const o of list) { const k = Math.floor(o.z / 40); if (!zones.has(k)) zones.set(k, []); zones.get(k).push(o); }
  for (const zone of zones.values()) {
    const im = new THREE.InstancedMesh(geo, mat, zone.length);
    zone.forEach((o, i) => { place(o, m); im.setMatrixAt(i, m); im.setColorAt(i, col.setScalar(o.tint || 1)); });
    im.receiveShadow = shadow; im.computeBoundingSphere(); scene.add(im); if (cast) cast.push(im);
  }
}
/* Liefert die Liste aller Körper, die einen Schatten werfen dürfen (siehe setLevel) */
function addScenery(scene, mats) {
  const cast = [], P = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), T = new THREE.Vector3();
  for (const kind in MODELS) {
    for (const [mat, make] of MODELS[kind]) {
      const b = new Build(SCALE[mat]); make(b);
      instance(scene, mat === 'leaf' ? leafGeo(b, kind === 'bush' ? 1.1 : 0.75) : b.geo(0.6), mats[mat], SCENERY[kind], (o, m) => m.compose(P.set(o.x, hardHeight(o.x, o.z), o.z), Q.setFromAxisAngle(UP, o.yaw), S.setScalar(o.s)), cast, mat !== 'leaf');
    }
  }
  // Wurzeln: Oberkante liegt genau auf dem Höcker der Physik, Enden tauchen in den Boden
  const rb = new Build(3).round('x', 0, 0, 1), ring = (x, r) => Array.from({ length: 7 }, (_, i) => { const a = i / 7 * Math.PI * 2; return [x, Math.sin(a) * r, Math.cos(a) * r + 0.05 * Math.sin(x * 9)]; });
  rb.loft([ring(-0.5, 0.5), ring(-0.3, 0.9), ring(-0.1, 1), ring(0.12, 0.92), ring(0.32, 1), ring(0.5, 0.5)], 0x5e4835);
  instance(scene, rb.geo(0.3), mats.bark, [...ROOTS, ...BANK_ROOTS], (o, m) => {
    const l = o.len / 2, ax = o.x - o.c * l, az = o.z - o.s * l, bx = o.x + o.c * l, bz = o.z + o.s * l, ya = groundHeight(ax, az), yb = groundHeight(bx, bz);
    T.set(bx - ax, yb - ya, bz - az); const len = T.length(); Q.setFromUnitVectors(P.set(1, 0, 0), T.normalize());
    m.compose(P.set(o.x, groundHeight(o.x, o.z) + o.h - 0.13, o.z), Q, S.set(len, 0.13, 0.17));
  }, cast, true);
  // Überfahrbare Steine und Felsplatten: gleiche Form wie bumpHeight()
  for (const flat of [false, true]) {
    const sb = new Build(0.6).flat(1), dome = t => Array.from({ length: 9 }, (_, i) => { const a = i / 9 * Math.PI * 2; return [Math.cos(a) * t, slabShape(t, flat) - (t > 0.95 ? 0.25 : 0), Math.sin(a) * t]; });
    sb.loft([dome(1), dome(0.8), dome(0.55), dome(0.3), dome(0.12)], flat ? 0x8b8578 : 0x857f72);
    instance(scene, sb.geo(0.6), mats.rock, SLABS.filter(o => o.flat === flat), (o, m) => m.compose(P.set(o.x, groundHeight(o.x, o.z), o.z), Q.setFromAxisAngle(UP, o.x * 3), S.set(o.r, o.h, o.r)), null, true);
  }
  addLandmarks(scene, mats, cast);
  return cast;
}

/* ---------- Einzelstücke: Wegweiser, Checkpoint-Pfosten, Zielbogen, Forsthütte, Holzstapel ---------- */
function addLandmarks(scene, mats, cast) {
  const solid = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; scene.add(m); cast.push(m); return m; };
  const b = new Build(SCALE.wood), WOOD = 0x7a5c3c, DARK = 0x5a4430, CUT = 0xb8955f, AMBER = 0xd99a3a;
  for (const c of CHECKPOINTS) for (const e of [-1, 1]) {
    const x = at(c.z, e * 3.1), y = groundHeight(x, c.z);
    b.disc('y', x, y + 0.45, c.z, 0.08, 0.07, 1.3, 7, WOOD); b.disc('y', x, y + 0.92, c.z, 0.088, 0.086, 0.14, 7, AMBER);
  }
  const gy = groundHeight(GOAL.x, GOAL.z);
  for (const e of [-1, 1]) b.disc('y', GOAL.x + e * GATE, gy + 1.45, GOAL.z, 0.13, 0.11, 3.3, 8, WOOD);
  b.box(GOAL.x, gy + 3.05, GOAL.z, GATE * 2 + 0.7, 0.2, 0.2, DARK); b.box(GOAL.x, gy + 2.72, GOAL.z, 1.5, 0.34, 0.06, AMBER);
  // Wegweiser: Pfosten und Brett mit Spitze zum Forstweg
  const sy = groundHeight(SIGN.x, SIGN.z); b.disc('y', SIGN.x, sy + 1, SIGN.z, 0.09, 0.08, 2.3, 7, DARK);
  b.flat(0).loft([-0.045, 0.045].map(d => [[SIGN.x + 0.9, sy + 1.45, SIGN.z - 0.12 + d], [SIGN.x + 0.9, sy + 1.95, SIGN.z - 0.12 + d], [SIGN.x - 0.9, sy + 1.95, SIGN.z - 0.12 + d], [SIGN.x - 1.2, sy + 1.7, SIGN.z - 0.12 + d], [SIGN.x - 0.9, sy + 1.45, SIGN.z - 0.12 + d]]), CUT);
  solid(b.geo(0.6), mats.wood);
  const text = document.createElement('canvas'); text.width = 256; text.height = 64;
  const g = text.getContext('2d'); g.fillStyle = '#3a2a1a'; g.font = '700 44px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('Forsthütte', 128, 34, 246);
  const tex = new THREE.CanvasTexture(text); tex.colorSpace = THREE.SRGBColorSpace;
  const label = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 0.42), new THREE.MeshLambertMaterial({ map: tex, transparent: true }));
  label.position.set(SIGN.x, sy + 1.7, SIGN.z - 0.17); label.rotation.y = Math.PI; scene.add(label);

  const place = (build, mat, o) => { const h = solid(build.geo(0.6), mat); h.position.set(o.x, Math.min(groundHeight(o.x - 1.5, o.z), groundHeight(o.x + 1.5, o.z)), o.z); h.rotation.y = o.yaw; };
  const hut = new Build(SCALE.wood), stone = new Build(SCALE.rock).box(0, 0.05, 0, 4.4, 0.5, 3.4, 0x79746a).box(1.2, 3.5, 0.6, 0.45, 1.1, 0.45, 0x77736a);
  for (let k = 0; k < 7; k++) hut.box(0, 0.44 + k * 0.3, 0, k % 2 ? 4.1 : 4, 0.29, k % 2 ? 3 : 3.1, k % 2 ? 0x7c5c3b : 0x6f5134);
  hut.flat(0).loft([-2, 2].map(x => [[x, 2.35, -1.5], [x, 3.6, 0], [x, 2.35, 1.5]]), 0x745638);
  hut.flat(2); for (const e of [-1, 1]) hut.loft([-2.4, 2.4].map(x => [[x, 3.72, 0], [x, 3.58, 0], [x, 2.05, e * 1.95], [x, 2.2, e * 2.0]]), 0x5b4a3c);
  hut.box(-0.7, 1.15, -1.56, 0.85, 1.75, 0.08, 0x3f3022); hut.box(0.95, 1.4, -1.56, 0.95, 0.75, 0.08, 0xd9c58e); hut.box(0.95, 1.4, -1.61, 0.06, 0.75, 0.05, 0x3f3022);
  place(hut, mats.wood, HUT); place(stone, mats.rock, HUT);
  const pile = new Build(SCALE.bark), cuts = new Build(SCALE.wood);
  for (let r = 0; r < 4; r++) for (let k = 0; k < 5 - r; k++) { const y = 0.18 + r * 0.27, z = (k - (4 - r) / 2) * 0.32; pile.disc('x', 0, y, z, 0.16, 0.16, 2.5, 9, 0x665040); for (const e of [-1, 1]) cuts.disc('x', e * 1.255, y, z, 0.13, 0.13, 0.02, 9, CUT); }
  place(pile, mats.bark, PILE); place(cuts, mats.wood, PILE);
}

/* ---------- Anker: dicke Pfosten und Einzelbäume mit Gurt auf Angriffshöhe ---------- */
function addAnchors(scene, anchors, mats, cast) {
  const set = { bark: new Build(SCALE.bark), leaf: new Build(SCALE.leaf), wood: new Build(SCALE.wood) }, { bark, leaf, wood } = set, strap = new Build();
  for (const { type, x, y, z, h, r, draw } of anchors) {
    if (!draw) continue;
    const y0 = y - h;
    if (type === 'tree') {
      bark.disc('y', x, y0 + 1.2, z, r * 1.15, r * 0.7, 2.8, 10, 0x54483a).disc('y', x, y0 + 3.4, z, r * 0.7, r * 0.6, 1.6, 10, 0x54483a);           // hohe Krone: freie Sicht darunter
      const crown = new Build(SCALE.leaf); for (const [cy, cr, ch] of [[4.1, 1.55, 1.7], [4.9, 1.3, 1.6], [5.7, 1, 1.5], [6.4, 0.65, 1.2]]) branches(crown, cy, cr, ch, x + cy, 0x4a5432, 0x232a1a);
      const g = leafGeo(crown, 0.75); crown.nor = Array.from(g.attributes.normal.array); leaf.add(crown, p => [p[0] + x, p[1] + y0, p[2] + z]);
    } else {
      wood.disc('y', x, y0 + 0.45, z, r, r * 0.94, 1.5, 10, 0x6f5a42).disc('y', x, y0 + 1.22, z, r * 0.94, r * 0.7, 0.05, 10, 0xa08560);
    }
    strap.disc('y', x, y, z, r * 1.17, r * 1.17, 0.13, 12, 0xb4482a);
  }
  if (!strap.pos.length) return;
  for (const k in set) if (set[k].pos.length) { const m = new THREE.Mesh(set[k].geo(k === 'leaf' ? 1 : 0.6), mats[k]); m.receiveShadow = k !== 'leaf'; scene.add(m); cast.push(m); }
  scene.add(new THREE.Mesh(strap.geo(0.6), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 })));
}

/* ---------- Windenseil: schmales Band zur Kamera, dazu Ringe um aktiven und nächsten Anker ---------- */
function makeRope(scene, camera) {
  const RN = 28, pos = new Float32Array(RN * 6), idx = [], node = new Float32Array(RN * 3);
  for (let i = 0; i + 1 < RN; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
  const geo = new THREE.BufferGeometry(), attr = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', attr); geo.setIndex(idx);
  const rope = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xe9d9a6, side: THREE.DoubleSide, toneMapped: false }));
  rope.frustumCulled = false; rope.visible = false; scene.add(rope);
  const ringGeo = new THREE.RingGeometry(0.8, 1, 28);
  const ring = (color, opacity) => { const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color, opacity, transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false })); m.visible = false; m.renderOrder = 5; scene.add(m); return m; };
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

/* ---------- Fahrzeugmodelle ----------
   Getrennt nach Oberfläche: Lack (Klarlack), Kunststoff (matt), Metall, Leuchten, Scheiben, Reifen.
   Alle Teile stehen in Fahrzeugkoordinaten, darauf stützt sich der Matsch (siehe dirt.js). */
function bodyRings(st) { // [z, unten, Gürtel, oben, halbe Breite, Einzug oben] → Querschnitt mit gerundetem Schweller, Schulterkante und leicht gewölbter Fläche
  return st.map(([z, yb, ym, yt, w, k]) => {
    const e = Math.min(0.035, (ym - yb) * 0.4), mid = Math.max(yb + e * 1.5, ym - 0.17), hi = yt - (yt - ym) * 0.14;
    const half = [[w - 0.035, yb], [w - 0.006, yb + e], [w + 0.007, mid], [w, ym], [w - k * 0.42, ym + (yt - ym) * 0.55], [w - k - 0.012, hi], [w - k - 0.06, yt]];
    return [...half.map(([x, y]) => [x, y, z]), [0, yt + 0.014, z], ...half.reverse().map(([x, y]) => [-x, y, z])];
  });
}
function glassRings(st) { return st.map(([z, yb, ym, yt, w, k]) => [[-w, yb, z], [w, yb, z], [w, ym, z], [w - k, yt, z], [-w + k, yt, z], [-w, ym, z]]); }
function archStations(zc, r, belly, yc, f) { // Radlauf als Polygon in der Unterkante
  return [-1, -0.92, -0.72, -0.38, 0, 0.38, 0.72, 0.92, 1].map((a, i) => f(zc + a * r, i % 8 ? yc + r * Math.sqrt(1 - Math.min(1, a * a) * 0.98) : belly));
}
/* Radlaufverbreiterung: Kunststoffbogen über dem Rad */
function flare(b, e, zc, yc, r, x0, x1, hex) {
  const rings = []; for (let i = 0; i <= 12; i++) { const a = (0.03 + 0.94 * i / 12) * Math.PI, c = Math.cos(a), s = Math.sin(a), P = (x, q) => [e * x, yc + s * q, zc + c * q]; rings.push([P(x0, r), P(x1, r + 0.004), P(x1 - 0.012, r + 0.045), P(x0, r + 0.055)]); }
  b.flat(1).loft(rings, hex);
}
function makeCar(scene, key, tex, glossy) {
  const s = CARS[key], small = key === 'starter', grp = new THREE.Group(), b = new Build(), trim = new Build(), metal = new Build(), lamp = new Build(), glass = new Build();
  const yc = s.R - s.comH, zf = s.wheelBase * (1 - s.frontShare), zr = zf - s.wheelBase, fb = -s.comH + s.clear, ar = s.R + (small ? 0.05 : 0.09), PLASTIC = 0x2b2c2b, BLACK = 0x1b1c1b;
  const HEAD = 0xe9e6da, TAIL = 0x8a1f16;
  if (small) {
    const paint = 0x5b7480, w = 0.8, top = z => lerp(0.40, 0.27, smooth(0.45, 1.75, z));
    const f = (z, y) => [z, y, 0.16, top(z), w - 0.05 * smooth(1.1, 1.7, z), 0.06], lo = fb + 0.05;
    b.loft(bodyRings([[zr - 0.52, lo + 0.12, 0.16, 0.34, 0.74, 0.05], f(zr - 0.42, lo + 0.02), ...archStations(zr, ar, lo, yc, f), f(-0.3, lo), f(0.3, lo), ...archStations(zf, ar, lo, yc, f), f(zf + 0.55, lo + 0.03), [zf + 0.68, lo + 0.1, 0.1, 0.2, 0.7, 0.06]]), paint);
    glass.loft(glassRings([[zr - 0.44, 0.33, 0.36, 0.42, 0.72, 0.04], [zr - 0.12, 0.33, 0.44, 0.88, 0.73, 0.13], [0.0, 0.33, 0.44, 0.9, 0.74, 0.14], [0.72, 0.31, 0.33, 0.36, 0.72, 0.04]]), 0x4d565a);
    b.loft(bodyRings([[zr - 0.17, 0.855, 0.87, 0.905, 0.61, 0.04], [-0.5, 0.875, 0.9, 0.94, 0.62, 0.05], [0.04, 0.86, 0.88, 0.915, 0.61, 0.04]]), paint);
    for (const e of [-1, 1]) {
      b.box(e * 0.685, 0.62, -0.45, 0.05, 0.54, 0.09, paint);
      lamp.box(e * 0.55, 0.13, zf + 0.655, 0.27, 0.12, 0.08, HEAD); lamp.box(e * 0.63, 0.2, zr - 0.515, 0.18, 0.16, 0.06, TAIL);
      trim.box(e * 0.88, 0.42, 0.5, 0.16, 0.1, 0.09, PLASTIC); trim.box(e * 0.812, -0.02, -0.35, 0.03, 0.05, 0.96, PLASTIC);
      for (const z of [0.5, -0.62]) trim.box(e * 0.804, 0.02, z, 0.012, 0.3, 0.007, BLACK);                       // Türfugen
      trim.box(e * 0.812, 0.125, -0.44, 0.02, 0.022, 0.13, BLACK); trim.box(e * 0.79, lo + 0.03, -0.27, 0.05, 0.07, 1.6, PLASTIC);
      for (const z of [zf, zr]) flare(trim, e, z, yc, ar, 0.72, 0.822, PLASTIC);
    }
    trim.box(0, -0.1, zf + 0.64, 1.42, 0.17, 0.14, PLASTIC); trim.box(0, -0.08, zr - 0.5, 1.46, 0.18, 0.12, PLASTIC); trim.box(0, 0.07, zf + 0.685, 0.72, 0.06, 0.02, BLACK);
    lamp.box(0, 0.12, zr - 0.53, 0.42, 0.1, 0.03, 0xcfccc0);
  } else {
    const paint = 0x9c6f22, w = 0.8, f = (z, y) => [z, y, 0.3, z > 0.55 ? 0.42 : 0.46, w, 0.04], lo = fb + 0.24;
    b.loft(bodyRings([f(zr - 0.6, lo + 0.1), f(zr - 0.5, lo), ...archStations(zr, ar, lo, yc, f), f(-0.3, lo), f(0.3, lo), ...archStations(zf, ar, lo, yc, f), f(zf + 0.56, lo + 0.08), [zf + 0.6, lo + 0.12, 0.28, 0.38, 0.78, 0.04]]), paint);
    glass.loft(glassRings([[zr - 0.55, 0.43, 0.5, 1.02, 0.77, 0.07], [0.42, 0.43, 0.5, 1.02, 0.77, 0.07], [0.66, 0.42, 0.44, 0.47, 0.76, 0.03]]), 0x4d5452);
    b.loft(bodyRings([[-1.645, 1.02, 1.045, 1.085, 0.74, 0.04], [-1.5, 1.02, 1.05, 1.1, 0.745, 0.04], [0.25, 1.02, 1.05, 1.1, 0.745, 0.04], [0.405, 1.02, 1.04, 1.075, 0.74, 0.04]]), 0xb9b29c);
    for (const e of [-1, 1]) {
      for (const z of [zr - 0.5, -0.55, 0.36]) b.box(e * 0.755, 0.74, z, 0.06, 0.6, 0.1, paint);
      lamp.box(e * 0.56, 0.17, zf + 0.6, 0.24, 0.22, 0.05, HEAD); lamp.box(e * 0.7, 0.12, zr - 0.6, 0.14, 0.26, 0.05, TAIL);
      trim.box(e * 0.9, 0.6, 0.55, 0.16, 0.2, 0.08, PLASTIC); trim.box(e * 0.8, fb + 0.2, -0.3, 0.09, 0.08, 1.35, PLASTIC); trim.box(e * 0.55, 1.15, -0.62, 0.05, 0.09, 1.7, PLASTIC);
      for (const z of [0.42, -0.5]) trim.box(e * 0.804, 0.13, z, 0.012, 0.44, 0.008, BLACK);
      trim.box(e * 0.812, 0.26, -0.34, 0.022, 0.026, 0.14, BLACK); trim.box(e * 0.812, 0.26, -0.74 + 0.1, 0.022, 0.026, 0.001, BLACK);
      for (const z of [zf, zr]) flare(trim, e, z, yc, ar, 0.72, 0.885, PLASTIC);
    }
    trim.box(0, fb + 0.27, zf + 0.68, 1.5, 0.2, 0.18, PLASTIC); trim.box(0, fb + 0.27, zr - 0.66, 1.5, 0.18, 0.14, PLASTIC); trim.box(0, 0.17, zf + 0.605, 0.8, 0.2, 0.03, BLACK);
    for (let k = -3; k <= 3; k++) trim.box(k * 0.1, 0.17, zf + 0.622, 0.03, 0.17, 0.02, PLASTIC);                  // Kühlergrill
    trim.box(-0.84, 0.75, 0.62, 0.09, 0.85, 0.09, PLASTIC); trim.box(-0.84, 1.2, 0.66, 0.11, 0.12, 0.16, PLASTIC);
    const turn = p => [p[0], 0.36 - p[2], zr - 0.75 + p[1]];                                                          // Reserverad
    trim.add(new Build().disc('y', 0, 0, 0, s.R - 0.02, s.R - 0.02, 0.22, 18, 0x242422), turn); metal.add(new Build().disc('y', 0, 0, 0, 0.21, 0.19, 0.24, 14, 0x9a978c), turn);
  }
  // Winde: Trommelkasten und Seilfenster genau am Abschlepppunkt der Physik
  const [ty, tz] = WINCH.mount[key];
  trim.box(0, ty, zf + tz - 0.07, 0.5, 0.15, 0.12, BLACK); metal.box(0, ty, zf + tz - 0.01, 0.2, 0.09, 0.03, 0xb9b5a6);
  const [ex, ey, ez] = tailpipe(key); metal.box(ex, ey, ez + 0.12, 0.07, 0.07, 0.24, 0x6b665d);   // Auspuffende
  // Unterboden zwischen den Rädern: genau die Fläche, die aufsitzt
  trim.box(0, fb + 0.09, (zf + zr) / 2, s.track - s.W * 2 - 0.12, 0.18, s.wheelBase + 0.5, 0x262623);

  /* Klarlack: matterer, leicht metallischer Farbgrund unter einer glatten Klarschicht. Alles andere bleibt ohne Klarlack. */
  const dirt = new Dirt(), U = dirtUniforms(THREE, tex, [zf, zr, yc, ar], [fb + 0.06, small ? 0.2 : 0.34]), std = o => new THREE.MeshStandardMaterial({ vertexColors: true, ...o });
  const paint = glossy(dirty(new THREE.MeshPhysicalMaterial({ vertexColors: true, metalness: small ? 0.42 : 0.16, roughness: 0.46, clearcoat: 1, clearcoatRoughness: 0.07 }), U), 1.05);
  const plastic = dirty(std({ roughness: 0.84 }), U), steel = glossy(dirty(std({ roughness: 0.34, metalness: 0.88 }), U), 0.9);
  const light = glossy(dirty(std({ roughness: 0.12, metalness: 0.3 }), U), 0.9), pane = glossy(dirty(std({ roughness: 0.05, metalness: 0.82 }), U), 0.95);
  const part = (build, mat, crease) => { const m = new THREE.Mesh(build.geo(crease), mat); m.castShadow = m.receiveShadow = true; grp.add(m); return m; };
  part(b, paint, 0.8); part(trim, plastic, 0.8); part(metal, steel, 0.7); part(lamp, light, 0.8); part(glass, pane, 0.9); scene.add(grp);

  // Rad: Reifen + Felge
  const rim = new Build(), hole = new Build(), W = s.W, R = s.R;
  rim.disc('x', 0, 0, 0, R * 0.615, R * 0.615, W + 0.004, 22, small ? 0xa9abaa : 0x9d998c); for (const e of [-1, 1]) rim.loft([[R * 0.6, 0], [R * 0.56, 0.012], [R * 0.5, 0.012], [R * 0.47, 0.002]].map(([r, d]) => Array.from({ length: 22 }, (_, i) => { const a = i / 22 * Math.PI * 2; return [e * (W / 2 + 0.002 + d), Math.cos(a) * r, Math.sin(a) * r]; })), small ? 0xb4b6b4 : 0xaaa698, false);
  for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; for (const e of [-1, 1]) hole.disc('x', e * (W / 2 + 0.003), Math.cos(a) * R * 0.33, Math.sin(a) * R * 0.33, R * 0.095, R * 0.095, 0.006, 8, 0x191917); }
  for (const e of [-1, 1]) rim.disc('x', e * (W / 2 + 0.012), 0, 0, R * 0.15, R * 0.12, 0.03, 12, 0x77766f);
  const tyres = new Map(), rg = rim.geo(0.8), hg = hole.geo(), wheels = [];
  for (let i = 0; i < 4; i++) {
    const g = new THREE.Group(), spin = new THREE.Group(), own = { smear: { value: 0 }, wheelR: { value: R } };
    const rubber = dirty(std({ roughness: 1, bumpMap: tex.tyre.detail, bumpScale: 0.012, roughnessMap: tex.tyre.detail }), U, own), alloy = glossy(dirty(std({ roughness: 0.36, metalness: 0.85 }), U, own), 0.9);
    const a = new THREE.Mesh(undefined, rubber), r = new THREE.Mesh(rg, alloy), h = new THREE.Mesh(hg, plastic);
    a.castShadow = a.receiveShadow = r.receiveShadow = true; spin.add(a, r, h); g.add(spin); g.rotation.order = 'YXZ'; grp.add(g); wheels.push({ g, spin, tyre: a, smear: own.smear });
  }
  /* Reifenprofil passend zur eingebauten Stufe (0 Straße, 0,5 All-Terrain, 1 Mud-Terrain) */
  const setTyre = tread => { if (!tyres.has(tread)) tyres.set(tread, tyreGeo(W, R, tread)); for (const w of wheels) w.tyre.geometry = tyres.get(tread); };
  setTyre(s.tread);
  // Achsrohre: zeigen die Verschränkung
  const axles = [0, 1].map(i => {
    const d = new Build().disc('x', 0, 0, 0, 0.045, 0.045, s.track - s.W, 10, 0x2f2e2b); if (!small) d.box(i ? 0 : 0.2, 0, 0, 0.26, 0.24, 0.24, 0x2f2e2b);
    const a = new THREE.Mesh(d.geo(0.7), plastic); grp.add(a); return a;
  });
  /* Niedrige Stufe: ohne eigenen Klarlack-Durchgang, dafür ein glatterer Grundlack */
  const setLevel = low => { paint.clearcoat = low ? 0 : 1; paint.roughness = low ? 0.24 : 0.46; paint.needsUpdate = true; };
  return { grp, wheels, axles, setTyre, setLevel, dirt, U };
}
/* Reifen: runde Karkasse, darauf die Stollen als echte Körper. uv = Meter (Matsch), uv1 = Lauffläche unten, Seitenwand oben (tex.tyre) */
function tyreGeo(W, R, tread) {
  const t = new Build(), rough = tread > 0, lugs = tread === 1 ? 18 : rough ? 24 : 30, lh = tread === 1 ? 0.035 : rough ? 0.022 : 0.014, seg = 30;
  const side = [[0.5, 0.6], [0.515, 0.74], [0.49, 0.88], [0.4, 0.965]], prof = [...side.map(([x, r]) => [x * W, r * R]), [0, R - 0.01], ...side.reverse().map(([x, r]) => [-x * W, r * R])];
  t.loft(prof.map(([x, r]) => Array.from({ length: seg }, (_, i) => { const a = i / seg * Math.PI * 2; return [x, Math.cos(a) * r, Math.sin(a) * r]; })), 0x1e1d1b);
  for (let i = 0; i < lugs; i++) for (const e of rough ? [-1, 1] : [0]) {
    const a = (i + (e > 0 ? 0.5 : 0)) / lugs * Math.PI * 2, l = (tread === 1 ? 0.07 : rough ? 0.045 : 0.03) / 2, w0 = rough ? W * 0.25 : W * 0.38, x = e * W * 0.27, c = Math.cos(a), n = Math.sin(a), r0 = R - 0.03, r1 = R - 0.02 + lh * 0.6;
    const P = (px, r, d) => [px, c * r - n * d, n * r + c * d], lean = rough ? 0.018 : 0;                           // Pfeilform
    t.loft([r0, r1].map(r => [P(x - w0, r, -l + (e < 0 ? lean : -lean)), P(x + w0, r, -l + (e > 0 ? lean : -lean)), P(x + w0, r, l + (e > 0 ? lean : -lean)), P(x - w0, r, l + (e < 0 ? lean : -lean))]), 0x242321);
  }
  const g = t.geo(0.72), P = g.attributes.position.array, uv = g.attributes.uv.array, atlas = new Float32Array(P.length / 3 * 2);
  for (let f = 0; f < P.length; f += 9) {
    let ref = null; const nx = Math.abs(t.nor[f]), wall = nx > 0.6;
    for (let k = f; k < f + 9; k += 3) {
      const o = k / 3 * 2, r = Math.hypot(P[k + 1], P[k + 2]); let u = Math.atan2(P[k + 2], P[k + 1]) / (2 * Math.PI); if (ref === null) ref = u; else u -= Math.round(u - ref);
      atlas[o] = u * 2; atlas[o + 1] = wall ? 0.51 + 0.48 * clamp((r / R - 0.6) / 0.38, 0, 1) : 0.01 + 0.48 * clamp(P[k] / W + 0.5, 0, 1);
      if (wall) { uv[o] = P[k + 2]; uv[o + 1] = P[k + 1]; } else { uv[o] = u * 6.283 * R; uv[o + 1] = P[k]; }
    }
  }
  g.setAttribute('uv1', new THREE.BufferAttribute(atlas, 2)); return g;
}

/* ---------- Kontaktschatten: weiche dunkle Fläche, die sich unter dem Auto an den Boden schmiegt ---------- */
function makeContact(scene, tex) {
  const NX = 5, NZ = 8, pos = new Float32Array(NX * NZ * 3), uv = new Float32Array(NX * NZ * 2), idx = [], geo = new THREE.BufferGeometry(), attr = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) { const k = j * NX + i; uv[k * 2] = i / (NX - 1); uv[k * 2 + 1] = j / (NZ - 1); if (i < NX - 1 && j < NZ - 1) idx.push(k, k + NX, k + 1, k + 1, k + NX, k + NX + 1); }
  geo.setAttribute('position', attr); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); geo.setIndex(idx);
  const mat = new THREE.MeshBasicMaterial({ color: 0x0b0805, alphaMap: tex.contact.detail, transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6, side: THREE.DoubleSide });
  const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; scene.add(m);
  return function shade(car) {
    const s = car.spec, M = car.m, p = car.p, w = s.size[0] + 0.7, l = s.size[1] + 0.7, mid = s.wheelBase * (0.5 - s.frontShare), hx = Math.sqrt(M[0] * M[0] + M[6] * M[6]) || 1, hz = Math.sqrt(M[2] * M[2] + M[8] * M[8]) || 1;
    let gap = 0;
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
      const k = (j * NX + i) * 3, a = (i / (NX - 1) - 0.5) * w, b = (j / (NZ - 1) - 0.5) * l + mid, x = p[0] + M[0] / hx * a + M[2] / hz * b, z = p[2] + M[6] / hx * a + M[8] / hz * b, y = car.surface(x, z);
      pos[k] = x; pos[k + 1] = y + 0.02; pos[k + 2] = z; if (i === 2) gap += (p[1] + M[5] / hz * b - s.comH - y) / NZ;
    }
    attr.needsUpdate = true; mat.opacity = 0.6 * (1 - smooth(0.05, 0.8, gap));                                     // hebt das Auto ab, verblasst der Schatten
  };
}

/* ---------- Fahrzeugmodell an den Physikzustand angleichen ---------- */
export function drawCar({ models, shade }, car, dt) {
  const M = models[car.key], s = car.spec, U = M.U, D = M.dirt, p = car.p, q = car.q;
  M.grp.position.set(p[0], p[1], p[2]); M.grp.quaternion.set(q[0], q[1], q[2], q[3]);
  D.step(car, dt); U.fling.value.set(D.body[0], D.body[1], D.body[2], D.body[3]); U.fresh.value = D.fresh;
  for (let i = 0; i < 4; i++) {
    const w = car.wheels[i], V = M.wheels[i]; V.g.position.set(w.ax, w.ay - w.len, w.az); V.g.rotation.y = w.steer; V.spin.rotation.x = w.rot % (Math.PI * 2);
    V.smear.value = Math.max(w.clog * 0.9, D.tyre[i]);     // zugeschmiertes Profil aus der Physik ist immer auch zu sehen
  }
  for (let a = 0; a < 2; a++) {
    const l = car.wheels[a * 2], r = car.wheels[a * 2 + 1], yl = l.ay - l.len, yr = r.ay - r.len;
    M.axles[a].position.set(0, (yl + yr) / 2, l.az); M.axles[a].rotation.z = Math.atan2(yl - yr, s.track);
  }
  shade(car);
}
