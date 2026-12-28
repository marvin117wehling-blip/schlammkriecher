/* =====================================================================
   Wald und Bodenbewuchs: Kiefern, Fichten und Birken, Unterholz, Felsen, Stümpfe, umgefallene Stämme.
   Standorte der Bäume, Felsen und Stümpfe liefert die Karte (map.scenery), dort stehen auch ihre Hindernisse.
   scatter() und trees() hier gelten für den Forstweg, andere Karten bringen eigene mit (maps.js).
   Alles, was hier dazukommt (scatter), ist reine Zierde ohne Hindernis und steht deshalb neben der Spur
   oder so weit draußen, dass kein Auto hinkommt.

   Kronen bestehen aus gebogenen Zweigkarten mit ausgestanztem Blattwerk (Bild foliage). Kein Durchmischen,
   also auch kein Sortieren. Jeder Abschnitt von 40 m hat eigene InstancedMesh, für die Ferne und die
   niedrige Stufe wird nur die Geometrie getauscht (update, setLevel).
   ===================================================================== */
import { clamp, lerp, smooth, rgb } from './config.js';
import { Build } from './geo.js';
import { GAIN, LEAF } from './textures.js';
import { patch } from './ground.js';
import { map } from './maps.js';
import { pitDepth, hollow, twist, trailDist, edgeL, edgeR, SCENERY, HUT, PILE, GOAL } from './track.js';

/* Feste, vom Streckenbau unabhängige Zufallswerte */
export const hash = (a, b, k = 0) => { const s = Math.sin(a * 12.9898 + b * 78.233 + k * 37.719) * 43758.5453; return s - Math.floor(s); };
const list = (n, f) => Array.from({ length: n }, (_, i) => f(i)), TAU = Math.PI * 2;

/* ---------- Zweige ----------
   Karte entlang eines Asts: von p in Richtung a (Azimut), Länge l, Breite w. rise = Steigung am Stamm, sag = Durchhang an der Spitze,
   roll kippt die Karte um den Ast, dadurch ist aus jeder Richtung etwas zu sehen. wide = 3 Punkte je Reihe: die Ränder hängen herab. */
