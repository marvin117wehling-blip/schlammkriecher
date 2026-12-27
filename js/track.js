/* =====================================================================
   Waldstrecke – reine Daten und Rechnung, ohne Three.js: Wegverlauf,
   Waldboden, Schlammgruben, Spurrillen, Auswaschungen, Hindernisse, Winden-Anker, Checkpoints.
   Der Weg ist eine Kurve x = pathX(z). z läuft vom Start zum Ziel.
   ===================================================================== */
import { clamp, lerp, smooth } from './config.js';

/* ---------- Wegverlauf: Summe weicher Versätze [von z, bis z, Versatz nach links] ---------- */
const BENDS = [[12, 42, -10.24], [60, 88, 10.24], [126, 154, 9], [154, 184, -12], [184, 214, 11],
  [216, 236, 2.24], [246, 258, 0.7], [258, 270, -0.7], [275, 303, -10.24], [340, 364, 5]];   // Hohlweg liegt bei x = 10,24, Verschränkung bei x = 0 (Mitte ihrer Schlammkacheln)
const GOAL_Z = 372;
export function pathX(z) { let x = 0; for (let n = 0; n < BENDS.length; n++) x += BENDS[n][2] * smooth(BENDS[n][0], BENDS[n][1], z); return x; }
export function pathSlope(z) {
  let s = 0;
  for (let n = 0; n < BENDS.length; n++) { const b = BENDS[n], l = b[1] - b[0], t = clamp((z - b[0]) / l, 0, 1); s += b[2] * 6 * t * (1 - t) / l; }
  return s;
}
export const pathYaw = z => Math.atan(pathSlope(z));
/* Abschnitt B: schmale Ausweichspur rechts an der Senke vorbei */
export const bypassX = z => z < 88 ? -10.24 + 2.74 * smooth(60, 84, z) : -7.5 * (1 - smooth(107, 123, z));

/* Abstand zur nächsten befahrenen Spur (Weg oder Ausweichspur): bis etwa 1,5 m Erde, ab 2,9 m Wiese.
   Gleiche Quelle für Farbe (world.js) und Rollgeräusch (audio.js). */
export const trailDist = (x, z) => Math.min(Math.abs(x - pathX(z)) / Math.sqrt(1 + pathSlope(z) ** 2), z > 60 && z < 123 ? Math.abs(x - bypassX(z)) + 0.3 : 99);

/* Die beiden engen Steilpassagen, jeweils 0–1: Abschnitt D (Hohlweg) und E (Verschränkung) */
export const hollow = z => smooth(240, 245, z) * (1 - smooth(271, 277, z));
export const twist = z => smooth(311, 316, z) * (1 - smooth(332, 337, z));
/* Ausweichlinien: im Hohlweg ein Rad auf den Mittelsteg, das andere auf die linke Schulter, in der Verschränkung die Kammlinie links */
export const crestU = z => 0.77 * smooth(239, 243, z) * (1 - smooth(272, 276, z)) + 2.95 * smooth(307, 315, z) * (1 - smooth(332, 338, z));

/* Freier Fahrkorridor links und rechts vom Weg (Startwiese, Gabelung und Lichtung sind breiter, die Steilpassagen enger) */
const meadow = z => 7.5 * (1 - smooth(8, 26, z)) + 7 * smooth(GOAL_Z - 20, GOAL_Z - 6, z);
export const edgeL = z => pathX(z) + 4.3 + meadow(z) + 0.8 * smooth(80, 90, z) * (1 - smooth(108, 118, z)) - 2.2 * hollow(z);
export const edgeR = z => pathX(z) - 4.3 - meadow(z) - 5.2 * smooth(60, 80, z) * (1 - smooth(114, 128, z)) + 2.2 * hollow(z) + 1.8 * twist(z);
export const Z_MIN = -13, Z_MAX = GOAL_Z + 18, OFFROAD = 5;        // so weit darf das Auto über den Korridor hinaus

/* ---------- Wurzeln und überfahrbare Steine: kleine Höcker auf dem Waldboden ----------
   Gleiche Liste für Physik (bumpHeight) und Darstellung (world.js). u = Abstand links vom Weg. */
