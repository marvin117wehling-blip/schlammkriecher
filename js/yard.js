/* =====================================================================
   Karte „Hof“: der eigene Forstbetrieb als Zuhause, ohne Three.js und ohne DOM.
   Lage aller Bauten, Stellplätze, Boden, Schlamm und Hindernisse je Ausbaustufe. Aussehen: yardlook.js, Betrieb: hub.js.
   Blick von vorn (−z) auf den Hof: x wächst nach links. Links Haus und Waschplatz, in der Mitte Werkstatt und Stellplätze, rechts Tor und Sägewerk.

   yard hält den Ausbau (BASE in config.js) und das gewählte Auto. Beides setzt hub.js, bevor die Karte geladen wird.
   ===================================================================== */
import { PAY, FLOOR, clamp, smooth } from './config.js';

export const yard = { base: { place: 0, shop: 0, saw: 0, wash: 0 }, car: 'starter' };

/* ---------- Plan des Hofs. yaw dreht eine Baugruppe, ihre Vorderseite zeigt bei 0 nach −z ---------- */
export const BAYS = { starter: { x: 3.5, z: 2.4, yaw: Math.PI }, fourby: { x: 0, z: 2.4, yaw: Math.PI }, ural: { x: -3.9, z: 2.6, yaw: Math.PI } };   // Stellplätze, Front zum Betrachter
export const TRAILER_BAY = { x: 7.2, z: 3.2, yaw: Math.PI };   // Schwerpunkt des geparkten Anhängers
export const HUT = { x: 14.2, z: 9.6, yaw: 0.45, s: 1.3 };
export const SHOP = { x: 3.6, z: 13, yaw: 0, w: 8.4, d: 6.2 };
export const SAW = { x: -14.6, z: 10.4, yaw: -0.32 };
export const LOGS = { x: -17.4, z: 0.6, yaw: 1.25 };           // Polter am Rand der Abladefläche
export const WASH = { x: 13.6, z: -5.4, yaw: 0.25, w: 3.6, l: 6.4 };
export const GATE = { x: -7.4, z: 17.5, half: 3 };
export const SIGN = { x: -3.9, z: 16 };
/* Schon freigehalten für die nächsten Etappen: Abladezone vor dem Sägewerk und Platz der Auftragstafel */
export const UNLOAD = { x: -12.4, z: 3.4, r: 3 }, BOARD = { x: -2.4, z: 11.4, yaw: 0 };
export const LAMPS = [[-10.4, -9.4], [-10.4, 8.2], [10.2, -9.4], [10.2, 7.2]];
/* Befestigte Fläche der letzten Stufe, Rinne quer davor */
export const PAVED = { x0: -9.6, x1: 9.6, z0: -8.4, z1: 9.4, drain: -2.6 };
/* Punkt (u, v) einer gedrehten Baugruppe */
export const spot = (o, u, v) => ({ x: o.x + u * Math.cos(o.yaw) + v * Math.sin(o.yaw), z: o.z - u * Math.sin(o.yaw) + v * Math.cos(o.yaw) });

/* ---------- Wege: Zufahrt durch das Tor, Wendeschleife vor den Stellplätzen ---------- */
const ROAD = [[-7.4, 74], [-7.4, -3], [-5.6, -8], [-1, -9.6], [2.4, -8], [3.5, -4], [3.5, 3.4]], STUBS = [[[0, 3.4], [0, -9]], [[-3.9, 3.8], [-3.9, -8.4]]], PAD = [[3, -8.6], [9, -7.4], [13.2, -7]];
const lineDist = (l, x, z) => { let m = 1e9; for (let n = 0; n + 1 < l.length; n++) { const [ax, az] = l[n], dx = l[n + 1][0] - ax, dz = l[n + 1][1] - az, t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1), a = x - ax - dx * t, b = z - az - dz * t; m = Math.min(m, Math.sqrt(a * a + b * b)); } return m; };
export const trailDist = (x, z) => Math.min(lineDist(ROAD, x, z), lineDist(STUBS[0], x, z), lineDist(STUBS[1], x, z), lineDist(PAD, x, z) + 0.5);