function bough(b, cell, p, a, l, w, rise, sag, roll, segs, wide, c0, c1, out = 0.7) {   // wide: 0 = flach, sonst wie weit die Ränder herabhängen (Anteil der Breite)
  const [u0, v0, u1, v1] = LEAF[cell], ca = Math.cos(a), sa = Math.sin(a), cr = Math.cos(roll), sr = Math.sin(roll), A = rgb(c0), B = rgb(c1), cols = wide ? [-1, 0, 1] : [-1, 1], rows = [];
  for (let k = 0; k <= segs; k++) {
    const t = k / segs, r = l * t * (1 - 0.12 * sag * t), y = p[1] + l * (rise * t - sag * t * t);
    rows.push(cols.map(s => { const q = s * w / 2, d = -Math.abs(s) * w * wide; return { p: [p[0] + ca * r - sa * q * cr, y + q * sr + d, p[2] + sa * r + ca * q * cr], uv: [lerp(u0, u1, (s + 1) / 2), lerp(v0, v1, t)], t }; }));
  }
  const put = q => { const m = Math.hypot(q.p[0] - p[0] * 0.5, q.p[2] - p[2] * 0.5) || 1, n = Math.hypot(1, out), k = 0.25 + 0.75 * q.t; b.pos.push(...q.p); b.nor.push(q.p[0] / m / n, out / n, q.p[2] / m / n); b.col.push(...[0, 1, 2].map(i => lerp(A[i], B[i], k))); b.uv.push(...q.uv); };
  if (b.shade) {                                             // Schattenraute: ein Zweig wirft den Schatten einer schmalen Raute statt der ausgestanzten Karte
    const M = rows.map(q => q[cols.length >> 1].p), o = wide ? [0, 0, 0] : [0, 1, 2].map(i => (rows[0][0].p[i] - rows[0][1].p[i]) / 2), at = t => { const k = Math.min(segs - 1, Math.floor(t * segs)), f = t * segs - k; return [0, 1, 2].map(i => lerp(M[k][i], M[k + 1][i], f) + o[i]); };
    const e = at(0.12), f = at(0.97), h = at(0.55), n = [-sa * w * 0.3 * cr, w * 0.3 * sr, ca * w * 0.3 * cr], L = h.map((v, i) => v - n[i]), R = h.map((v, i) => v + n[i]); b.shade.push(...e, ...L, ...R, ...R, ...L, ...f);
  }
  for (let k = 0; k < segs; k++) for (let i = 0; i + 1 < cols.length; i++) { const a0 = rows[k][i], a1 = rows[k][i + 1], b0 = rows[k + 1][i], b1 = rows[k + 1][i + 1]; for (const q of [a0, b0, a1, a1, b0, b1]) put(q); }
}
/* Stehende Karte: Gras und Farnspitzen */
function blade(b, cell, x, z, a, w, h, lean, c0, c1) {
  const [u0, v0, u1, v1] = LEAF[cell], ca = Math.cos(a), sa = Math.sin(a), A = rgb(c0), B = rgb(c1), P = (s, t) => ({ p: [x + ca * s * w / 2 - sa * lean * t, h * t, z + sa * s * w / 2 + ca * lean * t], uv: [lerp(u0, u1, (s + 1) / 2), lerp(v0, v1, t)], t });
  const q = [P(-1, 0), P(-1, 1), P(1, 0), P(1, 1)]; for (const i of [0, 1, 2, 2, 1, 3]) { const e = q[i]; b.pos.push(...e.p); b.nor.push(0, 1, 0); b.col.push(...(e.t ? B : A)); b.uv.push(...e.uv); }
}
/* Kronen. fine = nah am Weg, sonst einfacher für Ferne und niedrige Stufe. Unterkante bleibt über der Kamera: tiefster Zweig der Kiefer und Birke rund 3,8 m × Größe */
export const CROWNS = {
  anchor(b) { CROWNS.pine(b, true, 5.6, 10, 1.12); },       // Ankerbäume an der Winde: höher angesetzt, der Stamm mit dem Gurt bleibt frei
  pine(b, fine, h0 = 4.5, h1 = 9.4, wide = 1) {
    const n = fine ? 7 : 4; for (let k = 0; k < n; k++) {
      const t = k / (n - 1), y = lerp(h0, h1, t ** 0.92), r = wide * lerp(2.0, 0.8, t ** 1.6) * (k ? 1 : 0.8), m = fine ? (t < 0.8 ? 7 : 5) : 5;
      for (let i = 0; i < m; i++) { const a = (i + k * 0.41 + 0.3 * Math.sin(i * 5 + k)) / m * TAU, l = r * (0.82 + 0.3 * hash(i, k, 1)); bough(b, 'pine', [Math.cos(a) * 0.05, y + 0.25 * (hash(i, k, 2) - 0.5), Math.sin(a) * 0.05], a, l, l * (fine ? 1.1 : 1.4), lerp(0.16, 0.8, t), 0.2, (i % 2 ? 1 : -1) * 0.7, fine ? 2 : 1, 0, 0x2a3222, [0x56664a, 0x4c5c42, 0x606e4c][(i + k) % 3], 0.8); }
    }
  },
  spruce(b, fine) {
    const n = fine ? 11 : 7; for (let k = 0; k < n; k++) {
      const t = k / (n - 1), y = lerp(1.7, 8.25, t ** 0.93), r = lerp(1.95, 0.4, t ** 0.85), m = fine ? (t < 0.6 ? 6 : 5) : 5;
      for (let i = 0; i < m; i++) { const a = (i + k * 0.37 + 0.25 * Math.sin(i * 3 + k * 2)) / m * TAU, l = r * (0.8 + 0.4 * hash(i, k, 3)); bough(b, 'spruce', [0, y + 0.5 * (hash(i, k, 4) - 0.5), 0], a, l, l * (fine ? 0.85 : 1.15) + 0.25, lerp(-0.22, 0.25, t), lerp(0.4, 0.3, t), (i % 2 ? 1 : -1) * (fine ? 0.35 : 0.75), fine ? 2 : 1, fine ? 0.34 : 0, 0x1f2618, [0x4b5836, 0x414e2f, 0x556240][(i + k) % 3], 0.6); }
    }
    for (let i = 0; i < 2; i++) bough(b, 'spruce', [0, 7.9, 0], i * Math.PI / 2 + 0.4, 0.06, 0.5, 20, 0, 0, 1, 0, 0x3b482b, 0x55633a, 1.5);   // Spitze
  },
  birch(b, fine) {
    const n = fine ? 7 : 4; for (let k = 0; k < n; k++) {
      const t = k / (n - 1), y = lerp(4.4, 8.7, t), r = 1.95 * Math.sin(Math.PI * lerp(0.24, 0.86, t)) ** 0.8, m = fine ? 5 : 4;
      for (let i = 0; i < m; i++) { const a = (i + k * 0.45 + 0.3 * Math.sin(i * 4 + k)) / m * TAU, l = r * (0.8 + 0.4 * hash(i, k, 5)); bough(b, 'broad', [Math.cos(a) * 0.04, y, Math.sin(a) * 0.04], a, l, l * (fine ? 1.0 : 1.5), lerp(0.25, 0.8, t), 0.42, (i % 2 ? 1 : -1) * 0.6, fine ? 2 : 1, 0, 0x3a4026, [0x747a42, 0x66733c, 0x877c42][(i + k) % 3], 0.8); }
    }
  }
};
/* Stamm: verjüngt, mit Wurzelanlauf. Höhe 1 = bis zur Spitze, die Kiefer trägt abgestorbene Aststummel unter der Krone */
export const trunkRing = (seg, y, r, lobe) => list(seg, i => { const a = i / seg * TAU, q = r * (1 + lobe * (0.5 + 0.5 * Math.cos(a * 4 + 0.6))); return [Math.cos(a) * q + 0.05 * Math.sin(y * 0.9), y, Math.sin(a) * q + 0.05 * Math.cos(y * 0.7)]; });
function trunk(b, h, r0, r1, seg, fine, hex) {
  const ring = (y, r, lobe) => trunkRing(seg, y, r, lobe);
  b.round('y', 0, 0, 2); b.loft(fine ? [ring(-0.3, r0 * 1.25, 0.7), ring(0.05, r0 * 1.12, 0.45), ring(0.45, r0, 0.08), ring(h * 0.17, r0 * 0.84, 0), ring(h * 0.5, r0 * 0.56, 0), ring(h, r1, 0)] : [ring(-0.3, r0 * 1.15, 0), ring(h, r1, 0)], hex, false);
}
/* Unregelmäßiger Klumpen aus Ringen, danach oben mit Moos eingefärbt (moss) */
function boulder(b, seg, rows, hex) {
  const at = (i, j) => { const v = j / rows * Math.PI * 0.62 - 0.12, a = i / seg * TAU, d = [Math.cos(a) * Math.cos(Math.PI / 2 - v), Math.sin(Math.PI / 2 - v), Math.sin(a) * Math.cos(Math.PI / 2 - v)], n = 0.12 * Math.sin(d[0] * 4.1 + d[1] * 2.3) + 0.1 * Math.sin(d[2] * 5.3 - d[0] * 3.1 + 1) + 0.07 * Math.sin(d[1] * 9 + d[2] * 7.7 + d[0] * 5), k = 0.92 + n; return [d[0] * k * 0.98, d[1] * k * 1.02, d[2] * k * 0.92]; };
  const rings = list(rows + 1, j => list(seg, i => at(i, j || 0.02))).reverse(); b.round('y', 0, 0, 3); return b.loft(rings, hex, true);
}
/* Moos auf allem, was nach oben zeigt, mit unregelmäßigem Rand */
function moss(g, hex, lo, hi, amount = 0.85) {
  const P = g.attributes.position.array, N = g.attributes.normal.array, C = g.attributes.color.array, m = rgb(hex);
  for (let i = 0; i < P.length; i += 3) { const t = amount * smooth(lo, hi, N[i + 1] + 0.22 * Math.sin(P[i] * 7 + P[i + 2] * 5) + 0.12 * Math.sin(P[i + 2] * 13 - P[i] * 9)); for (let c = 0; c < 3; c++) C[i + c] = lerp(C[i + c], m[c], t); }
  return g;
}
/* Stirnseite mit Jahresringen: uv legt das Bild cut genau einmal über den Kreis. n = Richtung der Fläche als Achse und Vorzeichen */
export function cutFace(b, axis, x, y, z, r, seg, dir, hex = 0xb0946c) {
  const col = rgb(hex), P = i => { const a = i / seg * TAU, c = Math.cos(a), s = Math.sin(a); return { p: axis === 'x' ? [x, y + c * r, z + s * r] : [x + c * r, y, z + s * r], uv: [0.5 + c * 0.49, 0.5 + s * 0.49] }; }, m = { p: [x, y, z], uv: [0.5, 0.5] }, n = axis === 'x' ? [dir, 0, 0] : [0, dir, 0];
  for (let i = 0; i < seg; i++) { const q = P(i), w = P(i + 1); for (const e of (axis === 'x') === dir > 0 ? [m, q, w] : [m, w, q]) { b.pos.push(...e.p); b.nor.push(...n); b.col.push(...col); b.uv.push(...e.uv); } }
}

