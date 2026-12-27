/* =====================================================================
   Karte „Taiga & Furt“ – reine Daten und Rechnung, ohne Three.js.
   Anders als der Forstweg ist der Verlauf kein x = f(z): Drei Wege (Hauptlinie, Flachwasserspur, Hanglinie) aus Geraden
   und Bögen bilden ein Netz mit zwei Gabelungen und einer Spitzkehre. near(x, z) findet die nächste Stelle darauf.

   Höhe = grobe Landschaft (einmal gerechnetes 2,56-m-Raster, weich interpoliert) − Gruben + Böschungen + Steine und Stämme.
   Alles, was genau sein muss (Moor, Rillen, Bohlen), liegt auf Geraden längs der z-Achse, Mitte auf der Mitte seiner Schlammkacheln.
   Maße sind für breitere Fahrzeuge ausgelegt: Kurvenradius ab 15 m, Bohlen 4,2 m, Hohlweg 7 m, Anker seitlich der Spur.

   build() läuft erst, wenn die Karte gewählt wird, und kostet beim Forstweg nichts.
   ===================================================================== */
import { clamp, lerp, smooth, FLOOR } from './config.js';

const hash = (a, b, k = 0) => { const s = Math.sin(a * 12.9898 + b * 78.233 + k * 37.719) * 43758.5453; return s - Math.floor(s); };
export const LENGTH = 720;                                   // m Hauptlinie, gerundet (tests/taiga.mjs prüft das)
const OFFROAD = 5, REACH = 13;                               // so weit darf das Auto neben den Korridor, so weit rechnet near() genau

/* ---------- Wegenetz ---------- */
/* Ecken [x, z, Radius] → Punkte im Abstand von rund 1 m. Gerade Stücke bleiben genau gerade. */
export function route(corners) {
  const P = [], put = (x, z) => { const l = P[P.length - 1]; if (!l || Math.hypot(l.x - x, l.z - z) > 1e-6) P.push({ x, z }); };
  const line = (a, b) => { const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]))); for (let i = 0; i <= n; i++) put(lerp(a[0], b[0], i / n), lerp(a[1], b[1], i / n)); };
  let at = corners[0];
  for (let k = 1; k + 1 < corners.length; k++) {
    const [x, z, r] = corners[k], a = corners[k - 1], b = corners[k + 1], la = Math.hypot(a[0] - x, a[1] - z), lb = Math.hypot(b[0] - x, b[1] - z), ux = (a[0] - x) / la, uz = (a[1] - z) / la, vx = (b[0] - x) / lb, vz = (b[1] - z) / lb;
    const half = Math.acos(clamp(ux * vx + uz * vz, -1, 1)) / 2, t = r / Math.tan(half), A = [x + ux * t, z + uz * t], B = [x + vx * t, z + vz * t]; line(at, A); at = B;
    const w = Math.hypot(ux + vx, uz + vz) || 1, c = r / Math.sin(half), cx = x + (ux + vx) / w * c, cz = z + (uz + vz) / w * c, a0 = Math.atan2(A[1] - cz, A[0] - cx); let d = Math.atan2(B[1] - cz, B[0] - cx) - a0; d = Math.atan2(Math.sin(d), Math.cos(d));
    const n = Math.max(1, Math.round(Math.abs(d) * r)); for (let i = 1; i <= n; i++) put(cx + Math.cos(a0 + d * i / n) * r, cz + Math.sin(a0 + d * i / n) * r);
  }
  line(at, corners[corners.length - 1]);
  let s = 0; P.forEach((p, i) => { if (i) s += Math.hypot(p.x - P[i - 1].x, p.z - P[i - 1].z); p.s = s; });
  return P;
}
/* Feste Linien: FORD und SLOPE liegen auf Kachelmitten, die Furt der Ausweichspur bei SHALLOW */
export const FORD_X = -10.24, SHALLOW_X = 18, MOOR_X = 25.6, SLOPE_X = -20.48, DAM_X = 20.48, LEG1_X = 10.24, LEG2_X = 40.96, TOP_Z = 548;
const MAIN = route([[0, -14], [0, 34, 60], [-6, 64, 50], [FORD_X, 84, 40], [FORD_X, 162, 30], [8, 198, 34], [-6, 240, 40], [4, 285, 34], [MOOR_X, 311, 24], [MOOR_X, 388, 30], [DAM_X, 404, 30], [DAM_X, 464, 26], [LEG1_X, 482, 26],
  [LEG1_X, TOP_Z, 15.36], [LEG2_X, TOP_Z, 15.36], [LEG2_X, 484, 18], [66, 468, 24], [122, 468]]);
const SIDE1 = route([[-5.6, 62], [SHALLOW_X, 88, 17], [SHALLOW_X, 146, 24], [3.4, 189]]), SIDE2 = route([[1.4, 273], [SLOPE_X, 306, 24], [SLOPE_X, 380, 26], [DAM_X, 409]]);
const GOAL_AT = [96, 468];

/* Fluss: Mitte über x, halbe Breite der Sohle. Wasserspiegel auf Höhe 0 */
export const LEVEL = 0;
export const riverZ = x => 118 + 3.2 * Math.sin(x * 0.045 + 0.4) - 1.2 * Math.sin(x * 0.11);
/* Sohle: überall tief, flacher an der Furt, am flachsten an der Ausweichspur */
const bed = x => -1.05 + 0.4 * Math.exp(-(((x - FORD_X) / 7) ** 2)) + 0.72 * Math.exp(-(((x - SHALLOW_X) / 6.5) ** 2));

/* Höhe der Hauptlinie über z beziehungsweise über dem Weg: [Weglänge, Höhe], dazwischen weich */
const profile = (list, s) => { let k = 0; while (k + 2 < list.length && s > list[k + 1][0]) k++; const [a, h] = list[k], [b, g] = list[k + 1]; return lerp(h, g, smooth(a, b, s)); };

