/* =====================================================================
   Darstellung: Renderer, Gelände, Schlamm-Mesh, Bauten am Weg, Winden-Anker und Seil.
   Fahrzeuge: vehicles.js, Wald: forest.js, Baukasten: geo.js, Texturen: textures.js, Himmel und Licht: sky.js,
   Bodenshader: ground.js, Matsch am Auto: dirt.js, Partikel: effects.js.
   ===================================================================== */
import { clamp, lerp, smooth, rgb } from './config.js';
import { CELL, N, MUD_X0, MUD_Z0, EDGE, prepareLook } from './mudpatch.js';
import { Build, setThree } from './geo.js';
import { createEffects } from './effects.js';
import { createTextures } from './textures.js';
import { createSky, tuneShadows } from './sky.js';
import { createGround } from './ground.js';
import { createForest, sceneryMaterials, cutFace, CROWNS, SCALE } from './forest.js';
import { makeCar, makeContact, makeTrailer } from './vehicles.js';
import { hardHeight, groundHeight, pitDepth, hollow, twist, slabShape, pathX, edgeL, edgeR, trailDist, at, ROOTS, BANK_ROOTS, SLABS, HUT, PILE, SIGN, GOAL, GATE, CHECKPOINTS, trackObstacles } from './track.js';

/* Three.js wird dynamisch geladen: Import-Map zuerst, Ersatz-CDN danach (auch für
   Browser ohne Import-Map). Muss fertig sein, bevor createWorld() läuft. */
