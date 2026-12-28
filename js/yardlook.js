/* =====================================================================
   Aussehen des eigenen Hofs: Bodenfarbe, Gelände, Haus, Tor, Zaun und die Bauten je Ausbaustufe.
   Lage und Hindernisse stehen in yard.js, die Stufen in yard.base. structures() baut eine Baugruppe neu,
   ohne dass der Rest der Welt neu entsteht. Licht in Fenstern, Halle und Lampen sind leuchtende Flächen, keine Lichtquellen.
   ===================================================================== */
import { lerp, smooth, clamp, rgb } from './config.js';
import { Build } from './geo.js';
import { cutFace, SCALE } from './forest.js';
import { cabin } from './forst.js';
import { labels, post, board, WOOD, DARK, OLD, AMBER, WHITE } from './props.js';
import { yard, trailDist, gravelEdge, beyond, groundHeight, spot, PAVED, HUT, SHOP, SAW, LOGS, WASH, GATE, SIGN, BOARD, LAMPS, BAYS, TRAILER_BAY } from './yard.js';
import { CELL, EDGE, MUD_X0, MUD_Z0 } from './mudpatch.js';

/* ---------- Bodenfarbe ---------- */
const GRASS = rgb(0x55583a), GRASS2 = rgb(0x6a6644), EARTH = rgb(0x6d5b46), EARTH2 = rgb(0x4f4131), LEAVES = rgb(0x433b2c), GRAVEL = rgb(0x7d7566), GRAVEL2 = rgb(0x656052), CHIPS = rgb(0xa58a5f);
const mix = (out, c, t, k = 1) => { for (let n = 0; n < 3; n++) out[n] += (c[n] * k - out[n]) * t; };
export function groundColor(x, z, out) {
  const n = clamp(0.5 + 0.28 * Math.sin(x * 0.55 + 1.7 * Math.sin(z * 0.43)) + 0.22 * Math.sin(z * 0.9 + x * 1.7), 0, 1), b = beyond(x, z), d = trailDist(x, z) + 0.35 * Math.sin(x * 0.9 + z * 1.1);
  for (let k = 0; k < 3; k++) out[k] = lerp(GRASS[k], GRASS2[k], n) * (0.88 + 0.24 * n);
  const f = smooth(-2, 3, b), t = 1 - smooth(1.3, 2.9, d); mix(out, LEAVES, f * 0.85, 0.85 + 0.3 * n); mix(out, EARTH, t, 0.85 + 0.3 * n); mix(out, EARTH2, t * n * 0.6); out[3] = Math.max(1 - t, f * 0.8);
  // Vor Werkstatt und Lager ist der Boden immer festgetreten, am Sägeplatz liegen Späne
  for (const [o, r] of [[SHOP, 5.6], [SAW, 5.2]]) { const e = 1 - smooth(r * 0.6, r + 0.8, Math.hypot(x - o.x, z - o.z + 1) + 0.5 * Math.sin(x * 1.1 - z)); mix(out, o === SAW ? CHIPS : EARTH, e * (o === SAW ? 0.35 + 0.3 * n : 0.8), 0.8 + 0.3 * n); out[3] *= 1 - 0.8 * e; }
  if (yard.base.place) {
    const e = 1 - gravelEdge(x, z), way = (1 - smooth(1.5, 2.6, Math.abs(x - GATE.x) + 0.3 * Math.sin(z * 1.1))) * smooth(9, 11, z) * (1 - smooth(20, 32, z)), g = Math.max(e, way), lane = 0.12 * (1 - smooth(0.3, 0.9, Math.abs(Math.min(d, 3) - 0.8)));
    mix(out, GRAVEL, g, 0.84 + 0.26 * n); mix(out, GRAVEL2, g * n * 0.4); for (let k = 0; k < 3; k++) out[k] *= 1 - lane * g; out[3] *= 1 - g;
  }
  return out;
}

/* ---------- Gelände: innen 0,64 m, draußen im Wald 2,56 m ---------- */
const S = CELL * EDGE, C = S * 4, IX = [-8, 12], IZ = [-12, 8], OX = [-24, 28], OZ = [-28, 24];   // Grenzen in groben Feldern ab dem Schlammraster
export function chunks() {
  const out = [], at = (i, j) => ({ x: MUD_X0 + i * C, z: MUD_Z0 + j * C });
  for (let j = IZ[0]; j < IZ[1]; j += 10) for (let i = IX[0]; i < IX[1]; i += 10) out.push({ ...at(i, j), nx: 40, nz: 40, step: S });
  for (const [i0, i1, j0, j1] of [[OX[0], OX[1], OZ[0], IZ[0]], [OX[0], OX[1], IZ[1], OZ[1]], [OX[0], IX[0], IZ[0], IZ[1]], [IX[1], OX[1], IZ[0], IZ[1]]]) out.push({ ...at(i0, j0), nx: i1 - i0, nz: j1 - j0, step: C });
  return out;
}
/* Randpunkte der feinen Stücke liegen auf der Geraden des groben Nachbarn, sonst klafft ein Spalt (siehe taigalook.js) */
export function seam(x, z, step) {
  if (step > 1) return null; const u = (x - MUD_X0) / C, v = (z - MUD_Z0) / C, ex = Math.abs(u - IX[0]) < 1e-4 || Math.abs(u - IX[1]) < 1e-4, ez = Math.abs(v - IZ[0]) < 1e-4 || Math.abs(v - IZ[1]) < 1e-4; if (ex === ez) return null;
  const t = ex ? v : u, a = Math.floor(t + 1e-4), q = t - a; if (q < 1e-3) return null;
  return ex ? [x, MUD_Z0 + a * C, x, MUD_Z0 + (a + 1) * C, q] : [MUD_X0 + a * C, z, MUD_X0 + (a + 1) * C, z, q];
}