let G = null;                                                // Ergebnis von build()
/* Ergebnis der letzten Suche: Abstand, Seite (+ = links), Weg, Fortschritt auf der Hauptlinie, halbe Korridorbreite, Fahrtrichtung */
export const hit = { d: 99, u: 99, path: 0, m: 0, w: 4.6, x: 0, z: 0, yaw: 0 };
export function near(x, z) {
  const i = Math.floor((x - G.nx0) / 8), j = Math.floor((z - G.nz0) / 8), list = i < 0 || j < 0 || i >= G.nw || j >= G.nh ? null : G.cells[j * G.nw + i]; hit.d = 99;
  if (!list) return hit;
  let best = 1e9, seg = -1, bt = 0; const S = G.seg;
  for (let n = 0; n < list.length; n++) { const k = list[n] * 4, dx = S[k + 2], dz = S[k + 3], ex = x - S[k], ez = z - S[k + 1], t = clamp((ex * dx + ez * dz) / (dx * dx + dz * dz), 0, 1), a = ex - dx * t, b = ez - dz * t, d = a * a + b * b; if (d < best) { best = d; seg = list[n]; bt = t; } }
  if (seg < 0) return hit;
  const [a, b, path] = G.ends[seg], k = seg * 4, dx = S[k + 2], dz = S[k + 3], l = Math.hypot(dx, dz), ex = x - S[k], ez = z - S[k + 1];
  hit.d = Math.sqrt(best); hit.u = hit.d * Math.sign(ex * dz - ez * dx || 1); hit.path = path; hit.m = lerp(a.m, b.m, bt); hit.w = lerp(a.w, b.w, bt); hit.x = S[k] + dx * bt; hit.z = S[k + 1] + dz * bt; hit.yaw = Math.atan2(dx / l, dz / l);
  return hit;
}
/* Wie weit außerhalb des befahrbaren Korridors: negativ = drin */
export function beyond(x, z) {
  const i = Math.floor((x - G.nx0) / 8), j = Math.floor((z - G.nz0) / 8), list = i < 0 || j < 0 || i >= G.nw || j >= G.nh ? null : G.cells[j * G.nw + i]; if (!list) return 99;
  let best = 99; const S = G.seg;
  for (let n = 0; n < list.length; n++) { const k = list[n] * 4, dx = S[k + 2], dz = S[k + 3], ex = x - S[k], ez = z - S[k + 1], t = clamp((ex * dx + ez * dz) / (dx * dx + dz * dz), 0, 1), d = Math.hypot(ex - dx * t, ez - dz * t) - lerp(G.ends[list[n]][0].w, G.ends[list[n]][1].w, t); if (d < best) best = d; }
  return best;
}

/* ---------- Grobe Landschaft: Höhenraster mit kubischer B-Spline, dadurch überall ohne Knick ---------- */
const STEP = 2.56;
export function land(x, z) {
  const u = (x - G.x0) / STEP, v = (z - G.z0) / STEP, i = clamp(Math.floor(u), 1, G.w - 3), j = clamp(Math.floor(v), 1, G.h - 3), a = clamp(u - i, 0, 1), b = clamp(v - j, 0, 1), H = G.H, W = G.w;
  const a2 = a * a, a3 = a2 * a, p0 = (1 - 3 * a + 3 * a2 - a3) / 6, p1 = (4 - 6 * a2 + 3 * a3) / 6, p2 = (1 + 3 * a + 3 * a2 - 3 * a3) / 6, p3 = a3 / 6;
  const b2 = b * b, b3 = b2 * b, q0 = (1 - 3 * b + 3 * b2 - b3) / 6, q1 = (4 - 6 * b2 + 3 * b3) / 6, q2 = (1 + 3 * b + 3 * b2 - 3 * b3) / 6, q3 = b3 / 6;
  let k = (j - 1) * W + i; const r0 = H[k - 1] * p0 + H[k] * p1 + H[k + 1] * p2 + H[k + 2] * p3; k += W; const r1 = H[k - 1] * p0 + H[k] * p1 + H[k + 1] * p2 + H[k + 2] * p3;
  k += W; const r2 = H[k - 1] * p0 + H[k] * p1 + H[k + 1] * p2 + H[k + 2] * p3; k += W; const r3 = H[k - 1] * p0 + H[k] * p1 + H[k + 1] * p2 + H[k + 2] * p3;
  return r0 * q0 + r1 * q1 + r2 * q2 + r3 * q3;
}

/* ---------- Eintiefungen. Alle laufen vor dem Kachelrand auf null aus (siehe mudpatch.js) ---------- */
const EXIT = 144.64, HOLES = [[328.96, 0.27], [359.68, 0.33]];
const MOOR = [314.1, 374.5], DAM = { z0: 418, z1: 455, half: 2.1 };
/* Torfbecken: Grundtiefe, drei tiefe Quergräben, dazwischen Bulten (festere Inseln), an denen Anker stehen. [z, u, Radius] */
export const TUSSOCKS = [[322, -4.6, 2.6], [331.5, 4.8, 2.8], [336, -5.2, 2.6], [345, 5.4, 2.7], [351, -4.4, 2.9], [358.5, 5, 2.6], [366, -4.8, 2.8]];
const TROUGHS = [[327, 2.6], [341, 2.8], [355.5, 3]];
function moorPit(u, z) {
  let d = 0.44 + 0.05 * Math.sin(u * 0.7 + z * 0.31) + 0.03 * Math.sin(z * 0.9 - u * 0.4);
  for (let n = 0; n < TROUGHS.length; n++) { const [c, w] = TROUGHS[n]; d += 0.26 * Math.exp(-(((z - c - 0.25 * u) / w) ** 2)); }
  for (let n = 0; n < TUSSOCKS.length; n++) { const [c, o, r] = TUSSOCKS[n], a = z - c, b = u - o, q = a * a + b * b; if (q < r * r) d -= 0.3 * (1 - smooth(0.35, 1, Math.sqrt(q) / r)); }
  return Math.max(0.06, d) * (1 - smooth(7.6, 9.7, Math.abs(u))) * smooth(MOOR[0], 318.4, z) * (1 - smooth(370, MOOR[1], z));
}
const DITCH = [437, 3];                                       // Graben unter den Bohlen: Mitte, halbe Breite
const ditch = z => 1 - smooth(DITCH[1] - 1.2, DITCH[1] + 0.8, Math.abs(z - DITCH[0]));
function damPit(u, z) {
  const a = Math.abs(u), len = smooth(416.6, 420, z) * (1 - smooth(453, 456.4, z)), out = 1 - smooth(3.7, 4.85, a);
  return len * out * lerp(lerp(0.12, 0.44, smooth(2.2, 2.8, a)), 0.8, ditch(z));
}
/* Hohlweg (Schenkel 1): zwei Spurrillen, etwas breiter als am Forstweg. RUT_U = Abstand von der Mitte */
export const RUT_U = 0.79, LEG1 = [489, 527], LEG2 = [499, 527.5];
const rutEnv = z => smooth(LEG1[0], LEG1[0] + 3.5, z) * (1 - smooth(LEG1[1] - 4, LEG1[1], z)), soft = z => smooth(503, 506, z) * (1 - smooth(512, 516, z));
const rutHard = z => rutEnv(z) * (0.23 + 0.05 * soft(z) + 0.012 * Math.sin(z * 1.1)), rutMud = z => rutEnv(z) * (0.06 + 0.05 * soft(z)), rutShape = u => 1 - smooth(0.2, 0.5, Math.abs(Math.abs(u) - RUT_U));
/* Schenkel 2, bergauf in Richtung −z: schräge Auswaschungen, abwechselnd auf beiden Seiten am tiefsten */
export const WASH = [{ z: 523, side: 1, d: 0.3 }, { z: 517.6, side: -1, d: 0.36 }, { z: 510.4, side: 1, d: 0.36 }, { z: 504.4, side: -1, d: 0.32 }];
const WASH_BED = 0.25, washAt = (o, u, z) => (1 - smooth(0.14, 0.9, Math.abs((z - o.z - u * o.side * 0.4) * 0.93))) * smooth(-1.6, 0.6, u * o.side) * (1 - smooth(1.6, 2.4, Math.abs(u)));