let THREE;
export async function loadThree() {
  THREE = await import('three').catch(() => import('https://cdnjs.cloudflare.com/ajax/libs/three.js/0.170.0/three.module.min.js'));
  setThree(THREE);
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
  const obstacles = trackObstacles(), ground = createGround(THREE, tex, sky.glossy), mats = sceneryMaterials(THREE, tex);
  const land = addTerrain(scene, mud, ground), pits = addMud(scene, mud, ground), wood = [], forest = createForest(THREE, scene, mats, wood);
  addBumps(scene, mats, wood); addLandmarks(scene, mats, wood);
  const anchors = createAnchors(anchorList); obstacles.push(...anchorObstacles(anchors)); addAnchors(scene, anchors, mats, wood);
  const models = { starter: makeCar(THREE, scene, 'starter', tex, sky.glossy), fourby: makeCar(THREE, scene, 'fourby', tex, sky.glossy) }, effects = createEffects(THREE, scene), trailer = makeTrailer(THREE, scene, tex, sky.glossy, mats);
  /* Stufe 0 hoch, 1 mittel, 2 niedrig. Wird nur beim Wechsel gerufen, danach übersetzt Three.js die betroffenen Shader neu. */
  function setLevel(level) {
    const cast = sky.setLevel(level), low = level > 1;
    renderer.shadowMap.type = low ? THREE.BasicShadowMap : THREE.PCFShadowMap;
    for (const m of wood) m.castShadow = cast > 0;
    land.setLevel(low); for (const m of land.meshes) m.castShadow = cast > 1;
    pits.setLevel(low, cast > 0); tex.setLevel(level); effects.setLevel(level); forest.setLevel(level); for (const k in models) models[k].setLevel(low);
    scene.traverse(o => { if (o.material) o.material.needsUpdate = true; });
  }
  setLevel(0); boot.scene = performance.now() - t1;
  return { scene, camera, sky, sun: sky.sun, forest, obstacles, anchors, models, trailer, effects, tex, boot, setLevel, shade: makeContact(THREE, scene, tex), rope: makeRope(scene, camera) };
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

/* ---------- Kulisse, die auch die Physik kennt: Wurzeln und überfahrbare Steine. Form wie bumpHeight() ---------- */
function instance(scene, geo, mat, list, place, cast) {      // in Abschnitten von 40 m ausblendbar
  const zones = new Map(), m = new THREE.Matrix4();
  for (const o of list) { const k = Math.floor(o.z / 40); if (!zones.has(k)) zones.set(k, []); zones.get(k).push(o); }
  for (const zone of zones.values()) { const im = new THREE.InstancedMesh(geo, mat, zone.length); zone.forEach((o, i) => { place(o, m); im.setMatrixAt(i, m); }); im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im); if (cast) cast.push(im); }
}
function addBumps(scene, mats, cast) {
  const P = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), T = new THREE.Vector3();
  // Wurzeln: Oberkante liegt genau auf dem Höcker der Physik, Enden tauchen in den Boden
  const rb = new Build(3).round('x', 0, 0, 1), ring = (x, r) => Array.from({ length: 9 }, (_, i) => { const a = i / 9 * Math.PI * 2; return [x, Math.sin(a) * r, Math.cos(a) * r + 0.05 * Math.sin(x * 9)]; });
  rb.loft([ring(-0.5, 0.5), ring(-0.3, 0.9), ring(-0.1, 1), ring(0.12, 0.92), ring(0.32, 1), ring(0.5, 0.5)], 0x5e4835);
  instance(scene, rb.geo(0.3), mats.bark, [...ROOTS, ...BANK_ROOTS], (o, m) => {
    const l = o.len / 2, ax = o.x - o.c * l, az = o.z - o.s * l, bx = o.x + o.c * l, bz = o.z + o.s * l, ya = groundHeight(ax, az), yb = groundHeight(bx, bz);
    T.set(bx - ax, yb - ya, bz - az); const len = T.length(); Q.setFromUnitVectors(P.set(1, 0, 0), T.normalize());
    m.compose(P.set(o.x, groundHeight(o.x, o.z) + o.h - 0.13, o.z), Q, S.set(len, 0.13, 0.17));
  }, cast);
  for (const flat of [false, true]) {
    const sb = new Build(0.6).flat(1), dome = t => Array.from({ length: 12 }, (_, i) => { const a = i / 12 * Math.PI * 2; return [Math.cos(a) * t, slabShape(t, flat) - (t > 0.95 ? 0.25 : 0), Math.sin(a) * t]; });
    sb.loft([dome(1), dome(0.8), dome(0.55), dome(0.3), dome(0.12)], flat ? 0x8b8578 : 0x857f72);
    instance(scene, sb.geo(0.6), mats.rock, SLABS.filter(o => o.flat === flat), (o, m) => m.compose(P.set(o.x, groundHeight(o.x, o.z), o.z), Q.setFromAxisAngle(UP, o.x * 3), S.set(o.r, o.h, o.r)), null);
  }
}

