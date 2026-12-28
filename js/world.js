/* =====================================================================
   Darstellung: Renderer, Gelände, Schlamm-Mesh, Winden-Anker und Seil, für jede Karte gleich.
   Bodenfarbe und Bauten der Karten: forst.js, taigalook.js, yardlook.js (eigener Hof).
   Fahrzeuge: vehicles.js, Wald: forest.js, Baukasten: geo.js, Texturen: textures.js, Himmel und Licht: sky.js,
   Bodenshader: ground.js, Matsch am Auto: dirt.js, Partikel: effects.js.
   ===================================================================== */
import { lerp, smooth } from './config.js';
import { CELL, N, MUD_X0, MUD_Z0, EDGE, prepareLook } from './mudpatch.js';
import { Build, setThree } from './geo.js';
import { createEffects } from './effects.js';
import { createTextures } from './textures.js';
import { createSky, tuneShadows } from './sky.js';
import { createGround } from './ground.js';
import { createForest, sceneryMaterials, cutFace, CROWNS, SCALE } from './forest.js';
import { makeCar, makeContact, makeTrailer, makeBed } from './vehicles.js';
import { WHITE } from './props.js';
import { createWoodLook } from './woodlook.js';
import { cutObstacles } from './harvest.js';
import { map } from './maps.js';
import * as forst from './forst.js';
import * as taiga from './taigalook.js';
import * as hof from './yardlook.js';

/* Aussehen je Karte: groundColor(x, z, out), chunks(), landmarks() und bei verschieden feinen Stücken seam(), dazu structures() für Bauten, die sich im laufenden Spiel ändern. Alles Übrige liest world.js aus map (maps.js) */
const LOOKS = { forst, taiga, hof };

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
    ({ type, name, x, y: map.hardHeight(x, z) + h, z, h, r, draw }));
}
/* Anker sind auch Hindernisse. Über anchor erkennt die Winde ihren eigenen Pfosten. */
export const anchorObstacles = anchors => anchors.map(a => ({ x: a.x, z: a.z, r: a.r, top: a.y - a.h + (a.type === 'tree' ? 6 : 1.25), kind: a.type === 'tree' ? 'Baumstamm' : 'Pfosten', anchor: a }));

/* Baut die komplette Szene der gewählten Karte (map). boot = Dauer der Texturen und der gebackenen Umgebung in ms.
   tex: fertige Texturen einer früheren Karte, sie gelten für alle. dispose() gibt alles Übrige wieder frei. */