export function pitDepth(x, z) {
  if (z > 139.6 && z < 149.7) { const u = Math.abs(x - FORD_X); return u > 4.6 ? 0 : 0.22 * (1 - smooth(2.9, 4.5, u)) * smooth(139.9, 142.6, z) * (1 - smooth(146.4, 149.3, z)); }
  if (z > MOOR[0] && z < MOOR[1]) {
    const u = x - MOOR_X; if (Math.abs(u) < 9.7) return moorPit(u, z);
    const w = Math.abs(x - SLOPE_X); if (w < 4.6) for (let n = 0; n < 2; n++) { const [c, d] = HOLES[n], a = Math.abs(z - c); if (a < 4.8) return d * (1 - smooth(1.9, 4.5, w)) * (1 - smooth(2.2, 4.7, a)); }
    return 0;
  }
  if (z > 416.6 && z < 456.4) { const u = x - DAM_X; return Math.abs(u) < 4.85 ? damPit(u, z) : 0; }
  if (z > LEG1[0] && z < LEG2[1]) {
    const u = x - LEG1_X; if (Math.abs(u) < 1.4) return z < LEG1[1] ? rutHard(z) * rutShape(u) : 0;
    const v = x - LEG2_X; if (z > LEG2[0] && Math.abs(v) < 2.4) { let d = 0; for (let n = 0; n < WASH.length; n++) d = Math.max(d, WASH[n].d * washAt(WASH[n], v, z)); return d; }
  }
  return 0;
}
/* Unberührte Schlammdicke. Im Torf fast voll, unter und dicht an den Bohlen trocken, in Rillen und Auswaschungen nur am Boden. */
export function mudDepth(x, z) {
  const d = pitDepth(x, z); if (d < 0.004) return 0; let t;
  if (z < 400) t = d - 0.025 * smooth(0, 0.1, d);
  else if (z < 460) { const a = Math.abs(x - DAM_X); t = lerp(Math.max(0, d - 0.12) * 0.62, 0.08, ditch(z)) * smooth(2.35, 2.8, a) * smooth(0, 0.12, d); }
  else if (x < 25) t = d - rutHard(z) + rutMud(z); else t = d - WASH_BED;
  t = Math.max(0, t) * (1 + 0.05 * Math.sin(x * 5.1) * Math.sin(z * 4.3)); return t < 0.004 ? 0 : t;
}

/* ---------- Bohlenwege: Querstämme mit Mitte x, je Stamm Höhe, Schräglage und Verdrehung ----------
   Zwischen zwei Stämmen fällt die Fläche um höchstens GAP ab. */
const GAP = 0.075, PITCH = 0.31;
function makeDeck(x, z0, z1, half, top, loose, seed) {
  const n = Math.round((z1 - z0) / PITCH), o = { x, z0, z1: z0 + n * PITCH, half, n, y: new Float32Array(n), tilt: new Float32Array(n), skew: new Float32Array(n), r: new Float32Array(n), logs: [] };
  for (let k = 0; k < n; k++) {
    const z = z0 + (k + 0.5) * PITCH, end = smooth(0, 5, Math.min(k, n - 1 - k));
    o.y[k] = top(z) + end * loose * (0.05 * Math.sin(z * 1.35 + seed) + 0.03 * Math.sin(z * 2.9 + seed * 2) + 0.03 * (hash(k, seed) - 0.5));
    o.tilt[k] = end * loose * (0.018 * Math.sin(z * 0.8 + seed) + 0.016 * (hash(k, seed, 2) - 0.5)); o.skew[k] = 0.05 * (hash(k, seed, 3) - 0.5); o.r[k] = 0.135 + 0.025 * hash(k, seed, 4);
    o.logs.push({ x: x + 0.24 * (hash(k, seed, 5) - 0.5), z, y: o.y[k], tilt: o.tilt[k], skew: o.skew[k], r: o.r[k], half: half + 0.12 + 0.3 * hash(k, seed, 6) ** 2, tint: 0.72 + 0.45 * hash(k, seed, 7) });
  }
  return o;
}
export function deckHeight(o, x, z) {
  const u = x - o.x, a = Math.abs(u); if (a > o.half + 0.14 || z < o.z0 || z > o.z1) return -99;
  const k = Math.min(o.n - 1, Math.floor((z - o.z0) / PITCH)); let h = -99;
  for (let i = Math.max(0, k - 1); i <= Math.min(o.n - 1, k + 1); i++) {
    const r = o.r[i], da = Math.abs(z - o.z0 - (i + 0.5) * PITCH - o.skew[i] * u), y = o.y[i] + o.tilt[i] * u - (da < r ? Math.min(GAP, r - Math.sqrt(r * r - da * da)) : GAP + (da - r) * 0.3); if (y > h) h = y;
  }
  return h - 0.2 * smooth(o.half, o.half + 0.14, a);
}

/* ---------- Höhe ---------- */
const bankAt = (u, w) => 1.15 * smooth(w, w + 1.7, Math.abs(u)) * (1 - 0.6 * smooth(w + 4, w + 9, Math.abs(u)));   // Böschung beiderseits eines Schenkels
const leg1 = z => smooth(486, 492, z) * (1 - smooth(524, 531, z)), leg2 = z => smooth(496, 501, z) * (1 - smooth(525, 531, z));
export function groundHeight(x, z) {
  let h = land(x, z) + 0.02 * Math.sin(x * 1.3 + z * 0.7) + 0.016 * Math.sin(z * 1.9 - x * 0.6);
  if (z > 486 && z < 531) { const u = x - LEG1_X, v = x - LEG2_X; if (u < 14 && u > -14) h += bankAt(u, 3.5) * leg1(z); else if (v > -14 && v < 14) h += bankAt(v, 3.7) * leg2(z); }
  return h - pitDepth(x, z);
}
/* flat = Felsstufe mit ebener Oberseite */
export const slabShape = (t, flat) => 1 - smooth(flat ? 0.55 : 0.15, 1, t);
export function bumpHeight(x, z) {
  const i = Math.floor((x - G.x0) / 4), j = Math.floor((z - G.z0) / 4), list = i < 0 || j < 0 || i >= G.bw || j >= G.bh ? null : G.bumps[j * G.bw + i]; if (!list) return 0; let h = 0;
  for (let n = 0; n < list.length; n++) {
    const o = list[n], dx = x - o.x, dz = z - o.z; let v;
    if (o.len) v = o.h * (1 - smooth(0.04, o.w, Math.abs(dz * o.c - dx * o.s))) * (1 - smooth(o.len / 2 - 0.5, o.len / 2, Math.abs(dx * o.c + dz * o.s)));
    else v = o.h * slabShape(Math.sqrt(dx * dx + dz * dz) / o.r, o.flat);
    if (v > h) h = v;
  }
  return h;
}
const onDeck = (x, z) => z > 90 && z < 456 ? Math.max(deckHeight(G.decks[0], x, z), deckHeight(G.decks[1], x, z)) : -99;
export function hardHeight(x, z) { const h = groundHeight(x, z) + bumpHeight(x, z), d = onDeck(x, z); return d > h ? d : h; }