/* ---------- Werkzeug für Baugruppen ---------- */
const list = (n, f) => Array.from({ length: n }, (_, i) => f(i)), ENDS = [1, -1];
const CREASE = { bark: 0.5, wood: 0.6, plank: 0.6, rock: 0.6, pave: 1, metal: 0.7, matte: 0.6, warm: 0.6, cut: 1, glow: 1 };
/* Ein Baukasten je Material. Leere fallen beim Zusammenbau weg, jede Gruppe kostet dadurch höchstens so viele Zeichenaufrufe, wie sie Materialien hat */
export const kit = () => { const k = { cut: new Build(), glow: new Build(), metal: new Build(), matte: new Build() }; for (const m of ['bark', 'wood', 'plank', 'rock']) k[m] = new Build(SCALE[m]); k.warm = new Build(SCALE.plank); k.pave = new Build(0.4); return k; };
/* Platte aus vier Eckpunkten (oben) mit Dicke t nach unten: Dächer, Planen */
const slab = (b, p, t, hex, grain = 2) => b.flat(grain).loft([p.map(([x, y, z]) => [x, y - t, z]), p], hex);
/* Leuchtendes Viereck, je Ecke eine Farbe (linear, darf über 1 liegen) */
const lit = (b, p, c) => { const u = p[1].map((v, i) => v - p[0][i]), v = p[2].map((q, i) => q - p[0][i]), n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n); for (const i of [0, 1, 2, 0, 2, 3]) { b.pos.push(...p[i]); b.nor.push(...n.map(q => q / l)); b.col.push(...(c[i] || c[0])); b.uv.push(0, 0); } };
const HOT = [1.5, 0.95, 0.42], WARM = [1.05, 0.56, 0.2], DIM = [0.42, 0.19, 0.06];
const drum = (k, x, y, z, hex, r = 0.29, h = 0.88) => { k.metal.disc('y', x, y + h / 2, z, r, r, h, 16, hex); for (const q of [0.03, 0.34, 0.66, 0.97]) k.metal.disc('y', x, y + h * q, z, r + 0.012, r + 0.012, 0.03, 16, hex); k.metal.disc('y', x + 0.12, y + h + 0.015, z, 0.035, 0.035, 0.03, 8, 0x25231f); };
const tyre = (k, x, y, z, r, w, hex = 0x1b1a18) => k.matte.tube(list(16, i => { const a = i / 16 * Math.PI * 2; return [x + Math.cos(a) * r, y, z + Math.sin(a) * r]; }), w, 7, hex, true);
/* Sägebock: zwei Kreuze mit Längsholz */
const trestle = (b, x, z, w, h, hex = 0x86704f) => { for (const e of ENDS) for (const f of ENDS) b.tube([[x + e * w / 2, 0, z + f * 0.34], [x + e * w / 2, h + 0.16, z - f * 0.2]], 0.045, 6, hex); b.tube([[x - w / 2, h * 0.62, z], [x + w / 2, h * 0.62, z]], 0.04, 6, hex); };
const lamp = (k, x, y, z) => { k.metal.disc('y', x, y + 0.05, z, 0.05, 0.17, 0.1, 10, 0x2c2f2c); lit(k.glow, [[x - 0.1, y - 0.005, z - 0.1], [x + 0.1, y - 0.005, z - 0.1], [x + 0.1, y - 0.005, z + 0.1], [x - 0.1, y - 0.005, z + 0.1]], [HOT]); k.glow.disc('y', x, y - 0.07, z, 0.06, 0.1, 0.15, 8, 0xffffff); const c = k.glow.col; for (let n = c.length - 84 * 3; n < c.length; n += 3) { c[n] = 1.7; c[n + 1] = 1.15; c[n + 2] = 0.55; } };