/* ---------- Einzelstücke: Wegweiser, Checkpoint-Pfosten, Zielbogen, Forsthütte, Holzstapel ---------- */
const WOOD = 0x86684a, DARK = 0x5a4430, OLD = 0x6f5a44, AMBER = 0xd99a3a, WHITE = 0xd8d2c2;
/* Alle Beschriftungen in einem Bild untereinander, alle Schilder in einem Mesh */
function labels(scene, items) {
  const H = 48, c = document.createElement('canvas'); c.width = 256; c.height = 512; const g = c.getContext('2d'), pos = [], uv = [], nor = [], idx = [];
  g.fillStyle = '#cdb48a'; g.fillRect(0, 0, 256, 512); g.fillStyle = '#2f2114'; g.textAlign = 'center'; g.textBaseline = 'middle';
  items.forEach(({ text, x, y, z, w, h }, i) => {
    g.font = `700 ${text.length > 9 ? 32 : 38}px sans-serif`; g.fillText(text, 128, (i + 0.5) * H + 1, 244); const k = i * 4, v0 = i * H / 512, v1 = (i + 1) * H / 512;
    pos.push(x + w / 2, y - h / 2, z, x - w / 2, y - h / 2, z, x - w / 2, y + h / 2, z, x + w / 2, y + h / 2, z); uv.push(0, v1, 1, v1, 1, v0, 0, v0); nor.push(0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1); idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  });
  const geo = new THREE.BufferGeometry(); for (const [n, d, s] of [['position', pos, 3], ['normal', nor, 3], ['uv', uv, 2]]) geo.setAttribute(n, new THREE.BufferAttribute(new Float32Array(d), s)); geo.setIndex(idx);
  const t = new THREE.CanvasTexture(c); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: t })); m.receiveShadow = true; scene.add(m);
}
/* Rundholz mit gefaster Spitze */
function post(b, x, y, z, r, h, hex, band) {
  b.disc('y', x, y + h / 2 - 0.15, z, r * 1.06, r, h + 0.3, 9, hex).disc('y', x, y + h + r * 0.35, z, r, r * 0.35, r * 0.7, 9, WOOD);
  if (band) b.disc('y', x, y + h - 0.16, z, r * 1.07, r * 1.06, 0.13, 9, band).disc('y', x, y + h - 0.27, z, r * 1.07, r * 1.07, 0.05, 9, WHITE);
}
function addLandmarks(scene, mats, cast) {
  const solid = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; scene.add(m); cast.push(m); return m; };
  const b = new Build(SCALE.wood), signs = [];
  /* Wegschild: Brett mit Spitze nach rechts im Bild (−x), an zwei Leisten hinter dem Pfosten */
  const board = (x, y, z, w, h, tip, hex) => b.flat(0).loft([-0.02, 0.02].map(d => [[x + w / 2, y - h / 2, z + d], [x + w / 2, y + h / 2, z + d], [x - w / 2, y + h / 2, z + d], [x - w / 2 - tip, y, z + d], [x - w / 2, y - h / 2, z + d]]), hex);
  for (const c of CHECKPOINTS) {
    for (const e of [-1, 1]) { const x = at(c.z, e * 3.1); post(b, x, groundHeight(x, c.z), c.z, 0.075, 1.12, OLD, AMBER); }
    // Namensschild am rechten Pfosten, ragt nur nach außen
    const x = at(c.z, -3.1), y = groundHeight(x, c.z), w = 0.9; b.disc('y', x - 0.02, y + 0.95, c.z + 0.07, 0.04, 0.035, 1.9, 7, OLD); board(x - w / 2 + 0.06, y + 1.62, c.z - 0.0, w, 0.26, 0.1, WOOD); signs.push({ text: c.name, x: x - w / 2 + 0.06, y: y + 1.62, z: c.z - 0.024, w: w - 0.06, h: 0.2 });
  }
  // Zielbogen: zwei Stämme, Querbalken mit Kopfbändern
  const gy = groundHeight(GOAL.x, GOAL.z);
  for (const e of [-1, 1]) { b.disc('y', GOAL.x + e * GATE, gy + 1.45, GOAL.z, 0.13, 0.115, 3.3, 10, OLD); b.tube([[GOAL.x + e * GATE, gy + 2.35, GOAL.z], [GOAL.x + e * (GATE - 0.6), gy + 2.98, GOAL.z]], 0.055, 6, OLD); }
  b.disc('x', GOAL.x, gy + 3.06, GOAL.z, 0.11, 0.11, GATE * 2 + 0.9, 9, OLD); board(GOAL.x, gy + 2.72, GOAL.z, 1.6, 0.36, 0, WOOD); for (const e of [-1, 1]) b.box(GOAL.x + e * 0.6, gy + 2.95, GOAL.z, 0.03, 0.2, 0.03, DARK);
  signs.push({ text: 'Forsthütte', x: GOAL.x, y: gy + 2.72, z: GOAL.z - 0.024, w: 1.5, h: 0.3 });
  // Wegweiser am Start
  const sy = groundHeight(SIGN.x, SIGN.z); post(b, SIGN.x, sy, SIGN.z, 0.085, 2.1, OLD); board(SIGN.x, sy + 1.7, SIGN.z - 0.11, 1.8, 0.44, 0.24, WOOD); board(SIGN.x - 0.05, sy + 1.32, SIGN.z - 0.11, 0.7, 0.2, 0.12, OLD);
  signs.push({ text: 'Forsthütte', x: SIGN.x, y: sy + 1.7, z: SIGN.z - 0.134, w: 1.74, h: 0.36 });
  solid(b.geo(0.6), mats.wood); labels(scene, signs);

  /* Forsthütte. Wände, Pfosten und Holz bleiben innerhalb des Hindernisses in track.js (zwei Kreise mit 1,75 m um x = ±1,05), nur das Dach ragt darüber hinaus */
  const spot = (geo, mat, o) => { const h = solid(geo, mat); h.position.set(o.x, Math.min(groundHeight(o.x - 1.5, o.z), groundHeight(o.x + 1.5, o.z)), o.z); h.rotation.y = o.yaw; return h; };
  const logs = new Build(SCALE.bark), hut = new Build(SCALE.plank), stone = new Build(SCALE.rock), ends = new Build(), LOG = 0x7d6248, F = -0.62, Bk = 1.5;
  stone.box(0, 0.0, 0.42, 4.3, 0.62, 2.5, 0x79746a).box(1.25, 3.0, 0.75, 0.5, 2.4, 0.5, 0x7d776b).box(1.25, 4.22, 0.75, 0.6, 0.12, 0.6, 0x66615a);
  hut.flat(0).box(0, 0.24, -1.12, 4.1, 0.1, 1.0, 0x77614a);                                                                 // Veranda
  for (let k = 0; k < 8; k++) {                              // Blockbohlen, an den Ecken überkreuzt
    const y = 0.43 + k * 0.245, long = k % 2 ? 2.12 : 2.0;
    for (const z of [F, Bk]) { logs.disc('x', 0, y, z, 0.13, 0.13, long * 2, 8, LOG); for (const e of [-1, 1]) cutFace(ends, 'x', e * (long + 0.002), y, z, 0.125, 8, e); }
    for (const e of [-1, 1]) logs.disc('z', e * 1.9, y + 0.12, (F + Bk) / 2, 0.13, 0.13, Bk - F + 0.36, 8, LOG);
  }
  hut.flat(1).loft([-1.92, 1.92].map(x => [[x, 2.3, F - 0.02], [x, 3.56, 0.3], [x, 2.3, Bk + 0.02]]), 0x7a6048);             // Giebel
  const slope = [[3.78, 0.3, 2.05, -1.98], [3.78, 0.3, 2.12, 2.32]];
  for (const [y0, z0, y1, z1] of slope) {                    // Satteldach: Bohlenfläche mit Überstand, darunter Sparren, vorn Stirnbrett
    hut.flat(2).loft([-2.5, 2.5].map(x => [[x, y0, z0], [x, y0 - 0.09, z0], [x, y1 - 0.09, z1], [x, y1, z1]]), 0x54483c);
    for (const x of [-2.3, -1.15, 0, 1.15, 2.3]) hut.flat(2).loft([x - 0.045, x + 0.045].map(q => [[q, y0 - 0.09, z0], [q, y0 - 0.2, z0], [q, y1 - 0.18, z1 * 0.985], [q, y1 - 0.09, z1 * 0.985]]), 0x5e4a38);
    for (const e of [-1, 1]) hut.flat(2).loft([e * 2.5, e * 2.55].map(x => [[x, y0 + 0.05, z0], [x, y0 - 0.15, z0], [x, y1 - 0.15, z1], [x, y1 + 0.03, z1]]), 0x6b5540);
  }
  hut.disc('x', 0, 3.8, 0.3, 0.07, 0.07, 5.06, 7, 0x4a3d32);
  for (const x of [-1.85, -0.35, 1.85]) { logs.disc('y', x, 1.28, -1.42, 0.085, 0.075, 2.0, 8, 0x86705a); for (const e of [-1, 1]) if (Math.abs(x + e * 0.4) < 2) logs.tube([[x, 1.85, -1.42], [x + e * 0.34, 2.2, -1.42]], 0.04, 5, 0x86705a); }
  logs.disc('x', 0, 2.27, -1.42, 0.085, 0.085, 4.1, 8, 0x86705a); logs.disc('x', 1.1, 0.95, -1.42, 0.045, 0.045, 1.45, 6, 0x86705a);   // Pfette und Geländer
  hut.flat(1).box(-1.0, 1.22, F - 0.15, 0.86, 1.8, 0.07, 0x5d4632); hut.box(-1.0, 2.17, F - 0.16, 1.06, 0.1, 0.1, 0x8a7258); for (const e of [-1, 1]) hut.box(-1.0 + e * 0.48, 1.22, F - 0.16, 0.1, 1.86, 0.1, 0x8a7258);
  for (const y of [0.75, 1.7]) hut.box(-1.0, y, F - 0.195, 0.8, 0.09, 0.03, 0x4a3826); hut.box(-0.68, 1.2, F - 0.21, 0.03, 0.14, 0.05, 0x26221e);
  // Fenster (axis 0: Vorderwand, 1: Giebelwand Richtung −x): leuchtende Fläche, davor Rahmen, Sprossen und Läden
  const lit = new Build(), win = (x, y, z, w, h, axis) => {
    const at = (u, v, d) => axis ? [x - d, v, z + u] : [x + u, v, z - d], bar = (u, v, su, sv, hex, d = 0.04, t = 0.05) => { const p = at(u, v, d); hut.box(p[0], p[1], p[2], axis ? t : su, sv, axis ? su : t, hex); };
    const c = (u, v) => { const g = 1 - 0.55 * Math.min(1, Math.hypot(u / w + 0.15, (v - y) / h + 0.1) * 1.5); return [1.25 * g + 0.08, 0.6 * g + 0.03, 0.17 * g + 0.01]; }, n = 4;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const q = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([a, b]) => [(a / n - 0.5) * w, y + (b / n - 0.5) * h]), P = q.map(([u, v]) => at(u, v, 0)), C = q.map(([u, v]) => c(u, v)); for (const t of axis ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) { lit.pos.push(...P[t]); lit.nor.push(...at(0, 0, 1).map((v, i) => v - at(0, 0, 0)[i])); lit.col.push(...C[t]); lit.uv.push(0, 0); } }
    for (const e of [-1, 1]) { bar(e * (w / 2 + 0.03), y, 0.08, h + 0.14, 0x8a7258); bar(0, y + e * (h / 2 + 0.03), w + 0.14, 0.08, 0x8a7258); bar(e * (w / 2 + 0.26), y, 0.36, h + 0.06, 0x4f5a3c, 0.03, 0.04); } bar(0, y, 0.04, h, 0x7a644c, 0.02, 0.03); bar(0, y, w, 0.04, 0x7a644c, 0.02, 0.03);
  };
  win(0.85, 1.42, F - 0.14, 0.8, 0.72, 0); win(-2.06, 1.42, 0.45, 0.7, 0.66, 1);
  hut.box(0.85, 0.52, F - 0.42, 1.3, 0.07, 0.3, 0x86705a); for (const e of [-1, 1]) hut.box(0.85 + e * 0.5, 0.39, F - 0.42, 0.08, 0.2, 0.26, 0x6b5540);        // Bank unter dem Fenster
  for (let r = 0; r < 4; r++) for (let k = 0; k < 6; k++) { const x = -1.82 + k * 0.115, y = 0.36 + r * 0.115; logs.disc('z', x, y, F - 0.35, 0.056, 0.056, 0.34, 6, 0x6a5846); }                   // Brennholz an der Wand
  spot(logs.geo(0.5), mats.bark, HUT); spot(hut.geo(0.6), mats.plank, HUT); spot(stone.geo(0.6), mats.rock, HUT); const glow = spot(lit.geo(), new THREE.MeshBasicMaterial({ vertexColors: true }), HUT); glow.receiveShadow = false; cast.pop();
  /* Holzstapel zwischen zwei Pfählen, Stirnseiten mit Jahresringen */
  const pile = new Build(SCALE.bark), cuts = new Build();
  for (let r = 0; r < 4; r++) for (let k = 0; k < 5 - r; k++) {
    const y = 0.18 + r * 0.275, z = (k - (4 - r) / 2) * 0.32, q = 0.145 + 0.02 * Math.sin(r * 5 + k * 3), d = 0.05 * Math.sin(k * 4 + r * 7);
    pile.disc('x', d, y, z, q, q, 2.5, 10, [0x6b5644, 0x5f4d3d, 0x75604c][(r + k) % 3]); for (const e of [-1, 1]) cutFace(cuts, 'x', d + e * 1.252, y, z, q * 0.97, 10, e, (r * 2 + k) % 3 ? 0xb0946c : 0xc4a67a);
  }
  for (const x of [-0.8, 0.8]) for (const e of [-1, 1]) pile.tube([[x, -0.2, e * 0.82], [x, 0.7, e * 0.85]], 0.045, 6, 0x5a4a3b);
  spot(pile.geo(0.5), mats.bark, PILE); spot(cuts.geo(), mats.cut, PILE); spot(ends.geo(), mats.cut, HUT);
}