/* ---------- Wasser ---------- */
const RIVER = { x0: -88, x1: 118, z0: 98, z1: 138, level: LEVEL, flow: [0.35, 0], kind: 'fluss' };
const POND = { x0: DAM_X - 5, x1: DAM_X + 5, z0: DITCH[0] - 5, z1: DITCH[0] + 5, level: 0, flow: [0, 0], kind: 'graben' };
export function waterLevel(x, z) {
  if (z > RIVER.z0 && z < RIVER.z1 && x > RIVER.x0 && x < RIVER.x1) return RIVER.level;
  if (z > POND.z0 && z < POND.z1 && x > POND.x0 && x < POND.x1) return POND.level;
  return -Infinity;
}
export const flowAt = (x, z) => z < RIVER.z1 ? RIVER.flow : POND.flow;
/* Untergrund: Holz auf den Bohlen, Kies im und am Fluss, Fels im Anstieg, sonst Erde */
export function floor(x, z) {
  if (z > 90 && z < 456) { const d = onDeck(x, z); if (d > -50 && d >= groundHeight(x, z)) return FLOOR.wood; }
  if (z > RIVER.z0 && z < RIVER.z1 && land(x, z) < 0.25) return FLOOR.gravel;
  return z > 496 && z < 531 && Math.abs(x - LEG2_X) < 3.6 ? FLOOR.rock : FLOOR.earth;
}
/* Haftung auf festem Boden: Erde, nasser Kies, nasses Holz, Fels */
const GRIP = [1, 0.88, 0.8, 1.04];

/* ---------- Fahrtverlauf ---------- */
const CP_AT = [
  ['Furt', [-4.9, 57], 'Links die flache Bohlenspur, geradeaus die tiefe Furt.'],
  ['Flussufer', [5, 196], 'Drüben. Weiter durch den Birkenwald.'],
  ['Moor', [-1.5, 262], 'Geradeaus das Moor mit Ankern für die Winde, rechts der längere Hangweg.'],
  ['Knüppeldamm', [DAM_X, 411.5], 'Langsam über die Bohlen, der Sumpf daneben ist tief.'],
  ['Steilhang', [11, 480], 'Low und Sperre. Rillen ruhig ausfahren.'],
  ['Spitzkehre', [30, TOP_Z], 'Noch die Felsstufen, dann bist du oben.']
];
class Trip {
  constructor() { this.reset(); }
  reset() { this.cp = -1; this.arrived = false; }
  get spot() { return this.cp < 0 ? G.START : G.CHECKPOINTS[this.cp]; }
  update(x, z) {
    const h = near(x, z); if (h.d > h.w + 1) return null; const C = G.CHECKPOINTS;
    if (!this.arrived && h.m > G.GOAL.m) { this.arrived = true; this.cp = C.length - 1; return 'goal'; }
    let n = this.cp; while (n + 1 < C.length && h.m > C[n + 1].m) n++;
    if (n === this.cp) return null;
    this.cp = n; return C[n];
  }
}
/* Weltrand: Auto über den Korridor hinaus → zurück in Richtung Weg */
function border(x, z, out) {
  const b = beyond(x, z) - OFFROAD; out[0] = out[1] = 0; if (b <= 0) return;
  const h = near(x, z); let dx = x - h.x, dz = z - h.z; if (h.d > 90) { dx = x - G.START.x; dz = z - G.START.z; }
  const l = Math.hypot(dx, dz) || 1, k = Math.min(b, 4); out[0] = dx / l * k; out[1] = dz / l * k;
}
export const trailDist = (x, z) => { const h = near(x, z); return h.d + (h.path ? 0.25 : 0); };