/* ---------- Zusätzlicher Bewuchs: reine Rechnung, siehe tests/wald.mjs ----------
   Liefert { grass, fern, log } mit x, z, s, yaw, tint. Reihenfolge ist zufällig, dadurch darf jede Stufe hinten abschneiden. */
export function scatter() {
  let seed = 4711; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, out = { grass: [], fern: [], log: [] }, Z0 = -12, Z1 = GOAL.z + 26;
  const free = (x, z, r) => Math.hypot(x - HUT.x, z - HUT.z) > 3.4 + r && Math.hypot(x - PILE.x, z - PILE.z) > 1.9 + r, item = (x, z, s) => ({ x, z, s, yaw: rnd() * TAU, tint: 0.8 + rnd() * 0.4 });
  const beyond = (x, z) => Math.max(x - edgeL(z), edgeR(z) - x), wet = (x, z) => pitDepth(x, z) > 0 || pitDepth(x - 0.6, z) > 0 || pitDepth(x + 0.6, z) > 0 || pitDepth(x, z - 0.6) > 0 || pitDepth(x, z + 0.6) > 0;
  for (let n = 0; n < 9000 && out.grass.length < 3300; n++) {
    const z = lerp(Z0, Z1, rnd()), x = (rnd() < 0.5 ? edgeL(z) - 2.4 + rnd() * 6.5 : edgeR(z) + 2.4 - rnd() * 6.5), d = trailDist(x, z), steep = hollow(z) + twist(z) > 0, off = beyond(x, z);
    if (d < 2.35 || wet(x, z) || !free(x, z, 0) || (steep && off < 1.7) || rnd() > 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(x * 0.8 + 2 * Math.sin(z * 0.31)))) continue;
    out.grass.push(item(x, z, lerp(0.55, 1.1, smooth(2.35, 4.6, d)) * (0.75 + 0.5 * rnd()) * (steep ? 0.7 : 1)));
  }
  for (let n = 0; n < 420; n++) {                            // Farne stehen in Gruppen
    const z = lerp(Z0, Z1, rnd()), left = rnd() < 0.5, off = 0.7 + rnd() ** 1.4 * 7.5, x = left ? edgeL(z) + off : edgeR(z) - off;
    for (let k = 0, m = 1 + rnd() * 3 | 0; k < m; k++) { const a = x + (rnd() - 0.5) * 1.8, b = z + (rnd() - 0.5) * 1.8, o = beyond(a, b); if (o < 0.6 || trailDist(a, b) < 3 || (hollow(b) + twist(b) > 0 && o < 2) || wet(a, b) || !free(a, b, 0.4)) continue; out.fern.push(item(a, b, 0.65 + rnd() * 0.55)); }
  }
  for (let n = 0; n < 400 && out.log.length < 22; n++) {     // Stämme: außer Reichweite, das Auto kommt höchstens 5 m über den Korridor hinaus
    const z = lerp(4, GOAL.z + 8, rnd()), left = rnd() < 0.5, o = item(left ? edgeL(z) + 8.8 + rnd() * 3 : edgeR(z) - 8.8 - rnd() * 3, z, 0.75 + rnd() * 0.5), c = Math.cos(o.yaw) * 2.6 * o.s, s = -Math.sin(o.yaw) * 2.6 * o.s;
    if ([-1, -0.5, 0, 0.5, 1].some(t => beyond(o.x + c * t, o.z + s * t) < 6.6 || !free(o.x + c * t, o.z + s * t, 1)) || ['pine', 'spruce'].some(k => SCENERY[k].some(p => { const dx = p.x - o.x, dz = p.z - o.z, l = clamp((dx * c + dz * s) / (c * c + s * s), -1, 1); return Math.hypot(dx - c * l, dz - s * l) < 0.75; }))) continue;
    out.log.push({ ...o, dx: c, dz: s });
  }
  return out;
}
/* Baumart: Kiefernplätze am Weg werden zum Teil Birken (gleicher Stammradius, gleiches Hindernis). near = nah genug für die feine Krone und für Schatten auf dem Weg,
   lift = Krone und Stamm höher (m), wo die Verfolgerkamera dicht vorbeikommt */