export function createWorld(mud, renderer, { anchors: anchorList = [], tex = createTextures(THREE, renderer) } = {}) {
  const look = LOOKS[map.key], scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(46, 2, 0.1, map.biome.far);
  const t0 = performance.now(), sky = createSky(THREE, scene, renderer, tex, map.biome), boot = { textures: tex.ms, sky: performance.now() - t0 }, t1 = performance.now();
  const obstacles = map.obstacles(), ground = createGround(THREE, tex, sky.glossy), mats = sceneryMaterials(THREE, tex);
  const far = map.coarse ? createCoarse(map.coarse) : null;
  const land = addTerrain(scene, mud, ground, look, far), pits = addMud(scene, mud, ground, look, far), wood = [], forest = createForest(THREE, scene, mats, wood);
  const river = addWater(scene, ground); addBumps(scene, mats, wood); look.landmarks(THREE, scene, mats, wood); const parts = look.structures ? look.structures(THREE, scene, mats, wood) : null; let casting = true;
  const anchors = createAnchors(anchorList); obstacles.push(...anchorObstacles(anchors), ...cutObstacles()); addAnchors(scene, anchors, mats, wood); const lumber = createWoodLook(THREE, scene, mats, forest, wood);
  const models = { starter: makeCar(THREE, scene, 'starter', tex, sky.glossy), fourby: makeCar(THREE, scene, 'fourby', tex, sky.glossy), ural: makeCar(THREE, scene, 'ural', tex, sky.glossy) }, effects = createEffects(THREE, scene, map.water.length > 0), trailer = makeTrailer(THREE, scene, tex, sky.glossy, mats); makeBed(THREE, models.ural, mats);
  /* Stufe 0 hoch, 1 mittel, 2 niedrig. Wird nur beim Wechsel gerufen, danach übersetzt Three.js die betroffenen Shader neu. */
  function setLevel(level) {
    const cast = sky.setLevel(level), low = level > 1, { view } = map.biome; if (view) { camera.far = view[level]; camera.updateProjectionMatrix(); sky.resize(view[level]); }
    if (far) far.setLevel(level);
    renderer.shadowMap.type = low ? THREE.BasicShadowMap : THREE.PCFShadowMap;
    casting = cast > 0; for (const m of wood) m.castShadow = casting;
    land.setLevel(low); for (const m of land.meshes) m.castShadow = cast > 1;
    pits.setLevel(low, cast > 0); tex.setLevel(level); river.setLevel(low); effects.setLevel(level); forest.setLevel(level); for (const k in models) models[k].setLevel(low);
    scene.traverse(o => { if (o.material) o.material.needsUpdate = true; });
  }
  /* Vor dem Wechsel der Karte: Speicher der Grafikkarte freigeben. Die gemeinsamen Texturen (tex) bleiben. */
  function dispose() {
    const keep = new Set(tex.all), seen = new Set(), drop = o => { if (o && o.dispose && !seen.has(o) && !keep.has(o)) { seen.add(o); o.dispose(); } };
    scene.traverse(o => {
      if (o.geometry) drop(o.geometry); if (o.isInstancedMesh) drop(o); if (o.customDepthMaterial) drop(o.customDepthMaterial);
      for (const m of [].concat(o.material || [])) { for (const k in m) if (m[k] && m[k].isTexture && k !== 'envMap') drop(m[k]); drop(m); }
    });
    for (const p of mud.tiles) drop(p.wetMap); for (const g of forest.shapes) drop(g); if (parts) for (const o of [...parts.shapes, ...parts.materials]) drop(o); sky.dispose(); renderer.renderLists.dispose();
  }
  setLevel(0); boot.scene = performance.now() - t1;
  return { scene, camera, sky, sun: sky.sun, forest, lumber, obstacles, anchors, models, trailer, effects, river, tex, boot, setLevel, dispose, trim: p => { if (far) far.update(p); }, shade: makeContact(THREE, scene, tex), contact: () => makeContact(THREE, scene, tex), rebuild: key => parts.build(key, casting), rope: makeRope(scene, camera) };
}

/* ---------- Weniger Dreiecke in der Ferne: dieselben Punkte, aber nur jeder zweite oder vierte wird verbunden ----------
   Entlang der Ränder füllen flache Fächer den Unterschied zur feinen Kante, dadurch klafft nie ein Spalt zum Nachbarstück. */
function coarseIndex(NX, NZ, k) {
  const idx = [], W = NX + 1, at = (i, j) => j * W + i;
  for (let j = 0; j < NZ; j += k) for (let i = 0; i < NX; i += k) { const a = at(i, j), b = at(i, j + k), c = at(i + k, j), d = at(i + k, j + k); idx.push(a, b, c, c, b, d); }
  const fan = (n, f) => { for (let s = 0; s < n; s += k) for (let e = 1; e < k; e++) { const a = f(s), b = f(s + e), c = f(s + e + 1); idx.push(a, b, c, c, b, a); } };
  fan(NX, i => at(i, 0)); fan(NX, i => at(i, NZ)); fan(NZ, j => at(0, j)); fan(NZ, j => at(NX, j)); return new THREE.BufferAttribute(new Uint16Array(idx), 1);
}
function createCoarse(from) {
  const list = [], shared = new Map(); let last = NaN, lastZ = 0, near = from;
  return {
    add(geo, x, z, r, NX, NZ) {
      const key = NX + '×' + NZ; if (!shared.has(key)) shared.set(key, [coarseIndex(NX, NZ, 2), coarseIndex(NX, NZ, 4)]);
      list.push({ geo, x, z, r, index: [geo.index, ...shared.get(key)] });
    },
    setLevel(level) { near = from * [1, 0.75, 0.45][level]; last = NaN; },
    update(p) {
      if (Math.abs(p[0] - last) < 2 && Math.abs(p[2] - lastZ) < 2) return; last = p[0]; lastZ = p[2];
      for (const o of list) { const d = Math.max(0, Math.hypot(o.x - p[0], o.z - p[2]) - o.r); o.geo.setIndex(o.index[d < near ? 0 : d < near * 2.6 ? 1 : 2]); }
    }
  };
}