/* ---------- Werkstatt. Vorderseite −z, Maße aus SHOP ---------- */
const shop = [
  k => {                                                     // Plane über dem Holzbock, Werkzeugkiste, Kanister
    trestle(k.wood, -1.2, -1.5, 1.7, 0.72); k.bark.disc('x', -1.2, 0.86, -1.5, 0.11, 0.1, 2.3, 10, 0x6b5644); for (const e of ENDS) cutFace(k.cut, 'x', -1.2 + e * 1.151, 0.86, -1.5, 0.105, 10, e);
    const top = list(9, i => { const t = i / 8, x = lerp(-2.9, 2.9, t); return [x, 2.18 - 0.22 * Math.sin(Math.PI * t) + 0.03 * Math.sin(i * 2.4), 0]; });   // Plane hängt durch, vier Stangen, Abspannseile
    for (const [z0, y0, z1, y1] of [[-0.9, 0, 0.6, 0.16], [0.6, 0.16, 2.1, -0.5]]) for (let i = 0; i < 8; i++) { const [a, b] = [top[i], top[i + 1]]; slab(k.matte, [[a[0], a[1] + y0, z0], [b[0], b[1] + y0, z0], [b[0], b[1] + y1, z1], [a[0], a[1] + y1, z1]], 0.012, i % 2 ? 0x4c5a3e : 0x526044, 0); }
    for (const e of ENDS) { k.wood.disc('y', e * 2.85, 1.08, -0.9, 0.05, 0.045, 2.24, 8, 0x7d664b); k.wood.disc('y', e * 2.85, 0.84, 2.1, 0.05, 0.045, 1.74, 8, 0x7d664b); k.matte.tube([[e * 2.9, 2.16, -0.92], [e * 3.7, 0, -1.9]], 0.009, 4, 0xb9ad90); k.matte.tube([[e * 2.9, 1.66, 2.1], [e * 3.7, 0, 2.9]], 0.009, 4, 0xb9ad90); }
    k.metal.box(1.2, 0.36, -1.5, 0.78, 0.32, 0.38, 0xa53a22).box(1.2, 0.56, -1.5, 0.74, 0.09, 0.34, 0x8d2f1b); k.metal.tube([[0.98, 0.6, -1.5], [1.02, 0.69, -1.5], [1.38, 0.69, -1.5], [1.42, 0.6, -1.5]], 0.014, 6, 0x35332f); k.wood.box(1.2, 0.1, -1.5, 1.1, 0.2, 0.62, 0x7a6448);
    k.metal.box(2.15, 0.24, -1.2, 0.2, 0.46, 0.34, 0x4a5b36, 0.4); k.metal.box(1.9, 0.24, -0.6, 0.2, 0.46, 0.34, 0x4a5b36, -0.3);
    for (const [x, z, r] of [[-2.2, 0.7, 0.29], [-2.1, 0.75, 0.28]]) tyre(k, x, r === 0.29 ? 0.11 : 0.31, z, r - 0.1, 0.1); k.bark.disc('y', 0.2, 0.2, 0.6, 0.24, 0.22, 0.42, 12, 0x5f4e3e); cutFace(k.cut, 'y', 0.2, 0.412, 0.6, 0.215, 12, 1);
  },
  k => {                                                     // Offener Unterstand: sechs Pfosten, Pultdach, Werkbank und Regal
    const W = SHOP.w / 2 - 0.3, D = SHOP.d / 2 - 0.4, F = 2.95, R = 2.35;
    for (const e of [-1, 0, 1]) for (const [f, h] of [[-1, F], [1, R]]) { k.wood.box(e * W, h / 2, f * D, 0.17, h, 0.17, 0x8b7050); if (f < 0) for (const s of ENDS) if (Math.abs(e * W + s) < W + 0.1) k.wood.tube([[e * W, h - 0.75, -D], [e * W + s * 0.65, h - 0.08, -D]], 0.05, 6, 0x8b7050); }
    for (const [z, h] of [[-D, F], [D, R]]) k.wood.box(0, h + 0.09, z, W * 2 + 0.8, 0.18, 0.16, 0x7d6446); const y = z => lerp(F, R, (z + D) / (2 * D)) + 0.2;
    for (let i = 0; i < 9; i++) { const x = lerp(-W - 0.3, W + 0.3, i / 8); k.wood.flat(2).loft([[-D - 0.65], [D + 0.45]].map(([z]) => [[x - 0.045, y(z), z], [x + 0.045, y(z), z], [x + 0.045, y(z) + 0.14, z], [x - 0.045, y(z) + 0.14, z]]), 0x6f5a41); }
    slab(k.plank, [[-W - 0.6, y(-D - 0.8) + 0.2, -D - 0.8], [W + 0.6, y(-D - 0.8) + 0.2, -D - 0.8], [W + 0.6, y(D + 0.6) + 0.2, D + 0.6], [-W - 0.6, y(D + 0.6) + 0.2, D + 0.6]], 0.05, 0x5f5344);
    k.plank.flat(0).box(0, 1.05, D + 0.05, W * 2 + 0.1, 2.0, 0.05, 0x8a704f); bench(k, -1.2, D - 0.35, 3.4); shelf(k, 2.3, D - 0.3, 2.0); tools(k, -1.2, 1.62, D - 0.0, 2.8);
    drum(k, -SHOP.w / 2 - 0.7, 0, -SHOP.d / 2 + 0.9, 0x38566a); for (let n = 0; n < 2; n++) tyre(k, 2.9, 0.13 + n * 0.25, -1.6, 0.26, 0.125); lamp(k, 0, F - 0.2, -D + 0.5); lit(k.glow, [[-0.3, 0.03, -1.6], [0.9, 0.03, -1.6], [0.9, 0.031, -1.59], [-0.3, 0.031, -1.59]], [[0, 0, 0]]);
  },
  (k, group, THREE) => {                                     // Halle: Satteldach mit Giebel nach vorn, Schiebetor offen, innen hell
    const W = SHOP.w / 2, D = SHOP.d / 2, H = 3.1, P = 5.0, G = 2.35, T = 2.85, O = 0x71573c, ov = 0.75;   // halbe Breite und Tiefe, Traufe, First, halbe Torbreite, Torhöhe
    k.rock.box(0, 0.0, 0, SHOP.w + 0.3, 0.12, SHOP.d + 0.3, 0x8a857a).box(0, 0.0, -D - 0.75, G * 2 + 0.5, 0.09, 1.3, 0x7f7a6f);
    const wall = (p, hex = O, g = 1) => k.plank.flat(g).loft([p, p.map(q => [q[0], q[1], q[2]])], hex);
    for (const e of ENDS) { k.plank.flat(1).loft([W - 0.05, W + 0.03].map(x => [[e * x, 0.06, -D], [e * x, H, -D], [e * x, H, D], [e * x, 0.06, D]]), O); k.plank.flat(1).loft([-D - 0.03, -D + 0.05].map(z => [[e * G, 0.06, z], [e * W, 0.06, z], [e * W, H, z], [e * G, T, z]]), O); }
    k.plank.flat(1).loft([-D - 0.03, -D + 0.05].map(z => [[-W, H, z], [-G, T, z], [G, T, z], [W, H, z], [0, P, z]]), O); k.plank.flat(1).loft([D - 0.05, D + 0.03].map(z => [[-W, 0.06, z], [W, 0.06, z], [W, H, z], [0, P, z], [-W, H, z]]), O);
    for (const x of [-W, -G, G, W]) k.wood.box(x, (Math.abs(x) > 3 ? H : T) / 2 + 0.03, -D - 0.05, 0.16, Math.abs(x) > 3 ? H : T, 0.12, 0x9a7d58); k.wood.box(0, T + 0.08, -D - 0.07, G * 2 + 0.3, 0.2, 0.14, 0x9a7d58); k.metal.box(-1.3, T + 0.24, -D - 0.15, G * 2 + 2.6, 0.07, 0.05, 0x35332f);
    k.plank.flat(1).box(-G - 1.22, 1.5, -D - 0.19, 2.36, 2.7, 0.07, 0x5b4630); k.wood.tube([[-G - 2.3, 0.25, -D - 0.24], [-G - 0.14, 2.75, -D - 0.24]], 0.045, 4, 0x8b7050); for (const y of [0.22, 2.78]) k.wood.box(-G - 1.22, y, -D - 0.24, 2.36, 0.13, 0.04, 0x8b7050);   // offener Torflügel
    for (const e of ENDS) {                                  // Dach mit Überstand, Sparrenköpfe, Ortgang
      const q = (x, z) => [e * x, P + 0.12 - (P - H) / W * x, z]; slab(k.plank, [q(0, -D - ov), q(W + 0.65, -D - ov), q(W + 0.65, D + 0.5), q(0, D + 0.5)], 0.07, 0x4c4339, 2);
      for (let i = 0; i < 6; i++) { const z = lerp(-D - ov + 0.12, D + 0.3, i / 5); k.wood.flat(0).loft([z - 0.05, z + 0.05].map(c => [q(0, c), q(W + 0.55, c), q(W + 0.55, c), q(0, c)].map((p, n) => [p[0], p[1] - (n < 2 ? 0.07 : 0.2), c])), 0x6f5a41); }
      k.wood.flat(0).loft([-D - ov - 0.05, -D - ov].map(c => [q(0, c), q(W + 0.65, c), q(W + 0.65, c), q(0, c)].map((p, n) => [p[0], p[1] + (n < 2 ? 0.04 : -0.2), c])), 0x8b7050);
    }
    k.metal.disc('z', 0, P + 0.13, 0, 0.09, 0.09, SHOP.d + ov + 0.5, 8, 0x35332f);
    // Innenraum im warmen Licht: Boden, Rückwand, Seiten. Davor stehen Werkbank, Regal und Werkzeugwand als dunkle Formen
    const I = 0.06; k.warm.flat(0).loft([D - 0.12, D - 0.08].map(z => [[-W + I, 0.07, z], [W - I, 0.07, z], [W - I, H, z], [0, P - 0.1, z], [-W + I, H, z]]), 0x8f6236); for (const e of ENDS) k.warm.flat(2).loft([W - 0.11, W - 0.07].map(x => [[e * x, 0.07, -D + 0.08], [e * x, H, -D + 0.08], [e * x, H, D - 0.1], [e * x, 0.07, D - 0.1]]), 0x7d5630); k.warm.flat(2).box(0, 0.075, 0, W * 2 - 0.3, 0.02, SHOP.d - 0.25, 0x574838);
    bench(k, -1.2, D - 0.55, 3.6); tools(k, -1.2, 1.72, D - 0.14, 3.1); shelf(k, 2.45, D - 0.45, 2.3); drum(k, -W - 0.7, 0, -D + 0.9, 0x9a3a20); drum(k, 3.3, 0.08, -0.9, 0x38566a);
    k.metal.box(-3.45, 0.6, 0.3, 0.62, 0.98, 0.9, 0x7c2f1f); for (const y of [0.35, 0.6, 0.85]) k.metal.box(-3.13, y, 0.3, 0.02, 0.03, 0.6, 0xb8b2a4);      // Werkzeugwagen
    for (const x of [-1.5, 1.5]) { k.metal.box(x, 3.02, 0.2, 0.16, 0.06, 2.6, 0x2c2f2c); lit(k.glow, [[x - 0.06, 2.985, -1.05], [x + 0.06, 2.985, -1.05], [x + 0.06, 2.985, 1.45], [x - 0.06, 2.985, 1.45]], [[1.9, 1.5, 0.95]]); lit(k.glow, [[x - 0.09, 2.99, -1.11], [x + 0.09, 2.99, -1.11], [x + 0.09, 3.05, -1.11], [x - 0.09, 3.05, -1.11]], [[1.9, 1.5, 0.95]]); }
    for (const e of ENDS) for (const z of [-1.3, 1.1]) {     // Seitenfenster
      const x = e * (W + 0.036); lit(k.glow, [[x, 1.35, z - 0.5], [x, 1.35, z + 0.5], [x, 2.15, z + 0.5], [x, 2.15, z - 0.5]], [DIM, WARM, WARM, DIM]); for (const [y, c, h, l] of [[1.32, z, 0.08, 1.16], [2.18, z, 0.08, 1.16], [1.75, z, 0.04, 1], [1.75, z, 0.8, 0.04], [1.75, z - 0.54, 0.94, 0.08], [1.75, z + 0.54, 0.94, 0.08]]) k.wood.box(x + e * 0.01, y, c, 0.05, h, l, 0x9a7d58);
    }
    for (const [x, m] of [[W + 0.75, 4], [W + 1.4, 3]]) for (let n = 0; n < m; n++) tyre(k, x + 0.02 * Math.sin(n * 3), 0.14 + n * 0.27, -D + 0.7 + 0.03 * Math.cos(n * 5), 0.27, 0.135, n % 2 ? 0x201f1c : 0x1a1917);   // Ersatzreifen
    lamp(k, 0, T + 0.62, -D - 0.34); k.metal.tube([[0, T + 0.72, -D - 0.34], [0, T + 0.95, -D - 0.3], [0, T + 0.95, -D - 0.02]], 0.02, 6, 0x2c2f2c);
    board(k.wood, 0, T + 0.36, -D - 0.1, 2.1, 0.34, 0, WOOD); labels(THREE, group, [{ text: 'Werkstatt', x: 0, y: T + 0.36, z: -D - 0.124, w: 1.9, h: 0.28 }]);
  }
];
function bench(k, x, z, w) { k.wood.flat(0).box(x, 0.92, z, w, 0.09, 0.72, 0x9b7e58); for (const e of ENDS) for (const f of ENDS) k.wood.box(x + e * (w / 2 - 0.12), 0.46, z + f * 0.28, 0.1, 0.86, 0.1, 0x7d6446); k.wood.box(x, 0.32, z, w - 0.2, 0.04, 0.6, 0x7d6446); k.metal.box(x - w / 2 + 0.35, 1.04, z - 0.2, 0.2, 0.16, 0.28, 0x3f5560).box(x - w / 2 + 0.35, 1.08, z - 0.4, 0.16, 0.12, 0.05, 0x56666c); k.metal.box(x + 0.4, 1.06, z - 0.05, 0.5, 0.2, 0.26, 0xa53a22); k.metal.disc('y', x + 1.0, 1.05, z, 0.07, 0.06, 0.18, 10, 0xb0a070); k.metal.box(x - 0.4, 0.48, z, 0.6, 0.28, 0.4, 0x46525a); }
function shelf(k, x, z, h) { for (const e of ENDS) for (const f of ENDS) k.metal.box(x + e * 0.7, h / 2, z + f * 0.2, 0.05, h, 0.05, 0x4a4c49); for (const y of [0.3, 0.95, 1.6]) if (y < h) { k.wood.flat(0).box(x, y, z, 1.45, 0.04, 0.46, 0x8b7050); for (let i = 0; i < 4; i++) { const w = 0.2 + 0.08 * Math.sin(i * 3 + y * 7), q = 0.2 + 0.1 * Math.cos(i * 5 + y * 3); (i + y * 10 | 0) % 3 ? k.matte.box(x - 0.52 + i * 0.35, y + 0.02 + q / 2, z, w, q, 0.3, [0x7b6142, 0x55614a, 0x8c4b2a, 0x50606a][(i * 3 + y * 10 | 0) % 4]) : k.metal.disc('y', x - 0.52 + i * 0.35, y + 0.14, z, 0.09, 0.09, 0.24, 10, [0xb5452a, 0xb8a24a, 0x3f5560][i % 3]); } } }
/* Werkzeugwand: Lochbrett mit Schlüsseln, Hämmern, Säge */
function tools(k, x, y, z, w) {
  k.plank.flat(0).box(x, y, z - 0.03, w, 0.95, 0.04, 0xa98d63); const m = 0x3a3d3e, h = 0x8a5a34;
  for (let i = 0; i < 6; i++) { const a = x - w / 2 + 0.25 + i * 0.16, l = 0.26 + i * 0.045; k.metal.box(a, y + 0.32 - l / 2, z - 0.065, 0.035, l, 0.015, 0x8f9293).disc('z', a, y + 0.32, z - 0.065, 0.034, 0.034, 0.016, 8, 0x8f9293); }
  for (const [a, l] of [[0.2, 0.42], [0.45, 0.5]]) { k.wood.box(x + a, y - 0.05, z - 0.07, 0.035, l, 0.03, h); k.metal.box(x + a, y - 0.05 + l / 2, z - 0.07, 0.2, 0.08, 0.07, m); }
  k.metal.flat(0).loft([z - 0.07, z - 0.06].map(c => [[x + 0.7, y + 0.28, c], [x + w / 2 - 0.12, y + 0.2, c], [x + w / 2 - 0.12, y + 0.12, c], [x + 0.7, y + 0.02, c]]), 0xa9aba8); k.wood.box(x + 0.64, y + 0.15, z - 0.07, 0.12, 0.28, 0.03, h);
  k.matte.tube(list(14, i => { const a = i / 14 * Math.PI * 2; return [x + w / 2 - 0.4 + Math.cos(a) * 0.14, y - 0.2 + Math.sin(a) * 0.14, z - 0.08]; }), 0.025, 6, 0xc0631a, true);
}