export function trees() {
  const all = []; for (const k of ['pine', 'spruce']) for (const o of SCENERY[k]) { const off = Math.max(o.x - edgeL(o.z), edgeR(o.z) - o.x); all.push({ ...o, kind: k === 'pine' && hash(o.x, o.z) < 0.27 ? 'birch' : k, near: off < 9.5, lift: k === 'pine' && trailDist(o.x, o.z) < 5 ? 1.2 : 0 }); }
  return all;
}

/* ---------- Materialien der Kulisse. bumpScale ist die Tiefe des Reliefs in Metern ---------- */
export function sceneryMaterials(THREE, tex) {
  const std = (t, bump) => { const m = new THREE.MeshStandardMaterial({ vertexColors: true, map: t.color, bumpMap: t.detail, bumpScale: bump, roughnessMap: t.detail }); m.color.setScalar(GAIN); return m; };
  /* Blattwerk: ausgestanzt statt durchsichtig. Die Normalen der Krone gelten für beide Seiten einer Karte, sonst wäre jede zweite schwarz. */
  const leaf = new THREE.MeshLambertMaterial({ vertexColors: true, map: tex.foliage.color, alphaTest: 0.5, side: THREE.DoubleSide }); leaf.color.setRGB(...map.biome.leaf.map(v => v * GAIN));
  leaf.onBeforeCompile = s => { s.fragmentShader = patch(s.fragmentShader, [['#include <normal_fragment_begin>', 'float faceDirection = 1.0; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;'],
    ['#include <color_fragment>', 'diffuseColor.rgb *= clamp(vColor, 0.0, 0.3);']]); };               // Winzige ferne Dreiecke rechnen am Rand sonst Farben weit über ihre Eckwerte hinaus und funkeln
  leaf.customProgramCacheKey = () => 'laub';
  return { bark: std(tex.bark, 0.03), wood: std(tex.wood, 0.008), plank: std(tex.planks, 0.012), rock: std(tex.rock, 0.06), cut: std(tex.cut, 0.006), leaf, ...(map.birchBark ? { birch: std(tex.birch, 0.012) } : {}) };
}
export const SCALE = { bark: 0.8, rock: 0.55, wood: 1.1, plank: 0.72 };   // Kacheln je Meter