export const at = (z, u) => pathX(z) + u * Math.sqrt(1 + pathSlope(z) ** 2);
const root = (z, u, len, h, skew) => { const a = skew - pathYaw(z); return { x: at(z, u), z, c: Math.cos(a), s: Math.sin(a), len, h, w: 0.24 }; };
export const ROOTS = [
  root(137, 0.2, 5.4, 0.07, 0.15), root(141.5, -0.4, 5, 0.09, -0.25), root(143, 0.6, 4.6, 0.06, 0.1), root(149, 0, 5.6, 0.10, 0.3),
  root(155, 0.5, 5, 0.08, -0.2), root(157.2, -0.5, 4.6, 0.10, 0.12), root(163, 0, 5.4, 0.07, -0.3),
  root(178, 0.3, 5.4, 0.10, 0.2), root(181, -0.5, 4.8, 0.08, -0.15), root(186.5, 0.2, 5.4, 0.11, 0.28), root(192, -0.2, 5, 0.08, -0.25),
  root(194, 0.5, 4.6, 0.10, 0.05), root(200, 0, 5.4, 0.09, 0.22), root(206, 0, 5, 0.07, -0.18),
  // Verschränkung: dicke Querwurzeln auf den Rücken zwischen den Auswaschungen, dünne auf der Kammlinie
  root(326.1, -0.3, 4, 0.14, 0.1), root(330.6, -0.2, 4.2, 0.13, -0.12), root(319.4, 3.1, 1.9, 0.06, 0.1), root(325, 3.1, 1.9, 0.07, -0.15)
];
/* Freigespülte Wurzeln in den Böschungen: nur Darstellung, liegen außerhalb der Fahrspur */
export const BANK_ROOTS = [[247.5, 2.75, 1.7], [251, -2.7, 2], [255.5, 2.8, 2.2], [259.5, -2.75, 1.8], [264.5, 2.7, 1.9], [267.5, -2.8, 2.1], [317.5, -3, 1.9], [324.5, -3.05, 2.2], [331, -3, 1.8]]
  .map(([z, u, len], n) => root(z, u, len, 0.03, 1.4 + 0.12 * (n % 3)));
/* flat = Felsplatte mit ebener Oberseite und kurzer Kante statt runder Kuppe */
const slab = (z, u, r, h, flat = false) => ({ x: at(z, u), z, r, h, flat });
export const slabShape = (t, flat) => 1 - smooth(flat ? 0.55 : 0.15, 1, t);
export const SLABS = [
  slab(139.3, 0.9, 0.55, 0.13), slab(146, -0.8, 0.65, 0.16), slab(152.2, 0.85, 0.6, 0.14), slab(160, -0.9, 0.7, 0.17), slab(161.5, 1.7, 0.6, 0.15),
  slab(179.6, 0.8, 0.6, 0.15), slab(184, -0.85, 0.7, 0.18), slab(189.4, 0.9, 0.7, 0.17), slab(196.8, -0.8, 0.65, 0.16), slab(203, 0.85, 0.6, 0.15),
  slab(91.5, 0, 0.6, 0.1), slab(99, 0, 0.7, 0.11), slab(104.5, 0, 0.6, 0.09),
  slab(327.9, 0.8, 0.85, 0.16, true), slab(329.1, -0.85, 0.9, 0.18, true)                // Verschränkung: versetzte Felsstufen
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
    else v = o.h * slabShape(Math.sqrt(dx * dx + dz * dz) / o.r, o.flat);
    if (v > h) h = v;
  }
  return h;
}

/* ---------- Abschnitt D: zwei vorgeformte Spurrillen mit Mittelsteg ----------
   RUT_U passt zu beiden Spurweiten (1,50 m und 1,56 m). rutHard = Tiefe des festen Rillenbodens,
   rutMud = weiche Schicht darin. Sichtbar offen bleiben 20–25 cm, festgefahren bis 37 cm. */
export const RUT_U = 0.765;
const rutEnv = z => smooth(243.2, 246.6, z) * (1 - smooth(267.6, 271.2, z));
const wetSpot = z => smooth(253.5, 256.5, z) * (1 - smooth(261, 264, z));             // nasseste und tiefste Stelle
const rutHard = z => rutEnv(z) * (0.29 + 0.07 * wetSpot(z) + 0.012 * Math.sin(z * 1.1));
const rutMud = z => rutEnv(z) * (0.07 + 0.06 * wetSpot(z));
const rutShape = u => 1 - smooth(0.16, 0.43, Math.abs(Math.abs(u) - RUT_U));

/* ---------- Abschnitt E: schräge Auswaschungen, abwechselnd links (side 1) und rechts (−1) am tiefsten ---------- */
const WASHOUTS = [{ z: 318.4, side: 1, d: 0.34 }, { z: 321.1, side: -1, d: 0.4 }, { z: 323.8, side: 1, d: 0.4 }];
const WASH_W = 0.85, WASH_TAN = 0.42, WASH_COS = 1 / Math.sqrt(1 + WASH_TAN * WASH_TAN), WASH_BED = 0.27;   // tiefer als WASH_BED steht Schlamm
const washSide = (o, u) => smooth(-1.4, 0.6, u * o.side) * (1 - smooth(1.3, 1.95, Math.abs(u)));
const washAcross = (o, u, z) => (z - o.z - u * o.side * WASH_TAN) * WASH_COS;         // Abstand quer zur Rinne, + = bergauf