/* ---------- Sägewerk und Holzlager ---------- */
/* Stapel aus Rundholz quer zu u: Mitte (u, v), Reihen übereinander. Die Stämme zeichnet logs() als InstancedMesh */
const heap = (o, u, v, rows, len, r = 0.17) => rows.flatMap((n, j) => list(n, i => { const q = r * (0.86 + 0.2 * Math.abs(Math.sin(i * 5 + j * 3 + u))), p = spot(o, u + 0.05 * Math.sin(i * 7 + j * 4), v + (i - (n - 1) / 2) * r * 2.05); return { x: p.x, y: groundHeight(o.x, o.z) + r + j * r * 1.74, z: p.z, yaw: o.yaw, len, r: q, roll: i * 1.3 + j, tint: 0.85 + 0.3 * Math.abs(Math.sin(i * 3.1 + j * 1.7)) }; }));
/* Bretterstapel mit Zwischenleisten */
const planks = (o, u, v, rows, len, wide = 5) => list(rows, j => list(wide, i => { const p = spot(o, u, v + (i - (wide - 1) / 2) * 0.235); return { x: p.x, y: groundHeight(o.x, o.z) + 0.2 + j * 0.075, z: p.z, yaw: o.yaw, len, tint: 0.86 + 0.28 * Math.abs(Math.sin(i * 4.1 + j * 2.3 + u)) }; })).flat();
const roof = (k, w, d, hex) => {
  for (const e of [-1, 0, 1]) for (const [f, h] of [[-1, 3.0], [1, 2.4]]) { k.wood.disc('y', e * w, h / 2 - 0.05, f * d, 0.12, 0.1, h + 0.1, 9, 0x846a4c); for (const s of ENDS) if (f < 0 && Math.abs(e * w + s) < w + 0.1) k.wood.tube([[e * w, h - 0.7, f * d], [e * w + s * 0.6, h - 0.04, f * d]], 0.045, 6, 0x846a4c); }
  for (const [z, h] of [[-d, 3.0], [d, 2.4]]) k.wood.disc('x', 0, h + 0.06, z, 0.1, 0.1, w * 2 + 0.9, 8, 0x7d6446); const y = z => lerp(3.0, 2.4, (z + d) / (2 * d)) + 0.15;
  for (let i = 0; i < 8; i++) { const x = lerp(-w - 0.2, w + 0.2, i / 7); k.wood.tube([[x, y(-d - 0.6) + 0.05, -d - 0.6], [x, y(d + 0.5) + 0.05, d + 0.5]], 0.05, 6, 0x6f5a41); }
  slab(k.plank, [[-w - 0.6, y(-d - 0.8) + 0.16, -d - 0.8], [w + 0.6, y(-d - 0.8) + 0.16, -d - 0.8], [w + 0.6, y(d + 0.7) + 0.16, d + 0.7], [-w - 0.6, y(d + 0.7) + 0.16, d + 0.7]], 0.05, hex);
};
const saw = [
  (k, add) => {                                              // Polterplatz: ein paar Stämme, Sägebock, Hackklotz
    trestle(k.wood, 0.9, -0.4, 1.3, 0.7); add.logs(heap(SAW, -1.6, 0.5, [4, 2], 2.6)); k.bark.disc('x', 0.9, 0.86, -0.4, 0.13, 0.12, 2.1, 10, 0x75604c); for (const e of ENDS) cutFace(k.cut, 'x', 0.9 + e * 1.051, 0.86, -0.4, 0.12, 10, e);
    k.bark.disc('y', 2.4, 0.24, 0.6, 0.28, 0.25, 0.5, 12, 0x5f4e3e); cutFace(k.cut, 'y', 2.4, 0.492, 0.6, 0.245, 12, 1); k.wood.tube([[2.45, 0.5, 0.6], [2.72, 1.02, 0.42]], 0.018, 5, 0x9a7a4a); k.metal.box(2.44, 0.55, 0.61, 0.05, 0.16, 0.2, 0x7b7d7c, 0.6);
    for (let i = 0; i < 7; i++) k.bark.disc('x', 2.9 + 0.2 * Math.sin(i * 3), 0.08 + (i > 4 ? 0.13 : 0), 1.3 + (i % 5) * 0.17, 0.075, 0.075, 0.4, 7, 0x6a5846);
    add.logs(heap(LOGS, 0, 0, [4, 3], 3.4, 0.19)); stakes(k, add, 0.95);
  },
  (k, add) => {                                              // Überdachtes Lager mit Sägegestell
    roof(k, 4, 1.9, 0x5a5146); add.logs(heap(SAW, -2.5, 0.35, [7, 6, 5, 4, 3], 2.7)); for (const e of ENDS) for (const f of ENDS) k.wood.disc('y', -2.5 + e * 1.0, 0.75, 0.35 + f * 1.36, 0.05, 0.045, 1.6, 7, 0x846a4c);
    trestle(k.wood, 1.7, -0.3, 1.5, 0.72); trestle(k.wood, 3.1, -0.3, 0.6, 0.72); k.bark.disc('x', 2.1, 0.9, -0.3, 0.16, 0.15, 3.0, 12, 0x75604c); for (const e of ENDS) cutFace(k.cut, 'x', 2.1 + e * 1.501, 0.9, -0.3, 0.15, 12, e);
    // Gattersäge: Holzrahmen mit gespanntem Blatt
    for (const e of ENDS) k.wood.box(1.55, 1.25, -0.3 + e * 0.55, 0.07, 1.15, 0.06, 0x9a7a4a); for (const y of [0.72, 1.78]) k.wood.box(1.55, y, -0.3, 0.06, 0.07, 1.16, 0x9a7a4a); k.metal.box(1.55, 1.09, -0.3, 0.012, 0.09, 1.04, 0xc2c4c2);
    chips(k, 1.7, -0.9, 0.8, 0.16); lamp(k, 1.6, 2.55, -1.3); k.metal.tube([[1.6, 2.65, -1.3], [1.6, 3.0, -1.3]], 0.012, 5, 0x2c2f2c); add.boards(planks(SAW, 2.5, 1.2, 4, 2.4)); bearers(k, 2.5, 1.2);
    add.logs(heap(LOGS, 0, 0, [5, 4, 3, 2], 3.4, 0.19)); stakes(k, add, 1.12);
  },
  (k, add) => {                                              // Blockbandsäge unter Dach, Förderbock und Bretterstapel davor
    roof(k, 4, 1.9, 0x4c4339); const Y = 0.62;
    for (const e of ENDS) { k.metal.box(0.9, Y, 0.1 + e * 0.42, 5.8, 0.1, 0.08, 0x2f4a3a); for (let i = 0; i < 5; i++) k.metal.box(-1.7 + i * 1.3, Y / 2, 0.1 + e * 0.42, 0.08, Y, 0.08, 0x2f4a3a); } for (let i = 0; i < 9; i++) k.metal.box(-1.7 + i * 0.65, Y + 0.05, 0.1, 0.06, 0.05, 0.86, 0x3a3d3c);
    const X = 0.9, hood = 0xc26a1c;                          // Sägekopf: zwei Bandräder in der Haube, Motor, Führung auf Schienen
    for (const e of ENDS) { k.metal.box(X, 1.2, 0.1 + e * 0.78, 0.16, 1.5, 0.12, 0x35403a); k.metal.disc('x', X, 1.42, 0.1 + e * 0.62, 0.36, 0.36, 0.17, 20, hood); k.metal.disc('x', X - 0.095, 1.42, 0.1 + e * 0.62, 0.09, 0.09, 0.03, 10, 0x2c2f2c); } k.metal.box(X, 1.6, 0.1, 0.17, 0.36, 1.24, hood).box(X, 1.12, 0.1, 0.03, 0.035, 1.24, 0xd3d5d2).box(X + 0.27, 1.75, 0.35, 0.36, 0.32, 0.42, 0x35403a).box(X + 0.27, 1.95, 0.35, 0.3, 0.06, 0.36, 0x1f211f);
    k.bark.disc('x', 0.4, Y + 0.32, 0.1, 0.25, 0.23, 3.6, 14, 0x75604c); for (const e of ENDS) cutFace(k.cut, 'x', 0.4 + e * 1.801, Y + 0.32, 0.1, 0.235, 14, e);
    // Förderbock: Rollenbahn schräg aus dem Lager heraus
    for (const e of ENDS) { k.metal.box(-3.0, 0.72, -1.1 + e * 0.32, 2.6, 0.09, 0.05, 0x35403a); for (const u of [-4.1, -1.9]) k.metal.box(u, 0.36, -1.1 + e * 0.32, 0.06, 0.72, 0.06, 0x35403a); } for (let i = 0; i < 10; i++) k.metal.disc('z', -4.1 + i * 0.245, 0.76, -1.1, 0.045, 0.045, 0.6, 8, 0xa4a6a2);
    add.logs(heap(SAW, -2.7, 0.75, [5, 4, 3], 2.5)); add.boards([...planks(SAW, -3.3, -3.7, 9, 3), ...planks(SAW, -0.5, -3.8, 6, 3), ...planks(SAW, 3.1, 1.1, 7, 2.4, 4)]); bearers(k, -3.3, -3.7); bearers(k, -0.5, -3.8); bearers(k, 3.1, 1.1);
    chips(k, 1.5, -1.0, 1.1, 0.42); chips(k, 2.4, -0.7, 0.7, 0.24); lamp(k, 0.2, 2.6, -1.2); lamp(k, -2.6, 2.6, -1.2); for (const x of [0.2, -2.6]) k.metal.tube([[x, 2.7, -1.2], [x, 3.0, -1.2]], 0.012, 5, 0x2c2f2c);
    add.logs(heap(LOGS, 0, 0, [6, 5, 4, 3], 3.6, 0.2)); stakes(k, add, 1.36);
  }
];
/* Späne: flacher heller Kegel */
function chips(k, x, z, r, h) { k.matte.round('y', x, z, 2).loft([[1, 0], [0.72, 0.42], [0.36, 0.8], [0.08, 1]].map(([a, b]) => list(12, i => { const t = i / 12 * Math.PI * 2, q = r * a * (1 + 0.12 * Math.sin(i * 2.7)); return [x + Math.cos(t) * q, 0.005 + h * b, z + Math.sin(t) * q * 0.8]; })), 0xc3a06a); }
const bearers = (k, u, v) => { for (const e of ENDS) k.wood.box(u + e * 0.8, 0.09, v, 0.12, 0.16, 1.2, 0x7d6446); };
/* Pflöcke halten den Polter, sie stehen im eigenen Winkel des Stapels */
function stakes(k, add, h) { const w = h * 0.62 + 0.28; for (const e of ENDS) for (const f of ENDS) { const a = spot(LOGS, e * 1.1, f * w), dx = a.x - SAW.x, dz = a.z - SAW.z, c = Math.cos(SAW.yaw), s = Math.sin(SAW.yaw); k.wood.disc('y', dx * c - dz * s, h / 2 - 0.1, dx * s + dz * c, 0.055, 0.045, h + 0.3, 7, 0x846a4c); } }