/* ---------- Gelände: Streifen quer zum Weg, einzeln ausblendbar.
   Unter den Schlammkacheln abgesenkt, dort zeichnet MudPatch. ---------- */
/* Ein Stück ist { x, z, nx, nz, step }: Ecke, Anzahl der Quadrate und ihre Kantenlänge */
function addTerrain(scene, mud, ground, { chunks, groundColor, seam }, far) {
  const c = [0, 0, 0, 0], c2 = [0, 0, 0, 0], meshes = [], mats = [ground.ground({}), ground.ground({ plain: true })], grids = new Map(), e = CELL, n = 0.1, { groundHeight } = map;
  const indexOf = (NX, NZ) => {                              // gleiche Stücke teilen sich die Dreiecksliste
    const key = NX + '×' + NZ; if (grids.has(key)) return grids.get(key);
    const idx = new Uint16Array(NX * NZ * 6); let q = 0;
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) { const a = j * (NX + 1) + i, b = a + NX + 1; idx.set([a, b, a + 1, a + 1, b, b + 1], q); q += 6; }
    const index = new THREE.BufferAttribute(idx, 1); grids.set(key, index); return index;
  };
  for (const { x: xs, z: zs, nx: NX, nz: NZ, step: S } of chunks()) {
    const V = (NX + 1) * (NZ + 1), pos = new Float32Array(V * 3), nor = new Float32Array(V * 3), col = new Float32Array(V * 3), splat = new Float32Array(V); let k = 0;
    for (let j = 0; j <= NZ; j++) for (let i = 0; i <= NX; i++, k++) {
      const x = xs + i * S, z = zs + j * S;
      const low = mud.inside(x - n, z - n) && mud.inside(x + n, z + n) && mud.inside(x - n, z + n) && mud.inside(x + n, z - n);
      pos[k * 3] = x; pos[k * 3 + 1] = groundHeight(x, z) - (low ? 1.2 : 0); pos[k * 3 + 2] = z;
      const a = groundHeight(x - e, z) - groundHeight(x + e, z), b = groundHeight(x, z - e) - groundHeight(x, z + e), l = Math.hypot(a, 2 * e, b);
      nor[k * 3] = a / l; nor[k * 3 + 1] = 2 * e / l; nor[k * 3 + 2] = b / l;
      groundColor(x, z, c);
      const s = seam ? seam(x, z, S) : null;
      if (s) {                                               // Nachbarstück ist gröber: auf dessen Kante legen
        const f = s[4], ha = groundHeight(s[0], s[1]), hb = groundHeight(s[2], s[3]); pos[k * 3 + 1] = lerp(ha, hb, f);
        groundColor(s[0], s[1], c); groundColor(s[2], s[3], c2); for (let q = 0; q < 4; q++) c[q] = lerp(c[q], c2[q], f);
      }
      col[k * 3] = c[0]; col[k * 3 + 1] = c[1]; col[k * 3 + 2] = c[2]; splat[k] = c[3];
    }
    const g = new THREE.BufferGeometry();
    for (const [name, d, size] of [['position', pos, 3], ['normal', nor, 3], ['color', col, 3], ['splat', splat, 1]]) g.setAttribute(name, new THREE.BufferAttribute(d, size));
    g.setIndex(indexOf(NX, NZ)); if (far && S < 2) far.add(g, xs + NX * S / 2, zs + NZ * S / 2, Math.hypot(NX, NZ) * S / 2, NX, NZ);
    const mesh = new THREE.Mesh(g, mats[0]); mesh.receiveShadow = true; scene.add(mesh); meshes.push(mesh);
  }
  return { meshes, setLevel(low) { for (const m of meshes) m.material = mats[low ? 1 : 0]; } };
}