/* Rampe mit gleichmäßiger Steigung und weichem Ein- und Auslauf der Länge e, liefert 0–1 */
function ramp(a, b, e, z) {
  const t = clamp(z - a, 0, b - a), l = b - a;
  return (t < e ? t * t / (2 * e) : t > l - e ? l - e - (l - t) * (l - t) / (2 * e) : t - e / 2) / (l - e);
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
  if (z > 239) {
    h += 6.2 * ramp(243, 273, 4, z) + 4.7 * ramp(315, 333, 3, z);                     // Abschnitte D und E: 24 % und 31 % Steigung
    h += 1.4 * hollow(z) * smooth(0, 2, out) + 0.9 * twist(z) * smooth(0, 1.8, out);  // steile Erdböschungen
    if (z > 310 && z < 338) {
      const e = smooth(313.7, 316.5, z) * (1 - smooth(331, 334, z)); h += e * (0.2 * smooth(1.75, 2.2, u) - 0.05 * clamp(u - 2.2, 0, 1.8));   // Kammlinie: erhöht, hängt leicht nach außen
      for (let n = 0; n < WASHOUTS.length; n++) { const o = WASHOUTS[n]; h += 0.07 * washSide(o, u) * (1 - smooth(0.05, 0.5, Math.abs(washAcross(o, u, z) + WASH_W + 0.1))); }   // Erdwall unterhalb
    }
  }
  h += 4 * smooth(GOAL_Z + 16, GOAL_Z + 46, z) + 3 * smooth(-10, -30, z);
  return h;
}
/* Eintiefung in den festen Boden: Gruben, Spurrillen, Auswaschungen. Alle müssen vor dem Kachelrand auf
   null auslaufen, dort schließt das gröbere feste Gelände an */
export function pitDepth(x, z) {
  if (z > 48 && z < 57) {                                                             // Abschnitt A: flache Lehmpfütze
    return 0.17 * (1 - smooth(2.7, 4.1, Math.abs(x + 10.24))) * smooth(48.4, 50.6, z) * (1 - smooth(53.8, 56.6, z));
  }
  if (z > 89 && z < 108) {                                                            // Abschnitt B: tiefe Senke, links der Spur am tiefsten
    const side = smooth(-3.9, -2.5, x) * (1 - smooth(3.0, 4.4, x));
    return side * lerp(0.40, 0.46, smooth(-1.5, 1.5, x)) * smooth(89.2, 92.6, z) * (1 - smooth(101.5, 107.6, z));
  }
  if (z > 243 && z < 272) return rutHard(z) * rutShape((x - pathX(z)) / Math.sqrt(1 + pathSlope(z) ** 2));   // Abschnitt D
  if (z > 316 && z < 327) {                                                           // Abschnitt E, Weg verläuft hier gerade
    const u = x - pathX(z); let d = 0;
    for (let n = 0; n < WASHOUTS.length; n++) { const o = WASHOUTS[n]; d = Math.max(d, o.d * washSide(o, u) * (1 - smooth(0.12, WASH_W, Math.abs(washAcross(o, u, z))))); }
    return d;
  }
  return 0;
}
/* Unberührte Schlammdicke. Gruben sind fast voll, in Rillen und Auswaschungen steht er nur am Boden
   (quer eben, an den Wänden auf null), dadurch bleibt die feste Form sichtbar. */
export function mudDepth(x, z) {
  const d = pitDepth(x, z); if (d < 0.004) return 0;
  let t = z < 200 ? d - 0.025 * smooth(0, 0.1, d) : z < 300 ? d - rutHard(z) + rutMud(z) : d - WASH_BED;
  t = Math.max(0, t) * (1 + 0.05 * Math.sin(x * 5.1) * Math.sin(z * 4.3));
  return t < 0.004 && z > 200 ? 0 : t;
}
/* ground = sichtbare Geländefläche, hard = zusätzlich mit Wurzeln und Steinen (Physik) */
export const groundHeight = (x, z) => baseHeight(x, z) - pitDepth(x, z);
export const hardHeight = (x, z) => groundHeight(x, z) + bumpHeight(x, z);
/* Schlammkacheln im 10,24-m-Raster [tx, tz], siehe MudField */
export const MUD_TILES = [[-1, 4], [0, 8], [0, 9], [1, 23], [1, 24], [1, 25], [0, 30], [0, 31]];