/* ---------- Waschplatz ---------- */
const bucket = (k, x, z) => { k.metal.disc('y', x, 0.16, z, 0.12, 0.16, 0.3, 12, 0x8d9296); k.metal.tube(list(7, i => { const a = i / 6 * Math.PI; return [x + Math.cos(a) * 0.16, 0.3 + Math.sin(a) * 0.12, z]; }), 0.008, 4, 0x55585a); };
const wash = [
  k => { bucket(k, 0.4, 0); k.wood.tube([[0.62, 0, 0.1], [0.42, 1.25, 0.32]], 0.018, 6, 0x9a7a4a); k.matte.box(0.63, 0.05, 0.1, 0.34, 0.1, 0.09, 0x9b8254); },
  k => {
    const W = WASH.w / 2, L = WASH.l / 2; for (const e of ENDS) { k.rock.box(e * (W - 0.12), 0.03, 0, 0.26, 0.13, WASH.l, 0x8d887c); k.rock.box(0, 0.03, e * (L - 0.12), WASH.w, 0.13, 0.26, 0x8d887c); }
    k.rock.box(0, -0.02, 0, WASH.w - 0.4, 0.08, WASH.l - 0.4, 0x5d584e); k.matte.box(0, 0.024, 0, 1.0, 0.01, WASH.l - 0.6, 0x14130f);                     // nasser Beton, Grube unter dem Rost
    for (let i = 0; i < 40; i++) k.metal.box(0, 0.05, lerp(-L + 0.36, L - 0.36, i / 39), 1.06, 0.035, 0.035, 0x6d706e); for (const e of ENDS) k.metal.box(e * 0.55, 0.05, 0, 0.05, 0.045, WASH.l - 0.55, 0x565957);
    const x = W + 0.55; for (const [z, c] of [[-1.6, 0x38566a], [-0.9, 0x476a52]]) { drum(k, x, 0.12, z, c); } k.wood.flat(2).box(x, 0.06, -1.25, 0.7, 0.12, 1.5, 0x7d6446);
    k.wood.box(x, 0.95, 0.3, 0.13, 1.9, 0.13, 0x8b7050); k.metal.disc('x', x - 0.13, 1.35, 0.3, 0.1, 0.1, 0.16, 12, 0x2c2f2c); for (let n = 0; n < 3; n++) k.matte.tube(list(18, i => { const a = i / 18 * Math.PI * 2; return [x - 0.1 - n * 0.045, 1.32 + Math.cos(a) * (0.23 + 0.015 * n), 0.3 + Math.sin(a) * (0.23 + 0.015 * n)]; }), 0.021, 6, 0x2f6a4a, true);   // Schlauch auf der Trommel
    k.matte.tube([[x - 0.14, 1.08, 0.36], [x - 0.3, 0.4, 0.5], [x - 0.42, 0.1, 0.9], [x - 0.75, 0.09, 1.5], [x - 0.5, 0.09, 2.0], [x - 0.95, 0.1, 2.3]], 0.021, 6, 0x2f6a4a); k.metal.tube([[x - 0.95, 0.1, 2.3], [x - 1.45, 0.12, 2.42]], 0.018, 6, 0x9b9d9a); bucket(k, x - 0.05, 0.85); k.matte.box(x + 0.02, 0.2, 1.2, 0.3, 0.09, 0.12, 0x9b8254);
  }
];

