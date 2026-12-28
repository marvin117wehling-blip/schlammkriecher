/* =====================================================================
   Aussehen der Karte „Forstweg“: Bodenfarbe, Wegweiser, Checkpoint-Pfosten, Zielbogen, Forsthütte, Holzstapel.
   Verlauf, Höhen und Hindernisse stehen in track.js.
   ===================================================================== */
import { lerp, smooth, clamp, rgb } from './config.js';
import { Build } from './geo.js';
import { CELL, EDGE, MUD_X0, MUD_Z0 } from './mudpatch.js';
import { cutFace, SCALE } from './forest.js';
import { labels, post, board as plank, WOOD, DARK, OLD, AMBER } from './props.js';
import { pathX, groundHeight, pitDepth, hollow, twist, edgeL, edgeR, trailDist, at, HUT, PILE, SIGN, GOAL, GATE, CHECKPOINTS } from './track.js';

/* ---------- Bodenfarbe ---------- */
const DRY = rgb(0x7d6c57), DRY2 = rgb(0x625443), GRASS = rgb(0x515038), FLOOR = rgb(0x433b2c);
const CREST = rgb(0x8f7f66), BANK = rgb(0x73604a), WET = rgb(0x3d3127);       // Steilpassagen: heller Kamm, lehmige Böschung, feuchter Rillenboden
/* out: Farbe (linear) und an vierter Stelle der Anteil Waldboden für die Textur */
export function groundColor(x, z, out) {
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

/* Gelände: Streifen quer zum Weg, 64 m breit, Mitte auf dem Weg */
export function chunks() {
  const S = CELL * EDGE, NX = 100, NZ = 32, Z0 = MUD_Z0 - 60 * S, out = [];
  for (let n = 0; Z0 + n * NZ * S < GOAL.z + 50; n++) { const z = Z0 + n * NZ * S; out.push({ x: MUD_X0 + Math.round((pathX(z + NZ * S / 2) - NX * S / 2 - MUD_X0) / S) * S, z, nx: NX, nz: NZ, step: S }); }
  return out;
}

/* ---------- Einzelstücke ---------- */
export function landmarks(THREE, scene, mats, cast) {
  const solid = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; scene.add(m); cast.push(m); return m; };
  const b = new Build(SCALE.wood), signs = [];
  const board = (...a) => plank(b, ...a);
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
  solid(b.geo(0.6), mats.wood); labels(THREE, scene, signs);

  /* Forsthütte. Wände, Pfosten und Holz bleiben innerhalb des Hindernisses in track.js (zwei Kreise mit 1,75 m um x = ±1,05), nur das Dach ragt darüber hinaus */
  const spot = (geo, mat, o) => { const h = solid(geo, mat); h.position.set(o.x, Math.min(groundHeight(o.x - 1.5, o.z), groundHeight(o.x + 1.5, o.z)), o.z); h.rotation.y = o.yaw; return h; };
  const glow = cabin(THREE, mats).map(([geo, mat]) => spot(geo, mat, HUT)).pop(); glow.receiveShadow = false; cast.pop();
  /* Holzstapel zwischen zwei Pfählen, Stirnseiten mit Jahresringen */
  const pile = new Build(SCALE.bark), cuts = new Build();
  for (let r = 0; r < 4; r++) for (let k = 0; k < 5 - r; k++) {
    const y = 0.18 + r * 0.275, z = (k - (4 - r) / 2) * 0.32, q = 0.145 + 0.02 * Math.sin(r * 5 + k * 3), d = 0.05 * Math.sin(k * 4 + r * 7);
    pile.disc('x', d, y, z, q, q, 2.5, 10, [0x6b5644, 0x5f4d3d, 0x75604c][(r + k) % 3]); for (const e of [-1, 1]) cutFace(cuts, 'x', d + e * 1.252, y, z, q * 0.97, 10, e, (r * 2 + k) % 3 ? 0xb0946c : 0xc4a67a);
  }
  for (const x of [-0.8, 0.8]) for (const e of [-1, 1]) pile.tube([[x, -0.2, e * 0.82], [x, 0.7, e * 0.85]], 0.045, 6, 0x5a4a3b);
  spot(pile.geo(0.5), mats.bark, PILE); spot(cuts.geo(), mats.cut, PILE);
}

/* Blockhütte um den Nullpunkt, Tür und Veranda zeigen nach −z. Liefert [Geometrie, Material] je Baugruppe, zuletzt die leuchtenden Fenster. Steht auch auf dem Hof (yardlook.js) */
export function cabin(THREE, mats) {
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

  return [[logs.geo(0.5), mats.bark], [hut.geo(0.6), mats.plank], [stone.geo(0.6), mats.rock], [ends.geo(), mats.cut], [lit.geo(), new THREE.MeshBasicMaterial({ vertexColors: true })]];
}