/* ---------- Checkpoints, Hinweise, Ziel ---------- */
export const START = { x: 0, z: 0, yaw: 0 };
const spot = (z, name, tip) => ({ x: pathX(z), z, yaw: pathYaw(z), name, tip });
export const CHECKPOINTS = [
  spot(65, 'Gabelung', 'Links die tiefe Senke, rechts die schmale Ausweichspur.'),
  spot(125, 'Hangfuß', 'Jetzt der Wurzelhang. Langsam, Low-Range hilft.'),
  spot(170, 'Hangabsatz', 'Kurz durchatmen, dann das nächste Stück hinauf.'),
  spot(237, 'Hohlweg', 'Rillen ruhig ausfahren oder ein Rad auf den Mittelsteg setzen.'),
  spot(278, 'Hohlweg oben', 'Geschafft. Weiter zum Steilstück.'),
  spot(308, 'Steilstück', 'Auswaschungen: Low und Sperre. Links führt eine Kammlinie hoch.'),
  spot(338.5, 'Oberkante', 'Das Schwerste ist geschafft, die Hütte ist nah.')
];
export const GOAL = { x: pathX(GOAL_Z), z: GOAL_Z };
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
const anchor = (type, name, z, u, r) => ({ type, name, x: at(z, u), z, r });
export const ANCHORS = [
  anchor('post', 'Pfosten vor der Pfütze', 46.5, -4), anchor('tree', 'Baum hinter der Pfütze', 60, 4.2), anchor('post', 'Pfosten hinter der Pfütze', 59, -3.9),
  { type: 'post', name: 'Pfosten Senke Einfahrt', x: 4.9, z: 88 }, { type: 'tree', name: 'Baum Senke links', x: 5.3, z: 98.5 },
  { type: 'post', name: 'Pfosten Senke Mitte', x: -4.5, z: 100.5 }, { type: 'tree', name: 'Baum Senke Ausfahrt', x: 3.9, z: 111 },
  { type: 'post', name: 'Pfosten Senke Ausfahrt', x: -2.9, z: 112 }, { type: 'tree', name: 'Baum Ausweichspur', x: -9.9, z: 110 },
  anchor('tree', 'Baum Hangfuß', 140, -4.2), anchor('tree', 'Baum erste Kurve', 154, 4.2), anchor('post', 'Pfosten Hangabsatz', 168, -4),
  anchor('tree', 'Baum zweite Kurve', 184, -4.2), anchor('post', 'Pfosten Steilstück', 197, 4.1), anchor('tree', 'Baum Hangkante', 212, 4.2), anchor('post', 'Pfosten Hangkante', 215, -4),
  // Hohlweg: versetzt auf den Böschungen, der letzte oberhalb der Kante
  anchor('tree', 'Baum Hohlweg rechts', 254, -3, 0.31), anchor('tree', 'Baum Hohlweg links', 264, 3, 0.31), anchor('tree', 'Baum Hohlweg Kante', 273.5, -3, 0.31), anchor('post', 'Pfosten Hohlweg oben', 281, 3.4),
  // Verschränkung: rechts in der Böschung, links neben der Kammlinie, zwei an der Oberkante
  anchor('tree', 'Baum Steilstück rechts', 323, -3.5, 0.31), anchor('tree', 'Baum Kammlinie', 328, 4.9, 0.31), anchor('tree', 'Baum Oberkante', 335, -3.3, 0.31), anchor('post', 'Pfosten Oberkante', 341, 3.6)
];

/* ---------- Kulisse: feste Zufallsfolge, damit der Wald immer gleich aussieht ---------- */
let seed = 11;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
/* Listen für InstancedMesh: x, z, s = Größe, yaw, tint = Helligkeit */
export const SCENERY = { pine: [], spruce: [], bush: [], stump: [], rock: [] };
const put = (kind, x, z, s) => SCENERY[kind].push({ x, z, s, yaw: rnd() * 6.28, tint: 0.85 + rnd() * 0.3 });
export const HUT = { x: at(GOAL_Z + 9, 6.2), z: GOAL_Z + 9, yaw: -0.5 }, PILE = { x: at(GOAL_Z + 6, -6.4), z: GOAL_Z + 6, yaw: 0.35 }, SIGN = { x: 0.9, z: 21 };
export const GATE = 2.9;                                   // halbe Breite des Zielbogens