/* ---------- Hofplatz ---------- */
const place = [
  k => {                                                     // Bretter über dem schlimmsten Matsch, ein paar Pfähle
    for (const [x, z, a] of [[5.6, -1.2, 0.2], [5.9, 0.9, -0.12]]) for (const e of [-1, 0, 1]) { const q = groundHeight(x, z); k.plank.flat(0).box(x + e * 0.27 * Math.sin(a + 1.57), q + 0.04, z + e * 0.27, 2.4, 0.05, 0.23, [0x7a6248, 0x6b5640, 0x83694c][e + 1], a); }
  },
  (k, add) => { stops(k); add.stones(true); },
  (k, add) => {
    stops(k); const { x0, x1, z0, z1, drain } = PAVED, G = 1.2;
    for (let j = 0, z = z0; z < z1 - 0.1; j++) {             // Betonplatten im Verband, an der Rinne unterbrochen
      const cut = z < drain && z + G > drain ? drain - 0.17 - z : G, zz = Math.min(z1 - z, cut);
      for (let x = x0 - (j % 2 ? G / 2 : 0); x < x1 - 0.05; x += G) { const a = Math.max(x, x0), b = Math.min(x + G, x1), n = Math.abs(Math.sin(x * 12.9 + j * 78.2) * 43.7) % 1; if (b - a > 0.1 && zz > 0.1) k.pave.box((a + b) / 2, -0.03, z + zz / 2, b - a - 0.04, 0.08, zz - 0.04, [0x857f72, 0x7a7468, 0x8c8678, 0x726c61][n * 4 | 0]); }
      z += cut < G ? cut + 0.34 : G;
    }
    k.matte.box((x0 + x1) / 2, -0.02, drain, x1 - x0, 0.03, 0.3, 0x14130f); for (const e of ENDS) k.metal.box((x0 + x1) / 2, 0.0, drain + e * 0.155, x1 - x0, 0.03, 0.03, 0x4a4d4b); for (let x = x0 + 0.1; x < x1; x += 0.2) k.metal.box(x, 0.0, drain, 0.07, 0.024, 0.3, 0x5d605e);
    const curb = []; for (let x = x0 + 0.5; x < x1; x += 1) curb.push([x, z0 - 0.1, 0]); for (let z = z0 + 0.5; z < z1; z += 1) curb.push([x0 - 0.1, z, 1], [x1 + 0.1, z, 1]); add.curbs(curb);
    for (const [x, z] of LAMPS) { const y = groundHeight(x, z), e = x < 0 ? 1 : -1; k.wood.disc('y', x, y + 1.6, z, 0.085, 0.07, 3.4, 9, OLD); k.wood.tube([[x, y + 3.05, z], [x + e * 0.62, y + 3.22, z]], 0.04, 6, OLD); k.wood.tube([[x, y + 2.6, z], [x + e * 0.4, y + 3.14, z]], 0.028, 5, OLD); k.rock.box(x, y + 0.03, z, 0.4, 0.2, 0.4, 0x79746a); lamp(k, x + e * 0.6, y + 2.98, z); add.pool(x + e * 0.6, z, 2.7); }
    add.pool(SHOP.x, SHOP.z - SHOP.d / 2 - 1.6, 3.4);
  }
];
/* Radstopper hinter jedem Stellplatz: halbe Stämme, mit Pflöcken gesichert */
function stops(k) { for (const [b, w, d] of [[BAYS.starter, 2, 2.35], [BAYS.fourby, 2.1, 2.45], [BAYS.ural, 2.5, 3.3], [TRAILER_BAY, 1.9, 1.75]]) { k.bark.disc('x', b.x, 0.07, b.z + d, 0.11, 0.1, w, 9, 0x6b5644); for (const e of ENDS) { cutFace(k.cut, 'x', b.x + e * (w / 2 + 0.001), 0.07, b.z + d, 0.1, 9, e); k.wood.disc('y', b.x + e * (w / 2 - 0.2), 0.12, b.z + d + 0.12, 0.03, 0.03, 0.3, 6, 0x846a4c); } } }

/* Ein Bauplan je Stufe aus BASE */
export const STAGES = { shop, saw, wash, place };

