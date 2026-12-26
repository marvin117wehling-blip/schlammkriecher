/* =====================================================================
   Waldstrecke – reine Daten und Rechnung, ohne Three.js: Wegverlauf,
   Waldboden, Schlammgruben, Hindernisse, Winden-Anker, Checkpoints.
   Der Weg ist eine Kurve x = pathX(z). z läuft vom Start zum Ziel.
   ===================================================================== */
import { clamp, lerp, smooth } from './config.js';

/* ---------- Wegverlauf: Summe weicher Versätze [von z, bis z, Versatz nach links] ---------- */
const BENDS = [[12, 42, -10.24], [60, 88, 10.24], [126, 154, 9], [154, 184, -12], [184, 214, 11], [214, 240, -4]];
export function pathX(z) { let x = 0; for (let n = 0; n < BENDS.length; n++) x += BENDS[n][2] * smooth(BENDS[n][0], BENDS[n][1], z); return x; }
export function pathSlope(z) {
  let s = 0;
  for (let n = 0; n < BENDS.length; n++) { const b = BENDS[n], l = b[1] - b[0], t = clamp((z - b[0]) / l, 0, 1); s += b[2] * 6 * t * (1 - t) / l; }
  return s;
}
export const pathYaw = z => Math.atan(pathSlope(z));
/* Abschnitt B: schmale Ausweichspur rechts an der Senke vorbei */
export const bypassX = z => z < 88 ? -10.24 + 2.74 * smooth(60, 84, z) : -7.5 * (1 - smooth(107, 123, z));

/* Freier Fahrkorridor links und rechts vom Weg (Startwiese, Gabelung und Lichtung sind breiter) */
const meadow = z => 7.5 * (1 - smooth(8, 26, z)) + 7 * smooth(226, 240, z);
export const edgeL = z => pathX(z) + 4.3 + meadow(z) + 0.8 * smooth(80, 90, z) * (1 - smooth(108, 118, z));
export const edgeR = z => pathX(z) - 4.3 - meadow(z) - 5.2 * smooth(60, 80, z) * (1 - smooth(114, 128, z));
export const Z_MIN = -13, Z_MAX = 264, OFFROAD = 5;        // so weit darf das Auto über den Korridor hinaus

/* ---------- Wurzeln und überfahrbare Steine: kleine Höcker auf dem Waldboden ----------
   Gleiche Liste für Physik (bumpHeight) und Darstellung (world.js). u = Abstand links vom Weg. */
export const at = (z, u) => pathX(z) + u * Math.sqrt(1 + pathSlope(z) ** 2);
const root = (z, u, len, h, skew) => { const a = skew - pathYaw(z); return { x: at(z, u), z, c: Math.cos(a), s: Math.sin(a), len, h, w: 0.24 }; };
export const ROOTS = [
  root(137, 0.2, 5.4, 0.07, 0.15), root(141.5, -0.4, 5, 0.09, -0.25), root(143, 0.6, 4.6, 0.06, 0.1), root(149, 0, 5.6, 0.10, 0.3),
  root(155, 0.5, 5, 0.08, -0.2), root(157.2, -0.5, 4.6, 0.10, 0.12), root(163, 0, 5.4, 0.07, -0.3),
  root(178, 0.3, 5.4, 0.10, 0.2), root(181, -0.5, 4.8, 0.08, -0.15), root(186.5, 0.2, 5.4, 0.11, 0.28), root(192, -0.2, 5, 0.08, -0.25),
  root(194, 0.5, 4.6, 0.10, 0.05), root(200, 0, 5.4, 0.09, 0.22), root(206, 0, 5, 0.07, -0.18)
];
const slab = (z, u, r, h) => ({ x: at(z, u), z, r, h });
export const SLABS = [
  slab(139.3, 0.9, 0.55, 0.13), slab(146, -0.8, 0.65, 0.16), slab(152.2, 0.85, 0.6, 0.14), slab(160, -0.9, 0.7, 0.17), slab(161.5, 1.7, 0.6, 0.15),
  slab(179.6, 0.8, 0.6, 0.15), slab(184, -0.85, 0.7, 0.18), slab(189.4, 0.9, 0.7, 0.17), slab(196.8, -0.8, 0.65, 0.16), slab(203, 0.85, 0.6, 0.15),
  slab(91.5, 0, 0.6, 0.1), slab(99, 0, 0.7, 0.11), slab(104.5, 0, 0.6, 0.09)
];
for (const [n, z, u] of [[10, 91.5, 0.8], [11, 99, -0.75], [12, 104.5, 0.75]]) SLABS[n].x = bypassX(z) + u;
const BUCKET = 4, buckets = Array.from({ length: Math.ceil(Z_MAX / BUCKET) }, () => []);
const file = (o, reach) => { for (let k = Math.floor((o.z - reach) / BUCKET); k <= Math.floor((o.z + reach) / BUCKET); k++) buckets[k].push(o); };
for (const o of ROOTS) file(o, o.len / 2 * Math.abs(o.s) + o.w);
for (const o of SLABS) file(o, o.r);
export function bumpHeight(x, z) {
  const list = z > 0 && z < Z_MAX ? buckets[Math.floor(z / BUCKET)] : null; if (!list) return 0;
  let h = 0;
  for (let n = 0; n < list.length; n++) {
    const o = list[n], dx = x - o.x, dz = z - o.z; let v;
    if (o.len) v = o.h * (1 - smooth(0.04, o.w, Math.abs(dz * o.c - dx * o.s))) * (1 - smooth(o.len / 2 - 0.5, o.len / 2, Math.abs(dx * o.c + dz * o.s)));
    else v = o.h * (1 - smooth(0.15 * o.r, o.r, Math.sqrt(dx * dx + dz * dz)));
    if (v > h) h = v;
  }
  return h;
}

