/* =====================================================================
   Aussehen der Karte „Taiga & Furt“: Bodenfarbe, Geländestücke in drei Feinheiten, Bohlenwege,
   Wegweiser, Checkpoints, Lager am Start, Holzdepot mit Station. Verlauf, Höhen und Hindernisse stehen in taiga.js.
   ===================================================================== */
import { lerp, smooth, clamp, rgb } from './config.js';
import { Build } from './geo.js';
import { CELL, EDGE, MUD_X0, MUD_Z0 } from './mudpatch.js';
import { cutFace, SCALE } from './forest.js';
import { labels, post, board, WOOD, DARK, OLD, AMBER } from './props.js';
import { map } from './maps.js';
import { MOOR_X, DAM_X, LEG1_X, LEG2_X, TUSSOCKS, riverZ, near, beyond, land } from './taiga.js';

/* ---------- Bodenfarbe: graubraune feuchte Spur, blasses Moos und Flechten, Kies am Fluss, Torf im Moor, Fels im Anstieg ---------- */
const TRACK = rgb(0x6e6355), TRACK2 = rgb(0x4f473c), MOSS = rgb(0x5d6247), LICHEN = rgb(0x8b8d76), HEATH = rgb(0x55493a), GRAVEL = rgb(0x7c786c), SILT = rgb(0x4b463a), PEAT = rgb(0x2b241c), SPHAG = rgb(0x5e5a35), STONE = rgb(0x807b71), CUT = rgb(0x665a4b), WET = rgb(0x383027);
const mix = (out, c, t, k = 1) => { for (let n = 0; n < 3; n++) out[n] += (c[n] * k - out[n]) * t; };
export function groundColor(x, z, out) {
  const n = clamp(0.5 + 0.28 * Math.sin(x * 0.55 + 1.7 * Math.sin(z * 0.23)) + 0.22 * Math.sin(z * 0.9 + x * 1.7), 0, 1), big = clamp(0.5 + 0.3 * Math.sin(x * 0.13 + 1.4 * Math.sin(z * 0.09)) + 0.25 * Math.sin(z * 0.17 - x * 0.07), 0, 1);
  const h = near(x, z), wob = 0.35 * Math.sin(x * 0.9 + z * 1.1), d = h.d + (h.path ? 0.25 : 0) + wob, g = smooth(1.6, 3.1, d), f = smooth(0.5, 7, h.d - h.w), rut = 0.18 * (1 - smooth(0.25, 0.65, Math.abs(Math.min(d, 3) - 0.85)));
  for (let k = 0; k < 3; k++) out[k] = lerp(lerp(MOSS[k], LICHEN[k], smooth(0.5, 0.85, big) * (0.45 + 0.55 * n)), HEATH[k], smooth(0.55, 0.15, big) * 0.6 * f) * (0.86 + 0.28 * n);
  mix(out, TRACK, (1 - g), 0.88 + 0.2 * n); mix(out, TRACK2, (1 - g) * n * 0.7); for (let k = 0; k < 3; k++) out[k] *= 1 - rut * (1 - g); out[3] = Math.max(g, f * 0.8);
  if (z > 92 && z < 146) { const e = 1 - smooth(11.5, 17, Math.abs(z - riverZ(x)) + wob * 2); if (e > 0) { mix(out, GRAVEL, e, 0.75 + 0.45 * n); mix(out, SILT, e * smooth(0.05, -0.5, land(x, z)), 0.8 + 0.3 * n); out[3] *= 1 - 0.85 * e; } }
  if (z > 306 && z < 384) {
    const u = x - MOOR_X, e = (1 - smooth(9.4, 13, Math.abs(u) + wob)) * smooth(311, 316, z) * (1 - smooth(373, 379, z)); if (e > 0) { mix(out, PEAT, e, 0.8 + 0.5 * n); let t = smooth(7.8, 9.6, Math.abs(u)); for (const [c, o, r] of TUSSOCKS) t = Math.max(t, 1 - smooth(0.35, 0.85, Math.hypot(z - c, u - o) / r)); mix(out, SPHAG, e * t * 0.75, 0.75 + 0.5 * n); out[3] = lerp(out[3], t, e); }
  }
  if (z > 412 && z < 461) { const u = Math.abs(x - DAM_X), e = (1 - smooth(4.6, 7, u + wob)) * smooth(415, 419, z) * (1 - smooth(454, 458, z)); if (e > 0) { mix(out, PEAT, e, 0.8 + 0.5 * n); mix(out, SPHAG, e * smooth(3.4, 4.6, u) * 0.7, 0.8 + 0.4 * n); out[3] = lerp(out[3], smooth(3.2, 4.4, u), e); } }
  if (z > 484 && z < 556 && x > -4 && x < 56) {              // Anstieg: Rohboden, steinige Böschung, feuchte Rillen
    const e = smooth(485, 492, z) * (1 - smooth(6, 11, h.d)) * (1 - smooth(549, 555, z) * 0.6), wall = smooth(3.1, 4.4, h.d); mix(out, CUT, e * 0.8, 0.85 + 0.3 * n); mix(out, STONE, e * Math.max(wall * 0.55, 0.5 * (1 - smooth(3, 5, Math.abs(x - LEG2_X)))) * n, 0.9 + 0.2 * n);
    const cut = smooth(0.03, 0.18, map.pitDepth(x, z)); mix(out, WET, cut); out[3] *= 1 - 0.8 * e * (1 - smooth(4.5, 7.5, h.d));
  }
  if (z > 484 && z < 540 && x > LEG1_X + 6 && x < LEG2_X - 6) { mix(out, STONE, 0.5 * smooth(0.45, 0.8, n), 0.85); }     // Geröll zwischen den Schenkeln
  return out;
}