/* ---------- Aufbau ---------- */
export function build() {
  if (G) return G.map;
  const total = MAIN[MAIN.length - 1].s, idx = (P, x, z) => { let b = P[0], d = 1e9; for (const p of P) { const q = Math.hypot(p.x - x, p.z - z); if (q < d) { d = q; b = p; } } return b; };
  /* Höhen [m entlang der Hauptlinie, Höhe], Stützstellen an festen Orten */
  const known = new Map(), S = (x, z) => { const k = x + '|' + z; if (!known.has(k)) known.set(k, idx(MAIN, x, z).s); return known.get(k); }, river = [S(FORD_X, 103), S(FORD_X, 133)];
  const PROFILE = [[0, 6.6], [S(0, 26), 6.2], [S(-5, 60), 3.4], [river[0] - 4, 0.75], [river[1] + 3, 0.7], [S(FORD_X, 152), 1.5], [S(4, 195), 4.2], [S(-3, 240), 3.6], [S(8, 288), 2.7], [S(MOOR_X, 316), 2.2], [S(MOOR_X, 376), 2.2], [S(DAM_X, 414), 2.1], [S(DAM_X, 458), 2.1],
    [S(LEG1_X, 486), 3], [S(LEG1_X, 528), 11.4], [S(25.6, TOP_Z), 13], [S(LEG2_X, 530), 13.8], [S(LEG2_X, 499), 20], [S(50, 477), 21.6], [total, 22]];
  const width = m => { const camp = 9 * (1 - smooth(S(0, 18), S(0, 40), m)), dep = 9.5 * smooth(S(72, 468), S(84, 468), m), moor = 4.6 * smooth(S(MOOR_X, 312), S(MOOR_X, 318), m) * (1 - smooth(S(MOOR_X, 370), S(MOOR_X, 377), m)), ford = 3 * smooth(river[0] - 14, river[0], m) * (1 - smooth(river[1], river[1] + 12, m)), legs = Math.max(leg1At(m), leg2At(m)); return 4.7 + camp + dep + moor + ford - 0.8 * legs + 1.2 * smooth(S(LEG1_X, 530), S(14, 541), m) * (1 - smooth(S(36, 541), S(LEG2_X, 530), m)); };
  const leg1At = m => smooth(S(LEG1_X, 484), S(LEG1_X, 490), m) * (1 - smooth(S(LEG1_X, 524), S(LEG1_X, 530), m)), leg2At = m => smooth(S(LEG2_X, 531), S(LEG2_X, 527), m) * (1 - smooth(S(LEG2_X, 503), S(LEG2_X, 497), m));
  for (const p of MAIN) { p.m = p.s; p.h = profile(PROFILE, p.s); p.w = width(p.s); p.tilt = 0; }
  const branch = (P, extra) => { const a = idx(MAIN, P[0].x, P[0].z), e = P[P.length - 1], b = idx(MAIN, e.x, e.z), L = e.s; for (const p of P) { const t = p.s / L; p.m = lerp(a.s, b.s, t); p.w = 4.4; p.tilt = 0; p.h = lerp(a.h, b.h, smooth(0, 1, t)); extra(p, t); } };
  const joinH = MAIN.find(p => p.s === S(SIDE1[SIDE1.length - 1].x, SIDE1[SIDE1.length - 1].z)).h;
  branch(SIDE1, p => { p.h = p.z < 102 ? lerp(3.4, 0.7, smooth(68, 100, p.z)) : p.z < 134 ? 0.7 : lerp(0.7, joinH, smooth(134, 186, p.z)); });
  branch(SIDE2, (p, t) => { p.h = lerp(p.h, 6.4 + 0.5 * Math.sin(p.z * 0.07), smooth(0.05, 0.3, t) * (1 - smooth(0.68, 0.96, t))); p.tilt = -0.15 * smooth(306, 318, p.z) * (1 - smooth(374, 386, p.z)); p.w = 4.2; });
  const all = [MAIN, SIDE1, SIDE2];

  /* Suchraster für near(): je 8-m-Feld alle Wegstücke in Reichweite */
  let ax = 1e9, bx = -1e9, az = 1e9, bz = -1e9; for (const P of all) for (const p of P) { ax = Math.min(ax, p.x); bx = Math.max(bx, p.x); az = Math.min(az, p.z); bz = Math.max(bz, p.z); }
  const pad = 28, ends = []; all.forEach((P, k) => { for (let i = 0; i + 1 < P.length; i++) ends.push([P[i], P[i + 1], k]); });
  const seg = new Float64Array(ends.length * 4); ends.forEach(([a, b], i) => { seg[i * 4] = a.x; seg[i * 4 + 1] = a.z; seg[i * 4 + 2] = b.x - a.x; seg[i * 4 + 3] = b.z - a.z; });
  G = { seg, ends, nx0: ax - pad, nz0: az - pad, nw: Math.ceil((bx - ax + 2 * pad) / 8), nh: Math.ceil((bz - az + 2 * pad) / 8) }; G.cells = new Array(G.nw * G.nh).fill(null);
  const far = REACH + 11 + 5.7; ends.forEach(([a], n) => { const i0 = Math.floor((a.x - far - G.nx0) / 8), i1 = Math.floor((a.x + far - G.nx0) / 8), j0 = Math.floor((a.z - far - G.nz0) / 8), j1 = Math.floor((a.z + far - G.nz0) / 8);
    for (let j = Math.max(0, j0); j <= Math.min(G.nh - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(G.nw - 1, i1); i++) { const cx = G.nx0 + (i + 0.5) * 8 - a.x, cz = G.nz0 + (j + 0.5) * 8 - a.z; if (cx * cx + cz * cz > far * far) continue; const k = j * G.nw + i; (G.cells[k] ||= []).push(n); } });

  /* Höhenraster: gewichtetes Mittel der Weghöhen, dazu Querneigung, Hügel weiter draußen und das Flussbett */
  G.x0 = -100 * 1.024; G.z0 = -80 * 1.024; G.w = Math.ceil((150 + 102.4) / STEP); G.h = Math.ceil((640 + 81.92) / STEP); G.H = new Float32Array(G.w * G.h);
  const pts = []; for (const P of all) for (let i = 0; i < P.length; i += 3) { const p = P[i], q = P[Math.min(P.length - 1, i + 1)], o = P[Math.max(0, i - 1)], l = Math.hypot(q.x - o.x, q.z - o.z); pts.push([p.x, p.z, p.h, p.tilt, (q.x - o.x) / l, (q.z - o.z) / l]); }
  const K = pts.length, F = new Float64Array(K * 3); pts.forEach((p, i) => { F[i * 3] = p[0]; F[i * 3 + 1] = p[1]; F[i * 3 + 2] = p[2]; });
  for (let j = 0; j < G.h; j++) for (let i = 0; i < G.w; i++) {
    const x = G.x0 + i * STEP, z = G.z0 + j * STEP; let sw = 0, sh = 0, d2 = 1e9, b = 0;
    for (let n = 0; n < K; n++) { const dx = x - F[n * 3], dz = z - F[n * 3 + 1], q = dx * dx + dz * dz, w = 1 / ((q + 10) * (q + 10)); sw += w; sh += w * F[n * 3 + 2]; if (q < d2) { d2 = q; b = n; } }
    const d = Math.sqrt(d2), p = pts[b], u = (x - p[0]) * p[5] - (z - p[1]) * p[4], rz = Math.abs(z - riverZ(x)), open = smooth(14, 40, rz); let h = sh / sw + p[3] * clamp(u, -9, 9) * (1 - smooth(9, 24, d));
    h += smooth(8, 34, d) * open * (0.9 * Math.sin(x * 0.071 + 1.3 * Math.sin(z * 0.031)) + 0.7 * Math.sin(z * 0.083 + x * 0.03)) + open * smooth(26, 78, d) * (6 + 4 * Math.sin(z * 0.021 + x * 0.034)) + 5 * smooth(-10, -46, z);
    h = lerp(bed(x) + 0.05 * Math.sin(x * 0.5 + z * 0.8), Math.max(h, rz < 24 ? 0.45 : -9), smooth(6.2, 14.2, rz)); G.H[j * G.w + i] = h;
  }
  G.decks = [makeDeck(SHALLOW_X, 103, 134, 1.9, z => { const h = land(SHALLOW_X, z) + 0.1, l = LEVEL - 0.03; return l + Math.log(1 + Math.exp((h - l) * 14)) / 14; }, 1, 1), makeDeck(DAM_X, DAM.z0, DAM.z1, DAM.half, z => land(DAM_X, z) + 0.06, 1, 5)];
  POND.level = land(DAM_X, DITCH[0]) - 0.36;

  /* Wurzeln und Steine auf der Fahrbahn */
  const spot = (P, z, from = 0) => { let b = P[0], d = 1e9; for (const p of P) { if (p.s < from) continue; const q = Math.abs(p.z - z); if (q < d) { d = q; b = p; } } const i = P.indexOf(b), n = P[Math.min(P.length - 1, i + 1)], o = P[Math.max(0, i - 1)], l = Math.hypot(n.x - o.x, n.z - o.z); return { ...b, fx: (n.x - o.x) / l, fz: (n.z - o.z) / l }; };
  const put = (P, z, u, from) => { const p = spot(P, z, from); return { x: p.x + p.fz * u, z: p.z - p.fx * u, yaw: Math.atan2(p.fx, p.fz) }; };
  const root = (P, z, u, len, h, skew) => { const p = put(P, z, u), a = skew - p.yaw; return { x: p.x, z: p.z, c: Math.cos(a), s: Math.sin(a), len, h, w: 0.24 }; };
  const slab = (P, z, u, r, h, flat = false, from = 0) => { const p = put(P, z, u, from); return { x: p.x, z: p.z, r, h, flat }; };
  const roots = [...[[166, 0.2, 5, 0.08, 0.2], [172, -0.4, 4.8, 0.07, -0.2], [183, 0.3, 5.2, 0.09, 0.15], [191, 0, 5, 0.1, -0.25], [201, -0.3, 5, 0.08, 0.1], [212, 0.4, 5.2, 0.1, 0.25], [221, 0, 5, 0.09, -0.15], [231, -0.2, 4.8, 0.08, 0.2]].map(a => root(MAIN, ...a)),
    ...[[309, 0.2, 4.8, 0.08, 0.2], [316, -0.2, 5, 0.1, -0.2], [339, 0.1, 5, 0.11, 0.25], [345, -0.4, 4.8, 0.08, -0.1], [350.5, 0.2, 5, 0.1, 0.15], [369, 0, 5, 0.1, -0.25], [376, 0.3, 4.8, 0.08, 0.1]].map(a => root(SIDE2, ...a))];
  const slabs = [...[[177, 0.9, 0.6, 0.13], [196, -0.85, 0.65, 0.14], [207, 0.8, 0.6, 0.13], [226, -0.9, 0.7, 0.15], [246, 0.8, 0.6, 0.12]].map(a => slab(MAIN, ...a)),
    ...[[313, 0.9, 0.65, 0.15], [319.5, -0.8, 0.7, 0.17], [337, 0.85, 0.7, 0.16], [342.5, -0.9, 0.65, 0.17], [347.5, 0.8, 0.7, 0.18], [367, -0.85, 0.7, 0.16], [372.5, 0.9, 0.6, 0.15], [380, -0.8, 0.65, 0.14]].map(a => slab(SIDE2, ...a)),
    // versetzte Felsstufen im zweiten Schenkel
    ...[[520.4, 0.95, 1, 0.15], [514.6, -0.95, 1.05, 0.17], [513.2, 1, 0.95, 0.15], [507.6, 0.9, 1.05, 0.17], [501.6, -0.95, 1, 0.16], [500.4, 0.95, 0.9, 0.14]].map(([z, u, r, h]) => ({ x: LEG2_X + u, z, r, h, flat: true }))];
  for (let n = 0; n < 120; n++) {                            // Flussgeröll unter und neben beiden Linien
    const x = lerp(-19, 25, hash(n, 1)), z = riverZ(x) + lerp(-12, 12, hash(n, 2)); if (Math.abs(x - SHALLOW_X) < 2.6) continue; slabs.push({ x, z, r: 0.34 + 0.42 * hash(n, 3), h: 0.05 + 0.08 * hash(n, 4), flat: false });
  }
  G.bw = Math.ceil(G.w * STEP / 4); G.bh = Math.ceil(G.h * STEP / 4); G.bumps = new Array(G.bw * G.bh).fill(null);
  const file = (o, r) => { for (let j = Math.floor((o.z - r - G.z0) / 4); j <= Math.floor((o.z + r - G.z0) / 4); j++) for (let i = Math.floor((o.x - r - G.x0) / 4); i <= Math.floor((o.x + r - G.x0) / 4); i++) (G.bumps[j * G.bw + i] ||= []).push(o); };
  for (const o of roots) file(o, o.len / 2 + o.w); for (const o of slabs) file(o, o.r);

  /* Checkpoints und Ziel: genau auf der Hauptlinie, Richtung = Weg */
  const place = (x, z) => { const p = near(x, z); return { x: p.x, z: p.z, yaw: p.yaw, m: p.m }; };
  G.START = { x: 0, z: 0, yaw: 0 }; G.CHECKPOINTS = CP_AT.map(([name, [x, z], tip]) => ({ ...place(x, z), name, tip })); G.GOAL = place(...GOAL_AT);

  /* ---------- Anker ---------- */
  const anchor = (type, name, x, z, r) => ({ type, name, x, z, ...(r ? { r } : {}) }), along = (type, name, P, z, u, r) => { const p = put(P, z, u); return anchor(type, name, p.x, p.z, r); };
  const anchors = [
    anchor('post', 'Pfahl vor der Furt', FORD_X - 4.6, 101), anchor('tree', 'Birke am Ufer', FORD_X + 5.4, 136.5, 0.24), anchor('post', 'Pfahl hinter der Furt', FORD_X - 4.4, 139), anchor('tree', 'Kiefer am Fluss', FORD_X + 4.8, 153),
    anchor('post', 'Pfahl Bohlenspur', SHALLOW_X + 3.8, 101), anchor('post', 'Pfahl Bohlenspur Ende', SHALLOW_X - 3.8, 137), anchor('tree', 'Kiefer Bohlenspur', SHALLOW_X + 4.4, 146),
    along('tree', 'Kiefer im Birkenwald', MAIN, 190, 5), along('post', 'Pfahl im Birkenwald', MAIN, 214, -5), along('tree', 'Kiefer vor dem Moor', MAIN, 246, 5),
    // Moor: knorrige Bäume auf den Bulten, dazwischen Pfähle, abwechselnd links und rechts der Linie
    ...TUSSOCKS.map(([z, u], n) => anchor(n % 2 ? 'post' : 'tree', n % 2 ? 'Pfahl im Moor' : 'Moorkiefer', MOOR_X + u, z, n % 2 ? 0.19 : 0.25)), anchor('post', 'Pfahl am Moorrand', MOOR_X + 4.6, 377), anchor('tree', 'Moorkiefer Ausfahrt', MOOR_X - 5.4, 384),
    anchor('tree', 'Kiefer am Hang', SLOPE_X - 4.7, 322), anchor('post', 'Pfahl am Hang', SLOPE_X + 4.6, 336.5), anchor('tree', 'Kiefer Hangmitte', SLOPE_X - 4.7, 351), anchor('post', 'Pfahl Hangende', SLOPE_X + 4.6, 368),
    anchor('post', 'Pfahl am Knüppeldamm', DAM_X - 3.9, 414.5), anchor('tree', 'Moorkiefer am Damm', DAM_X + 5.7, 430), anchor('tree', 'Moorkiefer Dammende', DAM_X - 5.7, 446), anchor('post', 'Pfahl Dammende', DAM_X + 3.9, 460),
    anchor('tree', 'Kiefer Hohlweg links', LEG1_X + 4.5, 497, 0.3), anchor('tree', 'Kiefer Hohlweg rechts', LEG1_X - 4.5, 509, 0.3), anchor('tree', 'Kiefer Hohlweg oben', LEG1_X + 4.6, 521, 0.3), anchor('post', 'Pfahl vor der Kehre', LEG1_X - 5.4, 533),
    anchor('tree', 'Kiefer in der Kehre', 25.6, 541.2, 0.3), anchor('post', 'Pfahl nach der Kehre', LEG2_X + 5.2, 535), anchor('tree', 'Kiefer Felsstufen', LEG2_X - 4.7, 516, 0.3), anchor('tree', 'Kiefer Felsstufen oben', LEG2_X + 4.8, 504, 0.3), anchor('post', 'Pfahl Oberkante', LEG2_X - 4.6, 492)
  ];

  /* ---------- Kulisse: feste Zufallsfolge ---------- */
  let seed = 97; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, scenery = { pine: [], spruce: [], birch: [], bush: [], stump: [], rock: [], log: [] }, item = (x, z, s) => ({ x, z, s, yaw: rnd() * 6.283, tint: 0.85 + rnd() * 0.3 }), add = (kind, x, z, s) => scenery[kind].push(item(x, z, s));
  const HUT = { x: 101, z: 479.5, yaw: Math.PI }, PILES = [{ x: 90, z: 478, yaw: 0.15 }, { x: 87.5, z: 458.4, yaw: -0.1 }, { x: 94, z: 456.8, yaw: 0.05 }], BARREL = [{ x: 106.2, z: 476.8 }, { x: 106.9, z: 477.5 }], CAMP = { x: -9.5, z: 4 }, props = [[HUT.x, HUT.z, 4], ...PILES.map(p => [p.x, p.z, 2.4]), [106.5, 477, 1.2], [CAMP.x, CAMP.z, 3.4]];
  const SIGNS = [put(MAIN, 47, 5.6), put(MAIN, 252, -5.4)];
  const taken = (x, z, r) => anchors.some(a => Math.hypot(a.x - x, a.z - z) < 1.5 + r) || props.some(([a, b, q]) => Math.hypot(a - x, b - z) < q + r) || SIGNS.some(a => Math.hypot(a.x - x, a.z - z) < 1.4 + r) || G.CHECKPOINTS.some(c => Math.hypot(c.x - x, c.z - z) < 4.6 + r);
  const inRiver = (x, z) => z > 96 && z < 140 && land(x, z) < 0.3;
  // Moorsaum und Sumpfrand: dichte Birken, Steine und liegende Stämme halten die Fahrt auf den beiden Linien
  const fence = (x, z0, z1, n) => { for (let k = 0; k < n; k++) for (const row of [0, 1]) { const z = lerp(z0, z1, (k + 0.5 * row) / (n - 1)) + 0.3 * (rnd() - 0.5), a = x + (x > 0 ? 0 : 0), s = 0.8 + 0.35 * rnd(); yield_(a, z, row, s, k); } };
  const edge = []; const yield_ = (a, z, row, s, k) => edge.push([a, z, row, s, k]);
  for (const e of [-1, 1]) {
    edge.length = 0; fence(e, 316, 373, 27); for (const [, z, row, s, k] of edge) { const x = MOOR_X + e * (10.3 + row * 1.5 + 0.25 * rnd()); if (taken(x, z, -0.6)) continue; add(k % 5 === 2 && !row ? 'rock' : k % 4 === 1 ? 'pine' : 'birch', x, z, k % 5 === 2 && !row ? 0.8 : s); }
    edge.length = 0; fence(e, 419, 455, 17); for (const [, z, row, s, k] of edge) { const x = DAM_X + e * (5.9 + row * 1.5 + 0.2 * rnd()); if (taken(x, z, -0.6)) continue; add(k % 4 === 2 && !row ? 'rock' : k % 3 === 1 ? 'pine' : 'birch', x, z, k % 4 === 2 && !row ? 0.7 : s); }
  }
  // Steine und Stümpfe am Wegrand, Felsen auf den Böschungen des Anstiegs
  for (const [z, u, s] of [[22, 11, 0.9], [38, -5.2, 0.7], [70, -5.4, 0.8], [92, 5.6, 0.7], [156, -5, 0.8], [180, 5.2, 0.9], [205, -5.3, 0.7], [229, 5.2, 0.8], [270, 5.2, 0.7], [292, 5.3, 0.9], [396, 5.4, 0.8], [470, 5, 0.8]]) { const p = put(MAIN, z, u); if (!taken(p.x, p.z, 0)) add('rock', p.x, p.z, s); }
  for (const [z, u, s] of [[308, 5, 0.8], [320, 4.7, 0.7], [334, -4.9, 0.9], [346, 5, 0.8], [357, -5, 0.8], [374, -4.8, 0.7]]) add('rock', SLOPE_X + u, z, s);
  for (const [z, u, s] of [[492, 4.4, 0.8], [495, -4.6, 0.7], [503, 4.7, 0.9], [505, -4.4, 0.7], [514, 4.5, 0.8], [516, -4.7, 0.9], [525, -4.5, 0.8]]) add('rock', LEG1_X + u, z, s);
  for (const [z, u, s] of [[500, -4.6, 0.8], [508, 4.7, 0.9], [510, -4.7, 0.8], [513, 4.8, 0.7], [521, 4.7, 0.9], [523, -4.7, 0.8], [527, 4.9, 0.7]]) add('rock', LEG2_X + u, z, s);
  for (const [x, z, s] of [[-26, 116, 1.1], [-22, 121, 0.7], [3, 117, 0.9], [5, 121, 0.6], [31, 116, 0.8], [36, 120, 1.1], [-34, 119, 0.8]]) add('rock', x, z, s);                    // im Fluss
  for (const [x, z, s] of [[25, 512, 1.6], [24, 520, 1.3], [27, 504, 1.5], [23, 498, 1.2], [29, 525, 1.2], [26, 490, 1.4], [30, 483, 1.3], [22.5, 532, 1]]) add('rock', x, z, s);           // Hang zwischen den Schenkeln
  for (const [x, z, s] of [[7, 5, 1.1], [-7.5, 15, 1], [83, 459, 1], [110, 462, 1.2], [80, 477, 0.9]]) add('stump', x, z, s);
  // Bäume: Haine und offene Tundra wechseln sich ab
  const X0 = -86, X1 = 134, Z0 = -52, Z1 = 590, grove = (x, z) => 0.5 + 0.32 * Math.sin(x * 0.052 + 1.6 * Math.sin(z * 0.023)) + 0.3 * Math.sin(z * 0.047 + 0.9 * Math.sin(x * 0.04 + 1));
  for (let gz = Z0; gz < Z1; gz += 4.4) for (let gx = X0; gx < X1; gx += 4.4) {
    const x = gx + rnd() * 3.2, z = gz + rnd() * 3.2, s = 0.75 + rnd() * 0.6, pick = rnd(), dens = rnd(), b = beyond(x, z); if (b < 1.3) continue;
    const deep = Math.min(b, 60), g = grove(x, z), hill = z > 480 && x > 14 && x < 37; if (dens > (g > 0.56 ? 0.62 : 0.1) * (b < 90 ? 1 : 0.55) * (hill ? 0.35 : 1)) continue;
    if (inRiver(x, z) || Math.abs(z - riverZ(x)) < 12 || (z > 310 && z < 380 && Math.abs(x - MOOR_X) < 10.2) || taken(x, z, 0.4) || (z < 60 && z > 8 && Math.abs(x) < 16)) continue;
    if (scenery.rock.some(o => Math.hypot(o.x - x, o.z - z) < 1.5) || [...scenery.birch.slice(-140), ...scenery.pine.slice(-60)].some(o => Math.hypot(o.x - x, o.z - z) < 1.3)) continue;
    add(pick < 0.46 ? 'birch' : pick < 0.8 || deep < 7 ? 'pine' : 'spruce', x, z, s);
  }
  // Umgefallene Stämme (dx, dz = halbe Länge): am Rand der Wege, echte Hindernisse
  for (const [x, z, yaw, s] of [[-14, 24, 0.5, 1], [11.5, 24, -0.7, 0.9], [-1.5, 84, 0.2, 0.9], [3, 160, 1.1, 1], [14, 208, 0.3, 1], [-14, 226, 1.4, 1.1], [13, 268, 0.6, 1], [4, 318, 0.1, 1], [2, 346, -0.2, 1.1], [-31, 330, 0.15, 1], [-29.5, 366, -0.3, 0.9], [32, 398, 0.8, 1], [9.5, 402, 1.2, 0.9], [2, 470, 0.2, 1], [55, 496, 0.4, 1.1], [62, 478, 1.2, 1], [112, 474, 0.4, 1]]) {
    const o = item(x, z, s), dx = Math.sin(yaw) * 2.6 * s, dz = Math.cos(yaw) * 2.6 * s; if ([-1, -0.5, 0, 0.5, 1].some(t => beyond(x + dx * t, z + dz * t) < 0.6 || inRiver(x + dx * t, z + dz * t))) continue; for (const k of ['pine', 'birch', 'spruce']) scenery[k] = scenery[k].filter(p => { const l = clamp(((p.x - x) * dx + (p.z - z) * dz) / (dx * dx + dz * dz), -1, 1); return Math.hypot(p.x - x - dx * l, p.z - z - dz * l) > 0.8; });
    scenery.log.push({ ...o, dx, dz, solid: true });
  }
  // Niedriges Tundra-Gebüsch, nur Zierde
  const wet = (x, z) => pitDepth(x, z) > 0.01 || pitDepth(x - 0.6, z) > 0.01 || pitDepth(x + 0.6, z) > 0.01;
  for (let n = 0; n < 5200 && scenery.bush.length < 1150; n++) { const x = lerp(-60, 128, rnd()), z = lerp(-30, 570, rnd()), b = beyond(x, z), d = near(x, z).d; if (b > 30 || d < 3.6 || inRiver(x, z) || wet(x, z) || (b < 0 && rnd() < 0.55) || rnd() > 0.3 + 0.7 * grove(x + 20, z) || props.some(([a, c, q]) => Math.hypot(a - x, c - z) < q)) continue; add('bush', x, z, 0.4 + 0.5 * rnd()); }

  function scatter() {
    const out = { grass: [], fern: [], log: scenery.log };
    for (let n = 0; n < 26000 && out.grass.length < 5200; n++) {
      const p = ends[rnd() * ends.length | 0][0], a = rnd() * 6.283, r = 2.2 + rnd() ** 0.8 * 13, x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r, d = near(x, z).d; if (d < 2.3 || inRiver(x, z) || wet(x, z) || (z > 494 && z < 529 && d < 5) || rnd() > 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(x * 0.7 + 2 * Math.sin(z * 0.29))) || props.some(([q, c, w]) => Math.hypot(q - x, c - z) < w - 0.4)) continue;
      out.grass.push(item(x, z, lerp(0.5, 0.95, smooth(2.3, 5, d)) * (0.7 + 0.5 * rnd())));
    }
    // Wollgras auf den Bulten und am Moorrand, Schilf am Fluss
    for (const [c, u, r] of TUSSOCKS) for (let k = 0; k < 9; k++) { const a = rnd() * 6.283, q = r * 0.5 * Math.sqrt(rnd()), o = item(MOOR_X + u + Math.cos(a) * q, c + Math.sin(a) * q, 0.8 + 0.4 * rnd()); if (pitDepth(o.x, o.z) < 0.34) out.grass.push(o); }
    for (let k = 0; k < 520; k++) { const x = lerp(-60, 90, rnd()), e = rnd() < 0.5 ? -1 : 1, z = riverZ(x) + e * (10.6 + 2.6 * rnd()); if (near(x, z).d < 3.4) continue; out.grass.push(item(x, z, 1 + 0.7 * rnd())); }
    return out;
  }
  /* Baum für die Darstellung, siehe trees() in forest.js */
  const trees = () => { const list = []; for (const kind of ['pine', 'spruce', 'birch']) for (const o of scenery[kind]) { const b = beyond(o.x, o.z); list.push({ ...o, kind, near: b < 9, lift: kind !== 'spruce' && near(o.x, o.z).d < 6 ? 1.2 : 0 }); } return list; };

  const GATE = 3.6;
  function obstacles() {
    const list = [], put = (x, z, r, h, kind) => list.push({ x, z, r, top: groundHeight(x, z) + h, kind, anchor: null });
    for (const [k, r] of [['pine', 0.21], ['spruce', 0.2], ['birch', 0.19]]) for (const { x, z, s } of scenery[k]) if (beyond(x, z) < OFFROAD + 2) put(x, z, r * s, 6 * s, 'Baumstamm');
    for (const { x, z, s } of scenery.rock) if (beyond(x, z) < OFFROAD + 3) put(x, z, 0.95 * s, 1.05 * s, 'Fels');
    for (const { x, z, s } of scenery.stump) put(x, z, 0.3 * s, 0.45 * s, 'Baumstumpf');
    for (const o of scenery.log) for (const t of [-0.85, -0.5, -0.17, 0.17, 0.5, 0.85]) if (beyond(o.x + o.dx * t, o.z + o.dz * t) < OFFROAD + 2) put(o.x + o.dx * t, o.z + o.dz * t, 0.42 * o.s, 0.5 * o.s, 'Baumstamm');
    for (const c of G.CHECKPOINTS) for (const e of [-1, 1]) put(c.x + e * GATE * Math.cos(c.yaw), c.z - e * GATE * Math.sin(c.yaw), 0.08, 1.1, 'Pfosten');
    for (const e of [-1, 1]) { put(G.GOAL.x + e * GATE * Math.cos(G.GOAL.yaw), G.GOAL.z - e * GATE * Math.sin(G.GOAL.yaw), 0.13, 3.4, 'Zielbogen'); for (const p of PILES) put(p.x + e * 0.8 * Math.cos(p.yaw), p.z - e * 0.8 * Math.sin(p.yaw), 0.75, 1.1, 'Holzstapel'); }
    for (const e of [-1, 0, 1]) put(HUT.x + e * 2 * Math.cos(HUT.yaw), HUT.z - e * 2 * Math.sin(HUT.yaw), 1.9, 3.2, 'Station');
    for (const b of BARREL) put(b.x, b.z, 0.32, 0.9, 'Fass'); for (const s of SIGNS) put(s.x, s.z, 0.1, 2.2, 'Wegweiser'); put(CAMP.x, CAMP.z, 1.6, 1.8, 'Zelt');
    return list;
  }
  /* Schlammkacheln [tx, tz]: Uferschlamm, Moor (2 breit), Hanglöcher, Sumpf am Damm, Rillen, Auswaschungen */
  const tiles = [[-1, 13], ...[30, 31, 32, 33, 34, 35].flatMap(z => [[2, z], [3, z]]), [-2, 31], [-2, 34], ...[40, 41, 42, 43].map(z => [2, z]), ...[47, 48, 49, 50].map(z => [1, z]), ...[48, 49, 50].map(z => [4, z])];
  return G.map = { hardHeight, groundHeight, pitDepth, mudDepth, tiles, trailDist, floor, grip: GRIP, water: [RIVER, POND], waterLevel, flowAt, border, START: G.START, CHECKPOINTS: G.CHECKPOINTS, GOAL: G.GOAL, Trip, anchors, obstacles, roots, slabs, slabShape, scenery, trees, scatter,
    decks: G.decks, paths: { main: MAIN, side1: SIDE1, side2: SIDE2 }, places: { HUT, PILES, BARREL, CAMP, SIGNS, GATE }, beyond, near };
}