/* Lichtung: wie weit ein Punkt schon im Wald steht (negativ = auf dem Hof oder dem Weg) */
const X = 22.5, Z0 = -21.5, Z1 = 20.5;
export const beyond = (x, z) => Math.min(Math.max(Math.abs(x) - X, Z0 - z, z - Z1), z > 0 ? Math.abs(x - GATE.x) - 3.1 : 1e9);
/* Rand der Schotterfläche: 0 innen bis 1 draußen */
export const gravelEdge = (x, z) => smooth(-0.9, 0.9, Math.max(Math.abs(x + 0.6) - 12.2, -11.8 - z, z - 11) + 0.55 * Math.sin(x * 0.8 + 1.3 * Math.sin(z * 0.6)) + 0.35 * Math.sin(z * 1.4 - x * 0.5));

/* ---------- Boden ---------- */
/* Matschige Mulden der Stufe 0, sie bleiben ganz in den vier Schlammkacheln */
const TILES = [[-1, -2], [0, -2], [-1, -1], [0, -1]];
export function pitDepth(x, z) {
  if (yard.base.place > 0 || x < -14.6 || x > 4.6 || z < -13.4 || z > 5.7) return 0;
  const d = Math.min(lineDist(ROAD, x, z), lineDist(STUBS[0], x, z), lineDist(STUBS[1], x, z)) + 0.25 * Math.sin(x * 1.3 + 1.1 * Math.sin(z * 0.9)), rut = 1 - smooth(0.7, 1.9, d), hole = smooth(0.35, 0.9, Math.sin(x * 0.74 + 0.6) * Math.sin(z * 0.61 - 0.4)) * (1 - smooth(2, 4, d));
  return 0.15 * Math.max(rut * (0.72 + 0.28 * Math.sin(x * 2.1 + z * 1.7)), hole) * smooth(4.5, 3.9, x) * smooth(5.6, 3.8, z) * smooth(-13.3, -11.5, z);
}
export const mudDepth = (x, z) => 0.94 * pitDepth(x, z);
function land(x, z) {
  const b = Math.max(0, beyond(x, z) + 1.5), n = Math.sin(x * 0.11 + 1.2 * Math.sin(z * 0.07)) + 0.6 * Math.sin(z * 0.16 - x * 0.05);
  const in_ = yard.base.place ? gravelEdge(x, z) : 1;          // Schotter und Pflaster liegen ganz eben
  return smooth(0, 18, b) * (1.1 + 0.8 * n) + in_ * 0.05 * (Math.sin(x * 0.63 + 0.8 * Math.sin(z * 0.41)) + Math.sin(z * 0.77)) * (1 - smooth(0, 6, b));
}
/* Unter den Bauten bleibt der Boden waagerecht, sonst schweben Ecken */
const FLAT = [[HUT, 4.6], [SHOP, 5.4], [SAW, 5.6], [WASH, 3.6], [LOGS, 2.6]];
export function groundHeight(x, z) {
  let k = 1; for (const [o, r] of FLAT) { const dx = x - o.x, dz = z - o.z; k = Math.min(k, smooth(r, r + 2.5, Math.sqrt(dx * dx + dz * dz))); }
  return land(x, z) * k - pitDepth(x, z);
}