/* ---------- Wasserflächen der Karte: Gitter mit der wahren Tiefe je Punkt, nur wo wirklich Wasser steht ---------- */
function addWater(scene, ground) {
  const list = []; if (!map.water.length) return { step() {}, setLevel() {} };
  const mats = [ground.river(false), ground.river(true)], { flow } = ground;
  for (const o of map.water) {
    const wide = o.x1 - o.x0 > 40, S = wide ? 1.28 : 0.4, parts = wide ? 4 : 1, NX = Math.ceil((o.x1 - o.x0) / S / parts), NZ = Math.ceil((o.z1 - o.z0) / S);
    for (let n = 0; n < parts; n++) {
      const V = (NX + 1) * (NZ + 1), pos = new Float32Array(V * 3), nor = new Float32Array(V * 3), deep = new Float32Array(V), col = new Float32Array(V * 4), idx = []; let k = 0;
      for (let j = 0; j <= NZ; j++) for (let i = 0; i <= NX; i++, k++) {
        const x = o.x0 + (n * NX + i) * S, z = o.z0 + j * S, d = deep[k] = o.level - map.groundHeight(x, z); pos[k * 3] = x; pos[k * 3 + 1] = o.level; pos[k * 3 + 2] = z; nor[k * 3 + 1] = 1;
        col.fill(1, k * 4, k * 4 + 3); col[k * 4 + 3] = d <= 0 ? 0 : 0.45 + 0.47 * smooth(0, 0.6, d);
      }
      for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) { const a = j * (NX + 1) + i, b = a + NX + 1; if (Math.max(deep[a], deep[a + 1], deep[b], deep[b + 1]) > 0) idx.push(a, b, a + 1, a + 1, b, b + 1); }
      if (!idx.length) continue; const g = new THREE.BufferGeometry(); for (const [name, d, s] of [['position', pos, 3], ['normal', nor, 3], ['depth', deep, 1], ['color', col, 4]]) g.setAttribute(name, new THREE.BufferAttribute(d, s));
      g.setIndex(idx); const m = new THREE.Mesh(g, mats[0]); m.renderOrder = 2; m.receiveShadow = true; scene.add(m); list.push(m);
    }
  }
  flow.drift.value.set(...map.water[0].flow); let low = false;
  return {
    /* Wellen laufen mit der Fahrzeit, die Ringe um das Auto wachsen mit Tempo und Wattiefe */
    step(car, dt) {
      if (low) return; flow.time.value = (flow.time.value + dt) % 3600; const w = flow.wake.value, want = Math.min(1, car.wade * 3) * Math.min(1, 0.12 + Math.abs(car.speed) * 0.45);
      w.set(car.p[0], car.p[2], w.z + (want - w.z) * Math.min(1, dt * 3), 0);
    },
    setLevel(l) { low = l; for (const m of list) { m.material = mats[l ? 1 : 0]; m.receiveShadow = !l; } }
  };
}