/* ---------- Zusammenbau: jede Baugruppe ist eine eigene Gruppe, die sich allein austauschen lässt ---------- */
export function structures(THREE, scene, mats, cast) {
  const std = o => new THREE.MeshStandardMaterial({ vertexColors: true, ...o }), own = { metal: std({ roughness: 0.42, metalness: 0.65 }), matte: std({ roughness: 0.92 }), glow: new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }),
    pool: new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }) };
  own.warm = mats.plank.clone(); own.warm.emissive = new THREE.Color(1, 0.62, 0.27); own.warm.emissiveMap = mats.plank.map; own.warm.emissiveIntensity = 0.5;   // Innenwände leuchten selbst, das ersetzt die Lampe
  own.pave = mats.rock.clone(); own.pave.map = null; own.pave.color.setScalar(1); own.pave.bumpScale = 0.025;   // Beton: nur Relief, der Ton kommt je Platte
  const all = { ...mats, ...own }, m = new THREE.Matrix4(), P = new THREE.Vector3(), Q = new THREE.Quaternion(), E = new THREE.Euler(0, 0, 0, 'YXZ'), Z = new THREE.Vector3(), col = new THREE.Color();
  /* Formen der Instanzen, einmal gebaut: Stamm und Schnittflächen (Länge 1, Radius 1), Brett, Randstein, Schotterstein */
  const lb = new Build(1).round('x', 0, 0, 2), cb = new Build(), ring = x => list(9, i => { const a = i / 9 * Math.PI * 2, q = 1 - 0.05 * x; return [x, Math.cos(a) * q, Math.sin(a) * q]; }); lb.loft([ring(-0.5), ring(0.5)], 0xffffff, false); for (const e of ENDS) cutFace(cb, 'x', e * 0.5, 0, 0, 0.98 - 0.05 * e * 0.5, 9, e, 0xffffff);
  for (let n = 1; n < lb.uv.length; n += 2) lb.uv[n] *= 2.2;
  const shapes = { log: lb.geo(0.5), cut: cb.geo(), board: new Build(SCALE.plank).box(0, 0, 0, 1, 0.055, 0.22, 0xffffff).geo(), curb: new Build(SCALE.rock).box(0, 0.02, 0, 0.97, 0.2, 0.16, 0xffffff).geo(), stone: new Build(2).loft([list(5, i => { const a = i / 5 * 6.283; return [Math.cos(a), 0, Math.sin(a)]; }), list(5, i => { const a = i / 5 * 6.283 + 0.4; return [Math.cos(a) * 0.55, 0.7, Math.sin(a) * 0.55]; })], 0xffffff).geo() };
  const TINT = { bark: rgb(0x6f5a47), cut: rgb(0xb8996c), board: rgb(0xa9824e), curb: rgb(0xa29c8f), stone: rgb(0x9a9384) }, groups = {};
  const inst = (group, geo, mat, items, place, tint, casts) => { const im = new THREE.InstancedMesh(geo, mat, items.length); items.forEach((o, i) => { place(o); im.setMatrixAt(i, m.compose(P, Q, Z)); const t = o.tint || 1; im.setColorAt(i, col.setRGB(tint[0] * t, tint[1] * t, tint[2] * t)); }); im.receiveShadow = true; im.computeBoundingSphere(); im.userData.casts = casts; group.add(im); };
  const turn = (yaw, roll = 0) => Q.setFromEuler(E.set(roll, yaw, 0));

  /* Baut die Gruppe key in der Stufe aus yard.base neu auf. on = werfen Bauten in dieser Qualitätsstufe Schatten */
  function build(key, on) {
    const old = groups[key]; if (old) { old.traverse(o => { const n = cast.indexOf(o); if (n >= 0) cast.splice(n, 1); if (o.isInstancedMesh) o.dispose(); else if (o.geometry) o.geometry.dispose(); if (o.userData.label) { o.material.map.dispose(); o.material.dispose(); } }); scene.remove(old); }
    const at = { shop: SHOP, saw: SAW, wash: WASH }[key], world = groups[key] = new THREE.Group(), local = new THREE.Group(), k = kit(), logs = [], boards = []; world.add(local);
    if (at) { local.position.set(at.x, groundHeight(at.x, at.z), at.z); local.rotation.y = at.yaw; }
    const add = {
      logs: l => logs.push(...l), boards: l => boards.push(...l),
      curbs: l => inst(world, shapes.curb, mats.rock, l.map(([x, z, r], i) => ({ x, z, r, tint: 0.88 + 0.24 * Math.abs(Math.sin(i * 7.7)) })), o => { P.set(o.x, 0, o.z); turn(o.r ? Math.PI / 2 : 0); Z.set(1, 1, 1); }, TINT.curb, false),
      stones() { const l = []; for (let i = 0; l.length < 320 && i < 2400; i++) { const x = -13.5 + (i * 0.61803 % 1) * 25.6, z = -13 + (i * 0.41421 % 1) * 24.5; if (gravelEdge(x, z) < 0.55 && (trailDist(x, z) > 1.3 || i % 5 === 0)) l.push({ x, z, s: 0.03 + 0.05 * (i * 0.7549 % 1), yaw: i, tint: 0.7 + 0.6 * (i * 0.5698 % 1) }); } inst(world, shapes.stone, own.matte, l, o => { P.set(o.x, groundHeight(o.x, o.z) - 0.004, o.z); turn(o.yaw); Z.set(o.s, o.s * 0.8, o.s * 0.75); }, TINT.stone, false); },
      /* Warmer Lichtfleck unter einer Lampe: weich auslaufende Scheibe, die nur aufhellt */
      pool(x, z, r) { const b = k.pool ||= new Build(), n = 20, c = [0.075, 0.037, 0.011]; for (let i = 0; i < n; i++) for (const [q0, f0, q1, f1] of [[0, 1, 0.45, 0.5], [0.45, 0.5, 1, 0]]) { const a = i / n * 6.2832, d = (i + 1) / n * 6.2832, V = (g, q) => [x + Math.cos(g) * r * q, 0.022, z + Math.sin(g) * r * q]; for (const [p, f] of [[V(a, q0), f0], [V(d, q1), f1], [V(a, q1), f1], [V(a, q0), f0], [V(d, q0), f0], [V(d, q1), f1]]) { b.pos.push(...p); b.nor.push(0, 1, 0); b.col.push(...c.map(v => v * f)); b.uv.push(0, 0); } } }
    };
    const make = STAGES[key][yard.base[key]]; if (key === 'shop') make(k, local, THREE); else make(k, add);
    for (const name in k) if (k[name].pos.length) { const o = new THREE.Mesh(k[name].geo(CREASE[name] ?? 1), all[name]), light = name === 'glow' || name === 'pool'; o.receiveShadow = !light; o.userData.casts = !light && name !== 'cut' && !(key === 'place' && name !== 'wood') && name !== 'pave'; if (name === 'pool') o.renderOrder = 1; local.add(o); }
    if (logs.length) { const put = o => { P.set(o.x, o.y, o.z); turn(o.yaw, o.roll); Z.set(o.len, o.r, o.r); }; inst(world, shapes.log, mats.bark, logs, put, TINT.bark, true); inst(world, shapes.cut, mats.cut, logs, put, TINT.cut, false); }
    if (boards.length) inst(world, shapes.board, mats.plank, boards, o => { P.set(o.x, o.y, o.z); turn(o.yaw); Z.set(o.len, 1, 1); }, TINT.board, true);
    world.traverse(o => { if (!o.isMesh) return; if (o.material.map && !Object.values(all).includes(o.material)) o.userData.label = true; if (o.userData.casts) { o.castShadow = !!on; cast.push(o); } });
    scene.add(world); return world;
  }
  for (const key in yard.base) build(key, true);
  return { build, shapes: Object.values(shapes), materials: Object.values(own), group: key => groups[key] };
}