/* Anteil des Unterholzes je Qualitätsstufe und wie weit es gezeichnet wird (Abstand des Abschnitts zum Auto in m) */
const LEVELS = [{ plants: 1, reach: 46, fine: 34 }, { plants: 0.6, reach: 38, fine: 22 }, { plants: 0.28, reach: 28, fine: -1 }];
export const STEM = { pine: { h: 9.2, r: 0.205, hex: 0x635648 }, spruce: { h: 8.2, r: 0.195, hex: 0x524940 }, birch: { h: 8.6, r: 0.19, hex: 0x9c978b } };
const ZONE = 40;

/* cast: Körper, die Schatten werfen dürfen (siehe setLevel in world.js) */
export function createForest(THREE, scene, mats, cast) {
  const { hardHeight, groundHeight, scenery } = map, WX = map.zone;
  const m = new THREE.Matrix4(), col = new THREE.Color(), P = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), T = new THREE.Vector3(), zones = new Map(), cuts = new Map();
  /* Abschnitte: 40 m entlang z. Breite Karten teilen zusätzlich in x (map.zone), sonst liegt die Mitte dort immer beim Auto. */
  const key = o => `${Math.floor(o.x / WX)}|${Math.floor(o.z / ZONE)}`, wide = o => `${Math.floor(o.x / WX / 2)}|${Math.floor(o.z / ZONE / 2)}`;
  const zone = o => { const k = key(o); if (!zones.has(k)) zones.set(k, { mid: (Math.floor(o.z / ZONE) + 0.5) * ZONE, midX: WX < 1e6 ? (Math.floor(o.x / WX) + 0.5) * WX : null, swap: [], plants: [] }); return zones.get(k); };
  const stand = o => m.compose(P.set(o.x, hardHeight(o.x, o.z) + (o.dy || o.lift || 0), o.z), Q.setFromAxisAngle(UP, o.yaw), S.setScalar(o.s));
  const make = (geo, mat, items, { shadow = false, casts = false, place = stand, tint } = {}) => {
    const im = new THREE.InstancedMesh(geo, mat, items.length); items.forEach((o, i) => { im.setMatrixAt(i, place(o)); if (tint) col.setRGB(...tint(o)); else col.setScalar(o.tint || 1); im.setColorAt(i, col); });
    im.receiveShadow = shadow; im.computeBoundingSphere(); scene.add(im); if (casts) cast.push(im);
    items.forEach((o, i) => { const c = cuts.get(o); if (!c) return; c.push({ im, i, was: im.instanceMatrix.array.slice(i * 16, i * 16 + 16), crown: place === stand }); if (!im.userData.wide) { im.userData.wide = true; im.boundingSphere.radius += 9; } });   // fällbarer Baum: Platz merken, Hülle bis zur Fallweite
    return im;
  };
  const split = (items, by_ = key) => { const by = new Map(); for (const o of items) { const k = by_(o); if (!by.has(k)) by.set(k, []); by.get(k).push(o); } return [...by.values()]; };
  const leafy = f => { const b = new Build(); f(b); return b.geo(); };

  /* Kronen tragen ihre Schattenrauten hinten in derselben Geometrie. Beim Zeichnen der Schattenkarte wird nur der Ausschnitt umgestellt:
     kein zusätzlicher Aufruf, und die Karte muss kein Blattwerk mehr abtasten (das hat den Schatten mehrfach so teuer gemacht wie den ganzen übrigen Wald). */
  const leafyCrown = f => {
    const b = new Build(); b.shade = []; f(b); const n = b.pos.length / 3, m = b.shade.length / 3; for (const v of b.shade) b.pos.push(v); for (let i = 0; i < m; i++) { b.nor.push(0, 1, 0); b.col.push(0, 0, 0); b.uv.push(0, 0); }
    const g = b.geo(); g.userData.leaves = n; g.userData.shade = m; g.setDrawRange(0, n); return g;
  };
  const opaque = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  for (const [k, v] of [['map', null], ['alphaTest', 0]]) Object.defineProperty(opaque, k, { get: () => v, set() {} });   // Three.js kopiert vor jedem Schattenbild beides vom Blattwerk herüber, damit wären die Rauten weggestanzt
  const shadeOn = (r, o, c, sc, g) => g.setDrawRange(g.userData.leaves, g.userData.shade), shadeOff = (r, o, c, sc, g) => g.setDrawRange(0, g.userData.leaves);

  /* Stämme: eine Form für alle Arten, Maße und Rindenton kommen je Baum aus Matrix und Farbe */
  const stems = [stemGeo(true), stemGeo(false)];
  function stemGeo(fine) {
    const b = new Build(SCALE.bark); trunk(b, 9, 0.2, 0.05, fine ? 9 : 5, fine, 0xffffff);
    if (fine) for (let i = 0; i < 5; i++) { const a = i * 2.4 + 0.5, y = 3.2 + i * 0.34, c = Math.cos(a), s = Math.sin(a), l = 0.3 + 0.12 * (i % 3); b.tube([[c * 0.12, y, s * 0.12], [c * l, y + 0.05, s * l]], [0.022, 0.007], 4, 0xb8a898); }   // tote Aststummel, über Kopfhöhe der Kamera
    return b.geo(0.5);
  }
  const tone = { pine: rgb(STEM.pine.hex), spruce: rgb(STEM.spruce.hex), birch: rgb(STEM.birch.hex) }, bark = o => tone[o.kind].map(v => v * o.tint);
  const WHITE = rgb(0xc9c7bd), stemAt = o => { const k = STEM[o.kind]; return m.compose(P.set(o.x, hardHeight(o.x, o.z), o.z), Q.setFromAxisAngle(UP, o.yaw), S.set(o.s * k.r / 0.2, (o.s * k.h + o.lift) / 9, o.s * k.r / 0.2)); };
  const crowns = {}; for (const k in STEM) crowns[k] = [leafyCrown(b => CROWNS[k](b, true)), leafyCrown(b => CROWNS[k](b, false))];
  // Auf breiten Karten stehen die Bäume abseits der Wege in viermal so großen Abschnitten: sie wechseln ihre Form nie, das spart Zeichenaufrufe
  const stock = (map.trees || trees)(); for (const p of map.cuts || []) for (const o of p.trees) { stock.push(o); cuts.set(o, []); }
  const parts = WX < 1e6 ? [...split(stock.filter(o => o.near)), ...split(stock.filter(o => !o.near), wide)] : split(stock);
  for (const part of parts) {
    const Z = zone(part[0]), near = part.filter(o => o.near), far = part.filter(o => !o.near);
    // Karten mit eigener Birkenrinde (mats.birch) bekommen für die Birken einen zweiten Satz Stämme
    for (const [mat, own] of mats.birch ? [[mats.bark, o => o.kind !== 'birch'], [mats.birch, o => o.kind === 'birch']] : [[mats.bark, () => true]]) {
      const tint = mat === mats.bark ? bark : o => WHITE.map(v => v * o.tint), a = near.filter(own), b = far.filter(own);
      if (a.length) Z.swap.push([make(stems[0], mat, a, { shadow: true, casts: true, place: stemAt, tint }), stems]);
      if (b.length) make(stems[1], mat, b, { place: stemAt, tint });
    }
    for (const k in crowns) for (const [l, fine] of [[near, true], [far, false]]) { const own = l.filter(o => o.kind === k); if (!own.length) continue; const im = make(crowns[k][fine ? 0 : 1], mats.leaf, own, { casts: fine }); if (fine) { im.customDepthMaterial = opaque; im.onBeforeShadow = shadeOn; im.onAfterShadow = shadeOff; Z.swap.push([im, crowns[k]]); } }
  }

  /* Unterholz: Reihenfolge der Listen ist zufällig, count schneidet je Stufe hinten ab */
  const tuft = leafy(b => { for (let i = 0; i < 4; i++) blade(b, 'grass', 0.17 * Math.cos(i * 2.1), 0.17 * Math.sin(i * 2.1), i * 0.8 + 0.2, 0.62, 0.34 - 0.05 * (i % 2), 0.05, 0x35381f, i % 2 ? 0x6e6c44 : 0x5c653a); });
  const fern = leafy(b => { for (let i = 0; i < 7; i++) { const a = i / 7 * TAU + 0.3 * Math.sin(i * 3), l = 0.72 * (0.8 + 0.35 * hash(i, 9)); frond(b, a, l, 0.3, i % 2 ? 0x5e6b3c : 0x515f34); } });
  function frond(b, a, l, w, hex) {                          // Farnfeld liegt quer im Bild: Länge entlang u
    const [u0, v0, u1, v1] = LEAF.fern, A = rgb(0x333a1e), B = rgb(hex), ca = Math.cos(a), sa = Math.sin(a), row = t => { const r = l * Math.sin(t * 1.35) * 0.95, y = 0.02 + l * (1.05 * t - 0.95 * t * t); return [-1, 1].map(s => ({ p: [ca * r - sa * s * w / 2, y, sa * r + ca * s * w / 2], uv: [lerp(u0, u1, t), lerp(v0, v1, (s + 1) / 2)], t })); };
    for (const [t0, t1] of [[0, 0.5], [0.5, 1]]) { const [a0, a1] = row(t0), [b0, b1] = row(t1); for (const q of [a0, b0, a1, a1, b0, b1]) { b.pos.push(...q.p); b.nor.push(0, 1, 0); b.col.push(...[0, 1, 2].map(i => lerp(A[i], B[i], q.t))); b.uv.push(...q.uv); } }
  }
  const shrub = leafy(b => { for (let k = 0; k < 2; k++) for (let i = 0; i < 5 - k; i++) { const a = (i + k * 0.5) / (5 - k) * TAU, l = 0.68 - 0.16 * k; bough(b, 'broad', [0, 0.02 + 0.08 * k, 0], a + 0.2 * Math.sin(i * 7), l, l * 0.95, 0.55 + 0.75 * k, 0.45, (i % 2 ? 1 : -1) * 0.45, 2, 0, 0x272d18, [0x55633a, 0x495733, 0x64683c][i % 3], 1.4); } });
  const more = (map.scatter || scatter)(), low = o => { o.dy = -0.04; return o; };
  for (const [geo, items] of [[tuft, more.grass], [fern, more.fern], [shrub, scenery.bush]]) for (const part of split(items.map(o => low({ ...o })))) { part.sort((a, b) => hash(a.x, a.z, 7) - hash(b.x, b.z, 7)); const im = make(geo, mats.leaf, part, { shadow: true }); zone(part[0]).plants.push({ im, n: part.length }); }

  /* Felsen und Stümpfe: Größe wie ihre Hindernisse in track.js */
  const rock = new Build(SCALE.rock); boulder(rock, 14, 7, 0x827d71); const rockGeo = moss(rock.geo(0.72), 0x4b5429, 0.45, 0.95);
  for (const part of split(scenery.rock)) make(rockGeo, mats.rock, part, { shadow: true, casts: true });
  const sb = new Build(SCALE.bark), ring = (y, r, lobe) => list(15, i => { const a = i / 15 * TAU, q = r * (1 + lobe * (0.5 + 0.5 * Math.cos(a * 5))); return [Math.cos(a) * q, y + (y > 0.3 ? 0.03 * Math.sin(a * 3) : 0), Math.sin(a) * q]; });
  sb.round('y', 0, 0, 3).loft([ring(-0.25, 0.42, 0.75), ring(0.02, 0.37, 0.6), ring(0.16, 0.315, 0.2), ring(0.43, 0.29, 0.04)], 0x5f4e3e, false);
  const top = new Build(); cutFace(top, 'y', 0, 0.425, 0, 0.292, 15, 1); make(moss(sb.geo(0.5), 0x47502a, 0.05, 0.7, 0.8), mats.bark, scenery.stump, { shadow: true, casts: true }); make(top.geo(), mats.cut, scenery.stump, { shadow: true });

  /* Umgefallene Stämme: liegen am Hang auf, Wurzelteller an einem Ende, oben bemoost */
  const lb = new Build(SCALE.bark), lr = (x, r) => list(10, i => { const a = i / 10 * TAU, q = r * (1 + 0.06 * Math.sin(i * 2.2 + x * 3)); return [x, Math.sin(a) * q, Math.cos(a) * q + 0.07 * Math.sin(x * 1.3)]; });
  lb.round('x', 0, 0, 2).loft([lr(-2.6, 0.2), lr(-1.3, 0.22), lr(0, 0.24), lr(1.4, 0.26), lr(2.2, 0.29), lr(2.5, 0.36)], 0x55483b, true);
  for (let i = 0; i < 9; i++) { const a = i / 9 * TAU + 0.2, c = Math.cos(a), s = Math.sin(a), l = 0.55 + 0.3 * hash(i, 3); lb.tube([[2.35, s * 0.2, c * 0.2], [2.62, s * l * 0.7, c * l * 0.7], [2.55 + 0.2 * hash(i, 5), s * l, c * l]], [0.08, 0.05, 0.015], 5, 0x4a3c2e); }
  for (const [x, a, l] of [[-1.9, 1.1, 0.7], [-0.8, 2.3, 0.55], [0.3, 0.8, 0.45], [-1.4, 2.0, 0.4]]) lb.tube([[x, Math.sin(a) * 0.15, Math.cos(a) * 0.15], [x - 0.25, Math.sin(a) * l, Math.cos(a) * l]], [0.045, 0.012], 5, 0x5d4f41);
  make(moss(lb.geo(0.5), 0x4a5528, 0.25, 0.8), mats.bark, more.log, { shadow: true, casts: true, place: o => {
    const c = o.dx, s = o.dz, ya = groundHeight(o.x - c, o.z - s), yb = groundHeight(o.x + c, o.z + s); T.set(2 * c, yb - ya, 2 * s).normalize(); Q.setFromUnitVectors(P.set(1, 0, 0), T);
    return m.compose(P.set(o.x, Math.max((ya + yb) / 2, groundHeight(o.x, o.z)) + 0.14 * o.s, o.z), Q, S.setScalar(o.s));
  } });

  let L = LEVELS[0], last = NaN, lastX = 0;
  return {
    shapes: [...stems, ...Object.values(crowns).flat()],     // auch die gerade nicht gezeigten, zum Freigeben
    setLevel(level) { L = LEVELS[level]; last = NaN; for (const Z of zones.values()) for (const p of Z.plants) p.im.count = Math.ceil(p.n * L.plants); },
    /* Fällbarer Baum o: Stamm und Krone sind je ein Platz in einer InstancedMesh des Waldes. Geändert werden nur diese 16 Zahlen, der übrige Wald bleibt unberührt.
       stem = false blendet den Stamm aus, crown = Matrix der Krone (fallend, liegend), null = wie gewachsen */
    pose(o, stem, crown) {
      for (const c of cuts.get(o)) {
        const a = c.im.instanceMatrix, at = c.i * 16; if (c.crown ? crown : !stem) { if (c.crown) a.array.set(crown.elements, at); else a.array.fill(0, at, at + 16); } else a.array.set(c.was, at);
        a.needsUpdate = true;
      }
    },
    stem: o => stemAt(o),                                    // Matrix des stehenden Stamms (gilt bis zum nächsten Aufruf)
    /* Tauscht nur Zeiger und Sichtbarkeit, und das erst, wenn das Auto 2 m weiter ist */
    update(p) {
      if (Math.abs(p[2] - last) < 2 && (WX > 1e6 || Math.abs(p[0] - lastX) < 2)) return; last = p[2]; lastX = p[0];
      for (const Z of zones.values()) {
        const dz = Math.max(0, Math.abs(Z.mid - last) - ZONE / 2), dx = Z.midX === null ? 0 : Math.max(0, Math.abs(Z.midX - lastX) - WX / 2), d = Math.sqrt(dx * dx + dz * dz), fine = d < L.fine ? 0 : 1, show = d < L.reach;
        for (const [im, geos] of Z.swap) im.geometry = geos[fine];
        for (const q of Z.plants) q.im.visible = show;
      }
    }
  };
}