/* ---------- Anker: dicke Pfosten und kräftige Einzelbäume mit Gurt auf Angriffshöhe ---------- */
function addAnchors(scene, anchors, mats, cast) {
  const set = { bark: new Build(SCALE.bark), leaf: new Build(), wood: new Build(SCALE.wood), cut: new Build() }, { bark, leaf, wood, cut } = set, strap = new Build(), crown = new Build(); CROWNS.anchor(crown);
  for (const { type, x, y, z, h, r, draw } of anchors) {
    if (!draw) continue;
    const y0 = y - h;
    if (type === 'tree') {                                   // Stamm behält bis über den Gurt seine volle Stärke, deutlich dicker als die Randbäume
      const ring = (q, f, lobe = 0) => Array.from({ length: 12 }, (_, i) => { const a = i / 12 * Math.PI * 2, k = r * f * (1 + lobe * (0.5 + 0.5 * Math.cos(a * 4 + x))); return [x + Math.cos(a) * k, y0 + q, z + Math.sin(a) * k]; });
      bark.round('y', x, z, 3).loft([ring(-0.35, 1.3, 0.6), ring(0.05, 1.16, 0.4), ring(0.45, 1.05, 0.06), ring(1.3, 1), ring(4.9, 0.8), ring(9.8, 0.25)], 0x6f5f4e, false);
      const yaw = x * 1.7 + z, c = Math.cos(yaw), s = Math.sin(yaw); leaf.add(crown, p => [x + p[0] * c + p[2] * s, y0 + p[1], z - p[0] * s + p[2] * c]);
      strap.disc('y', x, y + 0.24, z, r * 1.075, r * 1.07, 0.05, 14, WHITE);                                               // weiße Forstmarke
    } else {
      wood.disc('y', x, y0 + 0.4, z, r * 1.03, r * 0.94, 1.6, 12, 0x8b7253).disc('y', x, y0 + 1.215, z, r * 0.94, r * 0.8, 0.03, 12, 0x8b7253); cutFace(cut, 'y', x, y0 + 1.232, z, r * 0.8, 12, 1);
    }
    strap.disc('y', x, y, z, r * 1.12, r * 1.12, 0.13, 14, 0xb4482a); strap.box(x, y, z - r * 1.12, 0.1, 0.09, 0.04, 0x8d8a82);
  }
  if (!strap.pos.length) return;
  for (const k in set) if (set[k].pos.length) { const m = new THREE.Mesh(set[k].geo(k === 'leaf' || k === 'cut' ? 1 : 0.5), mats[k]); m.receiveShadow = k !== 'leaf'; scene.add(m); cast.push(m); }
  const m = new THREE.Mesh(strap.geo(0.6), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 })); m.receiveShadow = true; scene.add(m);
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