/* ---------- Schicht 1: harter Untergrund (analytisch) ---------- */
export function baseHeight(x, z) {
  const sl = pathSlope(z), u = (x - pathX(z)) / Math.sqrt(1 + sl * sl);
  let h = 0.022 * Math.sin(x * 1.3 + z * 0.7) + 0.018 * Math.sin(z * 1.9 - x * 0.6);
  h += 0.35 * Math.sin(z * 0.06) * smooth(10, 30, z);                                 // sanfte Wellen im Weg
  h += 5.2 * smooth(130, 164, z) + 5.0 * smooth(176, 212, z);                         // Abschnitt C: zwei Rampen mit Absatz
  h += 0.10 * Math.sin((z - 134) * 0.09) * clamp(u, -6, 6) * smooth(134, 146, z) * (1 - smooth(202, 214, z));   // Seitenneigung am Hang
  h += 0.15 * clamp(-5.3 - x, 0, 4.2) * smooth(82, 90, z) * (1 - smooth(104, 114, z));   // Ausweichspur kippt zur Senke hin
  const out = Math.max(x - edgeL(z), edgeR(z) - x, 0);                                // außerhalb des Korridors
  h += 1.15 * smooth(0, 4, out) + 4.5 * smooth(3, 28, out) * (0.75 + 0.25 * Math.sin(z * 0.09 + x * 0.06));
  h += 4 * smooth(262, 292, z) + 3 * smooth(-10, -30, z);
  return h;
}
/* Gruben müssen vor dem Kachelrand auf null auslaufen, dort schließt das feste Gelände an */
export function pitDepth(x, z) {
  if (z > 48 && z < 57) {                                                             // Abschnitt A: flache Lehmpfütze
    return 0.17 * (1 - smooth(2.7, 4.1, Math.abs(x + 10.24))) * smooth(48.4, 50.6, z) * (1 - smooth(53.8, 56.6, z));
  }
  if (z > 89 && z < 108) {                                                            // Abschnitt B: tiefe Senke, links der Spur am tiefsten
    const side = smooth(-3.9, -2.5, x) * (1 - smooth(3.0, 4.4, x));
    return side * lerp(0.40, 0.46, smooth(-1.5, 1.5, x)) * smooth(89.2, 92.6, z) * (1 - smooth(101.5, 107.6, z));
  }
  return 0;
}
/* ground = sichtbare Geländefläche, hard = zusätzlich mit Wurzeln und Steinen (Physik) */
export const groundHeight = (x, z) => baseHeight(x, z) - pitDepth(x, z);
export const hardHeight = (x, z) => groundHeight(x, z) + bumpHeight(x, z);
/* Schlammkacheln im 10,24-m-Raster [tx, tz], siehe MudField */
export const MUD_TILES = [[-1, 4], [0, 8], [0, 9]];