/* ---------- Gelände: nah am Weg 0,64 m, dahinter 1,28 m, weit draußen 2,56 m ----------
   seam() legt Randpunkte auf die Gerade des gröberen Nachbarn, dadurch klafft an keiner Grenze ein Spalt. */
const S = CELL * EDGE, C = 32 * S, X0 = MUD_X0 - 4 * C, Z0 = MUD_Z0 - 3 * C, NX = 12, NZ = 32;
let steps = null;
function stepOf(i, j) { return i < 0 || j < 0 || i >= NX || j >= NZ ? 0 : steps[j * NX + i]; }
function plan() {
  steps = new Float32Array(NX * NZ);
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
    let d = 99; for (let b = 0; b <= 4; b++) for (let a = 0; a <= 4; a++) d = Math.min(d, beyond(X0 + (i + a / 4) * C, Z0 + (j + b / 4) * C));
    const cx = X0 + (i + 0.5) * C, cz = Z0 + (j + 0.5) * C, pit = map.tiles.some(([tx, tz]) => Math.abs(MUD_X0 + (tx + 0.5) * C / 2 - cx) < C * 0.8 && Math.abs(MUD_Z0 + (tz + 0.5) * C / 2 - cz) < C * 0.8);
    steps[j * NX + i] = pit || d < 6.5 ? S : d < 30 ? S * 2 : S * 4;
  }
}
export function chunks() {
  plan(); const out = [];
  for (let j = 0; j < NZ; j += 2) for (let i = 0; i < NX; i += 2) {
    if ([0, 1].every(b => [0, 1].every(a => stepOf(i + a, j + b) === S * 4))) { out.push({ x: X0 + i * C, z: Z0 + j * C, nx: 16, nz: 16, step: S * 4 }); continue; }
    for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) { const step = stepOf(i + a, j + b), n = Math.round(C / step); out.push({ x: X0 + (i + a) * C, z: Z0 + (j + b) * C, nx: n, nz: n, step }); }
  }
  return out;
}
/* Liefert für einen Randpunkt [ax, az, bx, bz, Anteil], wenn der Nachbar gröber ist, sonst null */
export function seam(x, z, step) {
  const u = (x - X0) / C, v = (z - Z0) / C, i = Math.round(u), j = Math.round(v), ex = Math.abs(u - i) < 1e-4, ez = Math.abs(v - j) < 1e-4; if (ex === ez) return null;   // innen oder genau auf einer Ecke
  const k = ex ? Math.floor(v) : Math.floor(u), w = ex ? Math.max(stepOf(i - 1, k), stepOf(i, k)) : Math.max(stepOf(k, j - 1), stepOf(k, j)); if (w <= step * 1.01) return null;
  const t = (ex ? z - Z0 : x - X0) / w, a = Math.floor(t + 1e-4), q = t - a; if (q < 1e-3) return null;
  return ex ? [x, Z0 + a * w, x, Z0 + (a + 1) * w, q] : [X0 + a * w, z, X0 + (a + 1) * w, z, q];
}