/* ---------- Wald, Büsche und Gras: fester Zufall, bei jedem Besuch gleich ---------- */
const item = (x, z, s, rnd) => ({ x, z, s, yaw: rnd() * 6.283, tint: 0.8 + rnd() * 0.4 });
const random = seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const scenery = { pine: [], spruce: [], birch: [], rock: [], stump: [], bush: [], log: [] };
{
  const rnd = random(20817), all = [];
  for (let gz = -56; gz < 62; gz += 4.1) for (let gx = -58; gx < 58; gx += 4.1) {
    const x = gx + rnd() * 3, z = gz + rnd() * 3, s = 0.85 + rnd() * 0.5, pick = rnd(), b = beyond(x, z); if (b < 1.6 || rnd() > (b < 14 ? 0.86 : 0.6)) continue;
    if (all.some(o => (o.x - x) ** 2 + (o.z - z) ** 2 < 3.2)) continue;
    const o = item(x, z, s, rnd); all.push(o); scenery[pick < 0.42 ? 'spruce' : pick < 0.8 ? 'pine' : 'birch'].push(o);
  }
  for (const [x, z, s] of [[21.4, -13, 0.9], [-21.6, -9.5, 1.1], [20.8, 17.2, 0.8], [-21, 18.4, 0.7]]) scenery.rock.push(item(x, z, s, rnd));
  for (const [x, z, s] of [[-20.4, -14, 1], [18.6, -16.4, 0.9], [-19.6, -17.2, 0.8]]) scenery.stump.push(item(x, z, s, rnd));
  for (let n = 0; n < 900 && scenery.bush.length < 150; n++) { const x = (rnd() - 0.5) * 70, z = (rnd() - 0.5) * 66, b = beyond(x, z); if (b < 0.4 || b > 11) continue; scenery.bush.push(item(x, z, 0.6 + rnd() * 0.7, rnd)); }
}
export const trees = () => ['pine', 'spruce', 'birch'].flatMap(kind => scenery[kind].map(o => ({ ...o, kind, near: beyond(o.x, o.z) < 5, lift: 0 })));
const built = (x, z) => FLAT.some(([o, r]) => (o.x - x) ** 2 + (o.z - z) ** 2 < (r - 0.6) ** 2);
export function scatter() {
  const rnd = random(4711), out = { grass: [], fern: [], log: [] }, bare = yard.base.place > 0;
  for (let n = 0; n < 9000 && out.grass.length < 1500; n++) {
    const x = (rnd() - 0.5) * 56, z = (rnd() - 0.5) * 54, b = beyond(x, z), d = trailDist(x, z); if (b > 5 || d < 2.4 || built(x, z) || pitDepth(x, z) > 0.01 || (bare && gravelEdge(x, z) < 0.8) || (b < -1.5 && rnd() > 0.45 * (0.5 + 0.5 * Math.sin(x * 0.7 + 2 * Math.sin(z * 0.4))))) continue;
    out.grass.push(item(x, z, (0.5 + 0.5 * rnd()) * (b < -3 ? 0.7 : 1), rnd));
  }
  for (let n = 0; n < 700 && out.fern.length < 170; n++) { const x = (rnd() - 0.5) * 62, z = (rnd() - 0.5) * 60, b = beyond(x, z); if (b < 0.6 || b > 9) continue; out.fern.push(item(x, z, 0.65 + rnd() * 0.5, rnd)); }
  return out;
}

/* ---------- Hindernisse je Ausbaustufe. Geparkte Autos kommen in hub.js dazu ---------- */
export function obstacles() {
  const list = [], { place, shop, saw, wash } = yard.base, put = (x, z, r, h, kind) => list.push({ x, z, r, top: groundHeight(x, z) + h, kind, anchor: null });
  const on = (o, u, v, r, h, kind) => { const p = spot(o, u, v); put(p.x, p.z, r, h, kind); };
  for (const [k, r] of [['pine', 0.21], ['spruce', 0.2], ['birch', 0.19]]) for (const o of scenery[k]) if (beyond(o.x, o.z) < 6) put(o.x, o.z, r * o.s, 6 * o.s, 'Baumstamm');
  for (const o of scenery.rock) put(o.x, o.z, 0.95 * o.s, 1.05 * o.s, 'Fels'); for (const o of scenery.stump) put(o.x, o.z, 0.3 * o.s, 0.45 * o.s, 'Baumstumpf');
  for (const e of [-1.05, 1.05]) on(HUT, e * HUT.s, 0, 1.75 * HUT.s, 4.5, 'Haus');
  for (const e of [-1, 1]) put(GATE.x + e * GATE.half, GATE.z, 0.16, 3.4, 'Torpfosten');
  put(SIGN.x, SIGN.z, 0.12, 2.6, 'Wegweiser'); for (const e of [-0.75, 0.75]) on(BOARD, e, 0, 0.09, 2.2, 'Tafel');
  for (const e of [-0.9, 0.9]) on(LOGS, e, 0, 0.85, 1.3, 'Holzstapel');
  // Werkstatt: Bock und Plane, dann sechs Pfosten mit Werkbank, zuletzt drei geschlossene Wände
  if (shop === 0) { on(SHOP, -1, -1.6, 0.7, 1, 'Holzbock'); on(SHOP, 1.3, -1.5, 0.6, 1, 'Werkzeugkiste'); }
  else {
    const w = SHOP.w / 2, d = SHOP.d / 2;
    if (shop === 1) for (const e of [-1, 0, 1]) for (const f of [-1, 1]) on(SHOP, e * (w - 0.3), f * (d - 0.4), 0.13, 2.6, 'Pfosten');
    else { for (let u = -w; u <= w + 0.01; u += 0.7) on(SHOP, u, d, 0.25, 3.4, 'Wand'); for (let v = -d; v < d; v += 0.7) for (const e of [-1, 1]) on(SHOP, e * w, v, 0.2, 3.4, 'Wand'); for (const u of [w + 0.75, w + 1.4]) on(SHOP, u, -d + 0.7, 0.42, 1.1, 'Reifenstapel'); }
    for (const u of [-2.4, -1.2, 0]) on(SHOP, u, d - 0.75, 0.5, 1, 'Werkbank'); on(SHOP, -w - 0.7, -d + 0.9, 0.34, 0.95, 'Fass');
  }
  if (saw === 0) for (const u of [-1, 0, 1]) on(SAW, u, 0, 0.6, 0.9, 'Sägebock');
  else {
    for (const e of [-1, 0, 1]) for (const f of [-1, 1]) on(SAW, e * 4, f * 1.9, 0.14, 2.8, 'Pfosten');
    for (const u of [-3, -2, 0.6, 1.8, 3]) on(SAW, u, 0.4, 0.75, 1.3, saw > 1 ? 'Sägewerk' : 'Holzstapel');
    if (saw > 1) for (const u of [-3.4, -1.4]) on(SAW, u, -3.7, 0.7, 1, 'Bretterstapel');
  }
  if (wash) for (const f of [-1.6, -0.9]) on(WASH, WASH.w / 2 + 0.55, f, 0.32, 0.95, 'Fass');
  if (place > 1) for (const [x, z] of LAMPS) put(x, z, 0.1, 3.4, 'Hoflampe');
  return list;
}