/* ---------- Checkpoints, Hinweise, Ziel ---------- */
export const START = { x: 0, z: 0, yaw: 0 };
const spot = (z, name, tip) => ({ x: pathX(z), z, yaw: pathYaw(z), name, tip });
export const CHECKPOINTS = [
  spot(65, 'Gabelung', 'Links die tiefe Senke, rechts die schmale Ausweichspur.'),
  spot(125, 'Hangfuß', 'Jetzt der Wurzelhang. Langsam, Low-Range hilft.'),
  spot(170, 'Hangabsatz', 'Kurz durchatmen, dann das letzte Stück hinauf.')
];
export const GOAL = { x: pathX(246), z: 246 };
/* Merkt sich den Fortschritt. update() liefert neuen Checkpoint, 'goal' oder null. */
export class Trip {
  constructor() { this.reset(); }
  reset() { this.cp = -1; this.arrived = false; }
  get spot() { return this.cp < 0 ? START : CHECKPOINTS[this.cp]; }
  update(x, z) {
    if (x > edgeL(z) + 1 || x < edgeR(z) - 1) return null;
    if (!this.arrived && z > GOAL.z) { this.arrived = true; this.cp = CHECKPOINTS.length - 1; return 'goal'; }
    let n = this.cp; while (n + 1 < CHECKPOINTS.length && z > CHECKPOINTS[n + 1].z) n++;
    if (n === this.cp) return null;
    this.cp = n; return CHECKPOINTS[n];
  }
}

/* ---------- Winden-Anker (Format siehe createAnchors in world.js) ---------- */
const anchor = (type, name, z, u) => ({ type, name, x: at(z, u), z });
export const ANCHORS = [
  anchor('post', 'Pfosten vor der Pfütze', 46.5, -4), anchor('tree', 'Baum hinter der Pfütze', 60, 4.2), anchor('post', 'Pfosten hinter der Pfütze', 59, -3.9),
  { type: 'post', name: 'Pfosten Senke Einfahrt', x: 4.9, z: 88 }, { type: 'tree', name: 'Baum Senke links', x: 5.3, z: 98.5 },
  { type: 'post', name: 'Pfosten Senke Mitte', x: -4.5, z: 100.5 }, { type: 'tree', name: 'Baum Senke Ausfahrt', x: 3.9, z: 111 },
  { type: 'post', name: 'Pfosten Senke Ausfahrt', x: -2.9, z: 112 }, { type: 'tree', name: 'Baum Ausweichspur', x: -9.9, z: 110 },
  anchor('tree', 'Baum Hangfuß', 140, -4.2), anchor('tree', 'Baum erste Kurve', 154, 4.2), anchor('post', 'Pfosten Hangabsatz', 168, -4),
  anchor('tree', 'Baum zweite Kurve', 184, -4.2), anchor('post', 'Pfosten Steilstück', 197, 4.1), anchor('tree', 'Baum Hangkante', 212, 4.2), anchor('post', 'Pfosten Hangkante', 215, -4)
];

/* ---------- Kulisse: feste Zufallsfolge, damit der Wald immer gleich aussieht ---------- */
let seed = 11;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
/* Listen für InstancedMesh: x, z, s = Größe, yaw, tint = Helligkeit */
export const SCENERY = { pine: [], spruce: [], bush: [], stump: [], rock: [] };
const put = (kind, x, z, s) => SCENERY[kind].push({ x, z, s, yaw: rnd() * 6.28, tint: 0.85 + rnd() * 0.3 });
export const HUT = { x: at(255, 6.2), z: 255, yaw: -0.5 }, PILE = { x: at(252, -6.4), z: 252, yaw: 0.35 }, SIGN = { x: 0.9, z: 21 };
export const GATE = 2.9;                                   // halbe Breite des Zielbogens