/* ---------- Bauten ---------- */
export function landmarks(THREE, scene, mats, cast) {
  const { groundHeight, places, CHECKPOINTS, GOAL } = map, { HUT, PILES, BARREL, CAMP, SIGNS, GATE } = places;
  const solid = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; scene.add(m); cast.push(m); return m; };
  const spot = (geo, mat, o, y = groundHeight(o.x, o.z)) => { const m = solid(geo, mat); m.position.set(o.x, y, o.z); m.rotation.y = o.yaw || 0; return m; };

  /* Bohlenwege: jeder Stamm genau da, wo ihn die Physik kennt */
  const log = new Build(1.1).round('x', 0, 0, 1), ring = x => Array.from({ length: 9 }, (_, i) => { const a = i / 9 * Math.PI * 2, r = 1 + 0.04 * Math.sin(i * 2.4); return [x, Math.sin(a) * r, Math.cos(a) * r]; }), ends = new Build(); log.loft([ring(-1), ring(-0.3), ring(0.4), ring(1)], 0xffffff, false); for (const e of [-1, 1]) cutFace(ends, 'x', e, 0, 0, 1, 9, e, 0x9c8767);
  const logGeo = log.geo(0.3), endGeo = ends.geo(), M = new THREE.Matrix4(), P = new THREE.Vector3(), Q = new THREE.Quaternion(), E = new THREE.Euler(), Z = new THREE.Vector3(), tone = new THREE.Color();
  for (const deck of map.decks) for (let from = 0; from < deck.logs.length; from += 40) {
    const part = deck.logs.slice(from, from + 40), a = new THREE.InstancedMesh(logGeo, mats.bark, part.length), b = new THREE.InstancedMesh(endGeo, mats.cut, part.length);
    part.forEach((o, i) => { M.compose(P.set(o.x, o.y - o.r, o.z), Q.setFromEuler(E.set(0.7 * i, -o.skew, Math.atan(o.tilt), 'YZX')), Z.set(o.half, o.r, o.r)); a.setMatrixAt(i, M); b.setMatrixAt(i, M); tone.setRGB(0.2 * o.tint, 0.165 * o.tint, 0.125 * o.tint); a.setColorAt(i, tone); b.setColorAt(i, tone.setScalar(0.75 * o.tint)); });
    for (const m of [a, b]) { m.receiveShadow = true; m.computeBoundingSphere(); scene.add(m); } cast.push(a);
  }

  const b = new Build(SCALE.wood), signs = [];
  /* Baugruppe um y drehen und hinstellen */
  const put = (o, x, y, z, yaw) => { const c = Math.cos(yaw), s = Math.sin(yaw); b.add(o, p => [x + p[0] * c + p[2] * s, y + p[1], z - p[0] * s + p[2] * c]); };
  const text = (t, o, y, dx, w, h, dz = -0.024) => { const c = Math.cos(o.yaw), s = Math.sin(o.yaw); signs.push({ text: t, x: o.x + dx * c + dz * s, y, z: o.z - dx * s + dz * c, w, h, yaw: o.yaw }); };
  // Längshölzer unter den Bohlen, an den Enden sichtbar
  for (const d of map.decks) for (const e of [-1, 1]) { const line = []; for (let k = 0; k < d.n; k += 6) line.push([d.x + e * d.half * 0.72, d.y[k] - 0.4, d.z0 + (k + 0.5) * 0.31]); b.tube(line, 0.1, 6, 0x4a3d30); }
  for (const c of CHECKPOINTS) {
    for (const e of [-1, 1]) { const x = c.x + e * GATE * Math.cos(c.yaw), z = c.z - e * GATE * Math.sin(c.yaw); post(b, x, groundHeight(x, z), z, 0.075, 1.12, OLD, AMBER); }
    const o = { x: c.x - GATE * Math.cos(c.yaw), z: c.z + GATE * Math.sin(c.yaw), yaw: c.yaw }, y = groundHeight(o.x, o.z), s = new Build(SCALE.wood); s.disc('y', -0.02, 0.95, 0.07, 0.04, 0.035, 1.9, 7, OLD); board(s, -0.45, 1.62, 0, 1.02, 0.26, 0.1, WOOD); put(s, o.x, y, o.z, o.yaw); text(c.name, o, y + 1.62, -0.45, 0.96, 0.2);
  }
  // Wegweiser vor beiden Gabelungen: das obere Schild zeigt zur Nebenlinie
  const fork = (o, names) => { const y = groundHeight(o.x, o.z), s = new Build(SCALE.wood); post(s, 0, 0, 0, 0.085, 2.25, OLD); names.forEach(([t, dir], i) => { const h = 1.9 - i * 0.46; board(s, 0, h, -0.11, 1.5 * dir, 0.36, 0.22 * dir, i ? WOOD : 0x90755a); text(t, o, y + h, 0, 1.44, 0.3, -0.134); }); put(s, o.x, y, o.z, o.yaw); };
  fork(SIGNS[0], [['Bohlenspur', -1], ['Furt', 1]]); fork(SIGNS[1], [['Hangweg', 1], ['Moor', -1]]);
  // Zielbogen
  { const y = groundHeight(GOAL.x, GOAL.z), s = new Build(SCALE.wood); for (const e of [-1, 1]) { s.disc('y', e * GATE, 1.6, 0, 0.14, 0.12, 3.6, 10, OLD); s.tube([[e * GATE, 2.6, 0], [e * (GATE - 0.65), 3.28, 0]], 0.055, 6, OLD); }
    s.disc('x', 0, 3.36, 0, 0.12, 0.12, GATE * 2 + 1, 9, OLD); board(s, 0, 3.0, 0, 1.9, 0.38, 0, WOOD); for (const e of [-1, 1]) s.box(e * 0.7, 3.24, 0, 0.03, 0.2, 0.03, DARK); put(s, GOAL.x, y, GOAL.z, GOAL.yaw); text('Holzdepot', GOAL, y + 3.0, 0, 1.8, 0.32); }

  /* Alte Station: langer Bohlenbau mit Blechdach, Laderampe und Funkmast. Bleibt innerhalb der drei Hinderniskreise (r 1,9 bei x = −2, 0, 2) */
  const wall = new Build(SCALE.plank), roof = new Build(SCALE.plank), logs = new Build(SCALE.bark), lit = new Build(), F = -1.45, B = 1.45, y0 = 0.45;
  for (const x of [-3, -1, 1, 3]) for (const z of [F, B]) logs.disc('y', x, 0.1, z, 0.16, 0.15, 1.1, 8, 0x5d4e3f);                                     // steht auf Pfählen
  wall.flat(1).box(0, y0 + 1.15, 0, 6.4, 2.3, B - F, 0x6d5d4c); wall.flat(1).loft([-3.2, 3.2].map(x => [[x, y0 + 2.28, F], [x, y0 + 3.2, 0], [x, y0 + 2.28, B]]), 0x67574a);
  for (const x of [-3.22, 3.22]) for (const z of [F, B]) wall.box(x, y0 + 1.15, z, 0.16, 2.35, 0.16, 0x4e4337);
  for (const e of [-1, 1]) { roof.flat(2).loft([-3.6, 3.6].map(x => [[x, y0 + 3.36, 0], [x, y0 + 3.28, 0], [x, y0 + 2.08, e * 1.95], [x, y0 + 2.16, e * 1.95]]), 0x5a5f5e); for (let k = -5; k <= 5; k++) roof.flat(2).loft([k * 0.68 - 0.02, k * 0.68 + 0.02].map(x => [[x, y0 + 3.41, 0], [x, y0 + 3.35, 0], [x, y0 + 2.15, e * 1.95], [x, y0 + 2.21, e * 1.95]]), 0x6d7371); }
  wall.box(-1.7, y0 + 0.98, F - 0.04, 0.95, 1.95, 0.08, 0x54483a); for (const y of [0.45, 1.5]) wall.box(-1.7, y0 + y, F - 0.1, 0.85, 0.1, 0.04, 0x3e342a);
  wall.flat(0).box(0, y0 - 0.06, F - 0.42, 6, 0.1, 0.8, 0x77664f); for (const y of [0, 1]) wall.box(-1.7, 0.14 + y * 0.16, F - 0.95 + y * 0.2, 1.1, 0.07, 0.26, 0x6b5b47);
  const win = x => { const c = [1.1, 0.62, 0.24], y = y0 + 1.3, w = 0.8, h = 0.66; for (const q of [[-1, -1], [-1, 1], [1, 1], [-1, -1], [1, 1], [1, -1]]) { lit.pos.push(x + q[0] * w / 2, y + q[1] * h / 2, F - 0.02); lit.nor.push(0, 0, -1); lit.col.push(...c.map(v => v * (0.75 + 0.25 * q[1] * q[0]))); lit.uv.push(0, 0); } for (const e of [-1, 1]) { wall.box(x + e * (w / 2 + 0.04), y, F - 0.05, 0.09, h + 0.18, 0.07, 0x8a7a64); wall.box(x, y + e * (h / 2 + 0.04), F - 0.05, w + 0.16, 0.09, 0.07, 0x8a7a64); } wall.box(x, y, F - 0.05, 0.04, h, 0.04, 0x8a7a64); };
  win(0.2); win(1.9); roof.disc('y', 2.2, y0 + 3.5, 0.6, 0.11, 0.11, 1.4, 8, 0x3b3937).disc('y', 2.2, y0 + 4.25, 0.6, 0.18, 0.05, 0.12, 8, 0x3b3937);
  logs.disc('y', -2.9, y0 + 3.6, 1.1, 0.05, 0.03, 5.4, 6, 0x6a6a64); for (const y of [4.6, 5.4]) logs.disc('x', -2.9, y0 + y, 1.1, 0.015, 0.015, 0.9 - 0.3 * (y - 4.6), 4, 0x6a6a64);
  const hy = Math.min(groundHeight(HUT.x - 2, HUT.z), groundHeight(HUT.x + 2, HUT.z), groundHeight(HUT.x, HUT.z)); spot(wall.geo(0.6), mats.plank, HUT, hy); spot(roof.geo(0.6), mats.plank, HUT, hy); spot(logs.geo(0.5), mats.bark, HUT, hy);
  const glow = spot(lit.geo(), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }), HUT, hy); glow.receiveShadow = false; cast.pop();

  /* Holzstapel und Fässer */
  const bark = new Build(SCALE.bark), cuts = new Build(), tin = new Build(1);
  for (const [n, o] of PILES.entries()) {
    const g = groundHeight(o.x, o.z), c = Math.cos(o.yaw), s = Math.sin(o.yaw), turn = p => [o.x + p[0] * c + p[2] * s, g + p[1], o.z - p[0] * s + p[2] * c], p = new Build(SCALE.bark), q = new Build();
    for (let r = 0; r < 4; r++) for (let k = 0; k < 5 - r; k++) { const y = 0.18 + r * 0.275, z = (k - (4 - r) / 2) * 0.32, w = 0.145 + 0.02 * Math.sin(r * 5 + k * 3 + n), d = 0.06 * Math.sin(k * 4 + r * 7 + n); p.disc('x', d, y, z, w, w, 2.7, 9, (r + k + n) % 3 ? 0x685a4c : 0xb9b5a8); for (const e of [-1, 1]) cutFace(q, 'x', d + e * 1.352, y, z, w * 0.97, 9, e, (r * 2 + k) % 3 ? 0xb0946c : 0xc4a67a); }
    for (const x of [-0.8, 0.8]) for (const e of [-1, 1]) p.tube([[x, -0.2, e * 0.84], [x, 0.7, e * 0.87]], 0.045, 6, 0x5a4a3b);
    bark.add(p, turn); cuts.add(q, turn);
  }
  for (const [n, o] of BARREL.entries()) { const y = groundHeight(o.x, o.z), hex = n ? 0x3f5a63 : 0x84462f; tin.disc('y', o.x, y + 0.43, o.z, 0.29, 0.29, 0.88, 14, hex); for (const h of [0.03, 0.3, 0.58, 0.86]) tin.disc('y', o.x, y + h, o.z, 0.305, 0.305, 0.035, 14, hex); }

  /* Lager am Start: Zelt, Feuerstelle, Kisten */
  const cy = groundHeight(CAMP.x, CAMP.z), cloth = new Build(1), T = (x, y, z) => [CAMP.x + x * 0.94 + z * 0.34, cy + y, CAMP.z - x * 0.34 + z * 0.94];
  cloth.loft([-1.5, 1.5].map(z => [T(-1.25, -0.05, z), T(-1.05, 0.55, z), T(0, 1.65, z), T(1.05, 0.55, z), T(1.25, -0.05, z)]), 0x7b7a5c);
  cloth.loft([1.505, 1.53].map(z => [T(-0.5, 0, z), T(0, 1.35, z), T(0.5, 0, z)]), 0x2b2a22);
  for (const z of [-1.55, 1.55]) b.tube([T(0, 0, z), T(0, 1.75, z)], 0.035, 6, OLD);
  b.box(CAMP.x + 2.3, cy + 0.24, CAMP.z - 0.9, 0.8, 0.48, 0.5, 0x77684f, 0.5).box(CAMP.x + 2.2, cy + 0.62, CAMP.z - 0.9, 0.5, 0.28, 0.4, 0x6a5c48, 0.8);
  for (let k = 0; k < 9; k++) { const a = k / 9 * 6.283, x = CAMP.x + 1.6 + Math.cos(a) * 0.5, z = CAMP.z + 3.1 + Math.sin(a) * 0.5; tin.disc('y', x, groundHeight(x, z) + 0.05, z, 0.12, 0.08, 0.16, 6, 0x6d6a63); }
  for (let k = 0; k < 4; k++) { const a = k * 1.6; b.tube([[CAMP.x + 1.6 + Math.cos(a) * 0.36, groundHeight(CAMP.x + 1.6, CAMP.z + 3.1) + 0.03, CAMP.z + 3.1 + Math.sin(a) * 0.36], [CAMP.x + 1.6, groundHeight(CAMP.x + 1.6, CAMP.z + 3.1) + 0.3, CAMP.z + 3.1]], 0.04, 5, 0x2c241d); }

  solid(b.geo(0.6), mats.wood); solid(bark.geo(0.5), mats.bark); solid(cuts.geo(), mats.cut); solid(tin.geo(0.5), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.15 })); solid(cloth.geo(0.6), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  labels(THREE, scene, signs);
}