// Gabelung: Insel zwischen Senke und Ausweichspur, dazu Steine am rechten Rand
for (const [x, z, s] of [[-4.75, 90.2, 0.62], [-4.7, 95, 0.5], [-4.7, 104.6, 0.6], [-9.9, 93.5, 0.6], [-9.8, 98.6, 0.7], [-9.9, 105, 0.55], [-4.6, 86.6, 0.5]]) put('rock', x, z, s);
for (const [x, z, s] of [[-4.75, 92.6, 0.85], [-4.7, 97.6, 0.95], [-4.65, 106.8, 0.8], [-10.4, 96, 1]]) put('pine', x, z, s);
// Felsen und Stümpfe am Wegrand
for (const [z, u, s] of [[24, -5.4, 0.7], [36, 4.4, 0.6], [70, 4.6, 0.7], [134, 4.3, 0.7], [147, -3.9, 0.75], [151, -4.2, 0.55], [161, 4, 0.8], [174, 3.9, 0.6], [188, 3.8, 0.75], [193, -3.9, 0.6], [203.5, -3.8, 0.8], [221, 4.6, 0.7], [GOAL_Z - 10, -8, 0.9]]) put('rock', at(z, u), z, s);
for (const [z, u, s] of [[6, 7, 1.1], [30, -4.4, 1], [73.5, 4.4, 0.9], [120, 4.3, 1], [165, 4, 1.1], [208, -4.1, 1], [GOAL_Z - 16, 6, 1.2], [GOAL_Z + 4, -8.5, 1]]) put('stump', at(z, u), z, s);
// Neuer Abschnitt ab z = 220 [Art, z, u, Größe]: Kiefern und Steine dicht auf den Böschungskanten der Steilpassagen
const STEEP = [
  ['pine', 244, 3.2, 1], ['pine', 247.5, -3.3, 1.1], ['pine', 252.5, 3.3, 0.95], ['pine', 257.6, -3.25, 1.05], ['pine', 260.8, 3.35, 1.1], ['pine', 266.5, -3.3, 1], ['pine', 269, 3.4, 0.95],
  ['rock', 246.5, -2.75, 0.45], ['rock', 249.5, 2.8, 0.5], ['rock', 258, 2.75, 0.45], ['rock', 261.5, -2.75, 0.5], ['rock', 270.5, 2.75, 0.5],
  ['pine', 316.5, -3.6, 1], ['pine', 330.8, -3.7, 1.05], ['rock', 319.5, -3.2, 0.6], ['rock', 327.5, -3.15, 0.55], ['rock', 333, 4.9, 0.7],
  ['rock', 291, 4.2, 0.7], ['rock', 298, -4.3, 0.8], ['rock', 352, -4.5, 0.7], ['stump', 230, 4.6, 1.1], ['stump', 285, -4.2, 1], ['stump', 312, 4.9, 1], ['stump', 346, 4.4, 1]
].map(([kind, z, u, s]) => ({ kind, x: at(z, u), z, s }));
// Wald: gestörtes Raster. Am Weg Kiefern mit hoher Krone, damit die Kamera darunter frei bleibt.
for (let gz = -30; gz < GOAL_Z + 48; gz += 3.9) for (let gx = -30; gx <= 30; gx += 3.9) {
  const z = gz + rnd() * 2.8, x = pathX(z) + gx + rnd() * 2.8, out = Math.max(x - edgeL(z), edgeR(z) - x), s = 0.85 + rnd() * 0.6, pick = rnd();
  const end = z < -14 || z > GOAL_Z + 20;
  if (!end && out < 1.2) continue;
  if (ANCHORS.some(a => Math.hypot(a.x - x, a.z - z) < 1.8) || STEEP.some(a => Math.hypot(a.x - x, a.z - z) < 1.6)) continue;
  if (pick < 0.07) put('bush', x, z, s); else put(out < 7 && !end ? 'pine' : pick < 0.8 ? 'spruce' : 'pine', x, z, s);
}
for (const { kind, x, z, s } of STEEP) put(kind, x, z, s);
for (let n = 0; n < 330; n++) {
  const z = -12 + rnd() * (GOAL_Z + 39), side = rnd() < 0.5, x = side ? edgeL(z) + 0.3 + rnd() * 5 : edgeR(z) - 0.3 - rnd() * 5;
  if (z > 86 && z < 112 && side === false && x > -10.6) continue;
  if (hollow(z) + twist(z) > 0 && Math.max(x - edgeL(z), edgeR(z) - x) < 1.4) continue;   // Rillen und Kammlinie bleiben frei einsehbar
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