// Gabelung: Insel zwischen Senke und Ausweichspur, dazu Steine am rechten Rand
for (const [x, z, s] of [[-4.75, 90.2, 0.62], [-4.7, 95, 0.5], [-4.7, 104.6, 0.6], [-9.9, 93.5, 0.6], [-9.8, 98.6, 0.7], [-9.9, 105, 0.55], [-4.6, 86.6, 0.5]]) put('rock', x, z, s);
for (const [x, z, s] of [[-4.75, 92.6, 0.85], [-4.7, 97.6, 0.95], [-4.65, 106.8, 0.8], [-10.4, 96, 1]]) put('pine', x, z, s);
// Felsen und Stümpfe am Wegrand
for (const [z, u, s] of [[24, -5.4, 0.7], [36, 4.4, 0.6], [70, 4.6, 0.7], [134, 4.3, 0.7], [147, -3.9, 0.75], [151, -4.2, 0.55], [161, 4, 0.8], [174, 3.9, 0.6], [188, 3.8, 0.75], [193, -3.9, 0.6], [203.5, -3.8, 0.8], [221, 4.6, 0.7], [236, -8, 0.9]]) put('rock', at(z, u), z, s);
for (const [z, u, s] of [[6, 7, 1.1], [30, -4.4, 1], [73.5, 4.4, 0.9], [120, 4.3, 1], [165, 4, 1.1], [208, -4.1, 1], [230, 6, 1.2], [250, -8.5, 1]]) put('stump', at(z, u), z, s);
// Wald: gestörtes Raster. Am Weg Kiefern mit hoher Krone, damit die Kamera darunter frei bleibt.
for (let gz = -30; gz < 294; gz += 3.9) for (let gx = -30; gx <= 30; gx += 3.9) {
  const z = gz + rnd() * 2.8, x = pathX(z) + gx + rnd() * 2.8, out = Math.max(x - edgeL(z), edgeR(z) - x), s = 0.85 + rnd() * 0.6, pick = rnd();
  const end = z < -14 || z > 266;
  if (!end && out < 1.2) continue;
  if (ANCHORS.some(a => Math.hypot(a.x - x, a.z - z) < 1.8)) continue;
  if (pick < 0.07) put('bush', x, z, s); else put(out < 7 && !end ? 'pine' : pick < 0.8 ? 'spruce' : 'pine', x, z, s);
}
for (let n = 0; n < 230; n++) {
  const z = -12 + rnd() * 285, side = rnd() < 0.5, x = side ? edgeL(z) + 0.3 + rnd() * 5 : edgeR(z) - 0.3 - rnd() * 5;
  if (z > 86 && z < 112 && side === false && x > -10.6) continue;
  put('bush', x, z, 0.5 + rnd() * 0.6);
}

/* Hindernisse als stehende Zylinder { x, z, r, top, kind }, nur soweit das Auto sie erreicht */
const TRUNK = { pine: 0.21, spruce: 0.2 };
export function trackObstacles() {
  const list = [], add = (x, z, r, h, kind) => list.push({ x, z, r, top: baseHeight(x, z) + h, kind, anchor: null });
  for (const k of ['pine', 'spruce']) for (const { x, z, s } of SCENERY[k])
    if (z > Z_MIN - 4 && z < Z_MAX + 4 && x < edgeL(z) + OFFROAD + 2 && x > edgeR(z) - OFFROAD - 2) add(x, z, TRUNK[k] * s, 6 * s, 'Baumstamm');
  for (const { x, z, s } of SCENERY.rock) add(x, z, 0.95 * s, 1.05 * s, 'Fels');
  for (const { x, z, s } of SCENERY.stump) add(x, z, 0.3 * s, 0.45 * s, 'Baumstumpf');
  for (const e of [-1, 1]) {
    for (const c of CHECKPOINTS) add(at(c.z, e * 3.1), c.z, 0.08, 1.1, 'Pfosten');
    add(GOAL.x + e * GATE, GOAL.z, 0.13, 3.2, 'Zielbogen');
    add(HUT.x + e * 1.05 * Math.cos(HUT.yaw), HUT.z - e * 1.05 * Math.sin(HUT.yaw), 1.75, 3, 'Hütte');
    add(PILE.x + e * 0.8 * Math.cos(PILE.yaw), PILE.z - e * 0.8 * Math.sin(PILE.yaw), 0.75, 1.1, 'Holzstapel');
  }
  add(SIGN.x, SIGN.z, 0.1, 2.2, 'Wegweiser');
  return list;
}