/* ---------- Kein Fahrtverlauf: nur wer durchs Tor fährt, möchte auf die Strecke ---------- */
class Trip {
  constructor() { this.reset(); }
  reset() { this.cp = -1; this.arrived = false; this.out = false; }
  get spot() { return BAYS[yard.car]; }
  update(x, z) { const was = this.out; this.out = z > GATE.z + 0.5 && Math.abs(x - GATE.x) < GATE.half; return this.out && !was ? 'gate' : null; }
}

const STILL = [0, 0];
export const hof = {
  key: 'hof', home: true, name: 'Mein Hof', info: 'Zuhause', goalName: '', arrived: '', intro: 'Dein Hof. „Auf Tour“ bringt dich in den Matsch.', length: 0, hard: false, pay: PAY,
  hardHeight: groundHeight, groundHeight, pitDepth, mudDepth, get tiles() { return yard.base.place ? [] : TILES; }, tone: () => null, trailDist,
  floor: () => yard.base.place ? FLOOR.gravel : FLOOR.earth, grip: null, water: [], waterLevel: () => -Infinity, flowAt: () => STILL,
  border(x, z, out) {
    const lane = z > 14 && Math.abs(x - GATE.x) < 6;           // durchs Tor geht es noch ein Stück hinaus
    out[0] = lane && z > GATE.z ? clamp(Math.abs(x - GATE.x) - 1.6, 0, 9) * Math.sign(x - GATE.x) : x < -20 ? x + 20 : x > 20 ? x - 20 : 0; out[1] = z < -18 ? z + 18 : z > (lane ? 25 : 16) ? z - (lane ? 25 : 16) : 0;
  },
  get START() { return BAYS[yard.car]; }, CHECKPOINTS: [], GOAL: GATE, Trip, anchors: [], obstacles, roots: [], slabs: [], slabShape: () => 0, scenery, trees, scatter, zone: Infinity,
  /* Früher Abend: tiefe, warme Sonne schräg von vorn links, damit Lack und Fassaden Licht bekommen */
  biome: { horizon: 0xc4ae8b, zenith: 0x6d8494, glow: 0xf0bd78, sun: [0.62, 0.46, -0.56], fog: [0.0125, 0.0135, 0.0155], far: 96, dome: 86, env: 0.5,
    light: { sky: 0xaabdcf, ground: 0x7c6242, power: 1.2, sun: 0xffd09a, sunPower: 3.7 }, bake: { floor: [0.09, 0.07, 0.048], trees: [0.03, 0.034, 0.02], count: 90 }, leaf: [1.02, 1, 0.94] }
};