/* ---------- Was immer steht: Haus, Tor, Zaun, Wegweiser, Tafel ---------- */
export function landmarks(THREE, scene, mats, cast) {
  const solid = (geo, mat, casts = true) => { const o = new THREE.Mesh(geo, mat); o.receiveShadow = casts; scene.add(o); if (casts) cast.push(o); return o; }, b = new Build(SCALE.wood), p = new Build(SCALE.plank), signs = [];
  cabin(THREE, mats).forEach(([geo, mat], n, l) => { const o = solid(geo, mat, n < l.length - 1); o.position.set(HUT.x, groundHeight(HUT.x, HUT.z), HUT.z); o.rotation.y = HUT.yaw; o.scale.setScalar(HUT.s); });
  // Tor: zwei Stämme mit Querbalken, die Flügel stehen offen
  const gy = groundHeight(GATE.x, GATE.z), H = GATE.half; for (const e of ENDS) {
    b.disc('y', GATE.x + e * H, gy + 1.6, GATE.z, 0.15, 0.13, 3.6, 10, OLD); b.tube([[GATE.x + e * H, gy + 2.55, GATE.z], [GATE.x + e * (H - 0.65), gy + 3.2, GATE.z]], 0.06, 6, OLD);
    const L = 2.7, a = e * 1.25, q = (t, y) => [GATE.x + e * H - Math.cos(a) * t * e * -1 * 0.32, gy + y, GATE.z + t * 0.95]; for (const y of [0.35, 0.75, 1.15]) b.tube([q(0.1, y), q(L, y)], 0.045, 6, 0x86704f); b.tube([q(0.15, 0.35), q(L, 1.15)], 0.035, 6, 0x86704f); b.tube([q(L, 0.25), q(L, 1.28)], 0.05, 6, 0x86704f);
  }
  b.disc('x', GATE.x, gy + 3.28, GATE.z, 0.12, 0.12, H * 2 + 1, 9, OLD); board(b, GATE.x, gy + 2.88, GATE.z, 2.3, 0.42, 0, WOOD); for (const e of ENDS) b.box(GATE.x + e * 0.9, gy + 3.15, GATE.z, 0.03, 0.2, 0.03, DARK); signs.push({ text: 'Gute Fahrt', x: GATE.x, y: gy + 2.88, z: GATE.z - 0.024, w: 2.1, h: 0.34 });
  // Wegweiser: beide Strecken gehen durchs Tor (im Bild nach rechts)
  const sy = groundHeight(SIGN.x, SIGN.z); post(b, SIGN.x, sy, SIGN.z, 0.095, 2.7, OLD, AMBER); [['Forstweg', 2.18, WOOD], ['Taiga & Furt', 1.66, 0x7d6147]].forEach(([text, y, c]) => { board(b, SIGN.x - 0.25, sy + y, SIGN.z - 0.12, 1.9, 0.42, 0.26, c); signs.push({ text, x: SIGN.x - 0.25, y: sy + y, z: SIGN.z - 0.145, w: 1.8, h: 0.34 }); });
  // Tafel mit kleinem Dach, hier hängen später die Aufträge
  const by = groundHeight(BOARD.x, BOARD.z); for (const e of ENDS) b.box(BOARD.x + e * 0.75, by + 1.05, BOARD.z, 0.11, 2.2, 0.11, OLD); p.flat(0).box(BOARD.x, by + 1.42, BOARD.z, 1.42, 0.95, 0.05, 0x9b7e58); for (const y of [0.92, 1.92]) b.box(BOARD.x, by + y, BOARD.z - 0.02, 1.5, 0.07, 0.09, DARK);
  for (const e of ENDS) slab(p, [[BOARD.x - 0.98, by + 2.38, BOARD.z], [BOARD.x + 0.98, by + 2.38, BOARD.z], [BOARD.x + 0.98, by + 2.12, BOARD.z + e * 0.42], [BOARD.x - 0.98, by + 2.12, BOARD.z + e * 0.42]], 0.035, 0x54483c, 0);
  solid(b.geo(0.6), mats.wood); solid(p.geo(0.6), mats.plank); labels(THREE, scene, signs);
  // Zaun: Pfosten und je zwei Latten als Instanzen, am Tor offen
  const posts = [], rails = [], line = (x0, z0, x1, z1) => { const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / 2.1)); for (let i = 0; i <= n; i++) { const x = lerp(x0, x1, i / n), z = lerp(z0, z1, i / n); posts.push([x, z]); if (i < n) rails.push([x, z, lerp(x0, x1, (i + 1) / n), lerp(z0, z1, (i + 1) / n)]); } };
  line(GATE.x + H + 0.35, GATE.z, 20.4, GATE.z); line(20.4, GATE.z - 2.1, 20.4, -18.8); line(18.3, -18.8, -20.4, -18.8); line(-20.4, -16.7, -20.4, GATE.z); line(-18.3, GATE.z, GATE.x - H - 0.35, GATE.z); rails.push([20.4, GATE.z, 20.4, GATE.z - 2.1], [20.4, -18.8, 18.3, -18.8], [-20.4, -18.8, -20.4, -16.7], [-20.4, GATE.z, -18.3, GATE.z]);
  const m = new THREE.Matrix4(), P = new THREE.Vector3(), Q = new THREE.Quaternion(), Z = new THREE.Vector3(1, 1, 1), T = new THREE.Vector3(), X = new THREE.Vector3(1, 0, 0), UP = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
  const pb = new Build(SCALE.wood); pb.disc('y', 0, 0.5, 0, 0.07, 0.06, 1.35, 7, 0x7a6650).disc('y', 0, 1.195, 0, 0.06, 0.02, 0.05, 7, 0x8d7658); const rb = new Build(SCALE.wood); rb.box(0, 0, 0, 1, 0.1, 0.04, 0x86704f);
  const pi = new THREE.InstancedMesh(pb.geo(0.6), mats.wood, posts.length), ri = new THREE.InstancedMesh(rb.geo(), mats.wood, rails.length * 2);
  posts.forEach(([x, z], i) => { pi.setMatrixAt(i, m.compose(P.set(x, groundHeight(x, z), z), Q.setFromAxisAngle(UP, i * 1.7), Z.set(1, 0.95 + 0.1 * Math.sin(i * 5), 1))); pi.setColorAt(i, col.setScalar(0.85 + 0.25 * Math.abs(Math.sin(i * 3)))); });
  rails.forEach(([x0, z0, x1, z1], i) => { for (let n = 0; n < 2; n++) { const y = 0.5 + n * 0.45, ya = groundHeight(x0, z0) + y + 0.03 * Math.sin(i * 4 + n), yb = groundHeight(x1, z1) + y; T.set(x1 - x0, yb - ya, z1 - z0); const l = T.length(); Q.setFromUnitVectors(X, T.normalize()); ri.setMatrixAt(i * 2 + n, m.compose(P.set((x0 + x1) / 2, (ya + yb) / 2, (z0 + z1) / 2), Q, Z.set(l + 0.1, 1, 1))); ri.setColorAt(i * 2 + n, col.setScalar(0.8 + 0.3 * Math.abs(Math.sin(i * 7 + n)))); } });
  for (const o of [pi, ri]) { o.receiveShadow = true; o.computeBoundingSphere(); scene.add(o); cast.push(o); }
}