/* ---------- Schlamm-Mesh: Höhen, Farben und Nässekarte schreibt refreshPatch() in mudpatch.js ---------- */
function addMud(scene, mud, ground, { groundColor }, far) {
  const V = N + 1, c = [0, 0, 0, 0], q0 = [0, 0, 0, 0], sum = [0, 0, 0, 0], pits = [];
  for (const p of mud.tiles) {
    const g = new THREE.BufferGeometry(), pos = new Float32Array(V * V * 3), uv = new Float32Array(V * V * 2), splat = new Float32Array(V * V), idx = new Uint16Array(N * N * 6), widx = [];
    p.dry = new Float32Array(V * V * 3); prepareLook(mud, p);
    let q = 0;
    for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
      const k = j * V + i, x = p.x0 + i * CELL, z = p.z0 + j * CELL;
      pos[k * 3] = x; pos[k * 3 + 2] = z; uv[k * 2] = (0.5 + (N - 1) * i / N) / N; uv[k * 2 + 1] = (0.5 + (N - 1) * j / N) / N;   // Punkt 0 und 64 liegen genau auf den Randtexeln
      groundColor(x, z, c);
      // Zum offenen Rand hin auf die gröbere Farbgebung des Geländes überblenden, sonst zeichnet sich die Kachel ab
      const d = Math.min(p.open[0] ? i : 99, p.open[1] ? N - i : 99, p.open[2] ? j : 99, p.open[3] ? N - j : 99), f = smooth(0, 10, d);
      if (f < 1) {
        const a = Math.min(N - EDGE, i - i % EDGE), b = Math.min(N - EDGE, j - j % EDGE), u = (i - a) / EDGE, v = (j - b) / EDGE; sum.fill(0);
        for (const [e, h, w] of [[0, 0, (1 - u) * (1 - v)], [1, 0, u * (1 - v)], [0, 1, (1 - u) * v], [1, 1, u * v]]) if (w > 0) { groundColor(p.x0 + (a + e * EDGE) * CELL, p.z0 + (b + h * EDGE) * CELL, q0); for (let n = 0; n < 4; n++) sum[n] += w * q0[n]; }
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
    if (far) far.add(g, p.x0 + N * CELL / 2, p.z0 + N * CELL / 2, N * CELL * 0.7, N, N);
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
  const { slabShape } = map;
  const P = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), T = new THREE.Vector3();
  // Wurzeln: Oberkante liegt genau auf dem Höcker der Physik, Enden tauchen in den Boden
  const rb = new Build(3).round('x', 0, 0, 1), ring = (x, r) => Array.from({ length: 9 }, (_, i) => { const a = i / 9 * Math.PI * 2; return [x, Math.sin(a) * r, Math.cos(a) * r + 0.05 * Math.sin(x * 9)]; });
  rb.loft([ring(-0.5, 0.5), ring(-0.3, 0.9), ring(-0.1, 1), ring(0.12, 0.92), ring(0.32, 1), ring(0.5, 0.5)], 0x5e4835);
  instance(scene, rb.geo(0.3), mats.bark, map.roots, (o, m) => {
    const l = o.len / 2, ax = o.x - o.c * l, az = o.z - o.s * l, bx = o.x + o.c * l, bz = o.z + o.s * l, ya = map.groundHeight(ax, az), yb = map.groundHeight(bx, bz);
    T.set(bx - ax, yb - ya, bz - az); const len = T.length(); Q.setFromUnitVectors(P.set(1, 0, 0), T.normalize());
    m.compose(P.set(o.x, map.groundHeight(o.x, o.z) + o.h - 0.13, o.z), Q, S.set(len, 0.13, 0.17));
  }, cast);
  for (const flat of [false, true]) {
    const sb = new Build(0.6).flat(1), dome = t => Array.from({ length: 12 }, (_, i) => { const a = i / 12 * Math.PI * 2; return [Math.cos(a) * t, slabShape(t, flat) - (t > 0.95 ? 0.25 : 0), Math.sin(a) * t]; });
    sb.loft([dome(1), dome(0.8), dome(0.55), dome(0.3), dome(0.12)], flat ? 0x8b8578 : 0x857f72);
    instance(scene, sb.geo(0.6), mats.rock, map.slabs.filter(o => o.flat === flat), (o, m) => m.compose(P.set(o.x, map.groundHeight(o.x, o.z), o.z), Q.setFromAxisAngle(UP, o.x * 3), S.set(o.r, o.h, o.r)), null);
  }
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
