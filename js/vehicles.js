/* =====================================================================
   Fahrzeugmodelle: Karosserie, Fahrgastraum, Räder, Anbauteile, Holzanhänger und Kontaktschatten.
   Alles steht in Fahrzeugkoordinaten der Physik (Ursprung = Schwerpunkt aus CARS, x = links, y = oben, z = vorn),
   darauf stützt sich auch der Matsch (dirt.js). Maße der Räder, Achsen und der Winde kommen aus config.js.

   Nach Oberfläche getrennt, je Auto eine Geometrie: Lack (Klarlack), Kunststoff (matt, auch Innenraum),
   Metall, Leuchten, Scheiben. Dazu je Rad Reifen und Felge, je Achse ein Rohr.
   ===================================================================== */
import { CARS, WINCH, CARGO, TRAILER, clamp, lerp, smooth, rgb } from './config.js';
import { Build, roundPoly } from './geo.js';
import { cutFace, SCALE } from './forest.js';
import { tailpipe } from './effects.js';
import { Dirt, dirty, dirtUniforms } from './dirt.js';

const PLASTIC = 0x272827, BLACK = 0x141514, CABIN = 0x1d1e20, SEAT = 0x2c2b2a, LINER = 0x0f0f0e, CHROME = 0xc9cac8, STEEL = 0x7d7c78, WARM = 0xffd9a0, REFLECT = 0xa8987e, RED = 0xa3140c, AMBER = 0xc85a0c, PLATE = 0xd8d6cc;
const SIDES = [1, -1];                                       // links, rechts
const list = (n, f) => Array.from({ length: n }, (_, i) => f(i));

/* ---------- Radhaus ----------
   Bogen als Superellipse um (zc, yc): p = 2 ist ein Kreis, größer wird eckiger. Unten läuft er senkrecht bis zum Schweller aus. */
function archPath(a, n, drop) {
  const pts = [[1, -drop / a.h, 1, 0]];
  for (let i = 0; i <= n; i++) { const t = i / n * Math.PI, c = Math.cos(t), s = Math.sin(t), q = 2 / a.p; pts.push([Math.sign(c) * Math.abs(c) ** q, s ** q, c, s]); }
  pts.push([-1, -drop / a.h, -1, 0]);
  return pts.map(([u, v, nz, ny]) => ({ z: a.z + u * a.r, y: a.y + v * a.h, nz, ny }));
}
const archTop = (a, z) => { const t = Math.abs(z - a.z) / a.r; return t < 1 ? a.y + a.h * (1 - t ** a.p) ** (1 / a.p) : null; };
/* Kotflügelverbreiterung: Querschnitt prof = [x, Abstand vom Bogen], entlang des Bogens gezogen */
function flare(b, e, a, prof, drop, hex, n = 16) {
  b.flat(1).loft(archPath(a, n, drop).map(q => prof.map(([x, d]) => [e * x, q.y + q.ny * d, q.z + q.nz * d])), hex);
}
/* Dunkle Innenverkleidung: Schale über dem Rad und Wand dahinter */
function wheelhouse(b, a, x0, x1, drop) {
  const col = rgb(LINER), P = archPath(a, 12, drop);
  b.flat(1);
  for (const e of SIDES) {
    for (let i = 0; i + 1 < P.length; i++) {
      const p = P[i], q = P[i + 1], o = [e * x0, a.y + (p.y - a.y) * 3, a.z + (p.z - a.z) * 3], v = [[e * x0, p.y, p.z], [e * x1, p.y, p.z], [e * x1, q.y, q.z], [e * x0, q.y, q.z]];
      b.tri(v[0], v[1], v[2], col, o); b.tri(v[0], v[2], v[3], col, o);
      b.tri([e * x1, a.y - drop, a.z], v[1], v[2], col, [0, a.y, a.z]);
    }
  }
}

/* ---------- Außenhaut unterhalb der Fenster ----------
   Querschnitte entlang z. Jeder Punkt der Flanke kommt aus side(z, y), daran richten sich auch Fugen, Griffe und Leisten aus. */
function skin(b, o, hex) {
  const { arches, sill, end: [z0, z1], shoulder, side, top } = o, zs = new Set(o.stations);
  for (const a of arches) { zs.add(a.z - a.r - 0.001); zs.add(a.z + a.r + 0.001); for (const t of [0.999, 0.97, 0.88, 0.72, 0.5, 0.25]) { zs.add(a.z - a.r * t); zs.add(a.z + a.r * t); } zs.add(a.z); }
  const rings = [...zs].filter(z => z >= z0 && z <= z1).sort((p, q) => p - q).map(z => {
    let yb = sill(z); for (const a of arches) { const t = archTop(a, z); if (t !== null) yb = Math.max(yb, t); }
    const ys = shoulder(z), c1 = Math.max(yb + 0.02, ys - o.crease - 0.016), c2 = Math.max(yb + 0.03, ys - o.crease), rows = [yb, yb + 0.012, lerp(yb, c1, 0.35), lerp(yb, c1, 0.7), c1, c2, lerp(c2, ys, 0.6), ys - 0.012];
    const half = [[side(z, yb) - 0.05, yb], ...rows.slice(1).map(y => [side(z, y), y]), ...top(z, ys)];
    return [...half.map(([x, y]) => [x, y, z]), ...half.filter(p => p[0] > 0).reverse().map(([x, y]) => [-x, y, z])];
  });
  b.flat(1).loft(rings, hex, true, true);
}
/* Schmaler dunkler Strich auf der Flanke: Türfugen und Zierkanten. pts = [z, y] */
function seam(b, side, e, pts, w = 0.004, hex = BLACK, lift = 0.002) {
  const col = rgb(hex); b.flat(1);
  for (let i = 0; i + 1 < pts.length; i++) {
    const [z0, y0] = pts[i], [z1, y1] = pts[i + 1], l = Math.hypot(z1 - z0, y1 - y0) || 1, nz = (y1 - y0) / l * w, ny = -(z1 - z0) / l * w, n = Math.max(1, Math.round(l / 0.12));
    const P = (t, s) => { const z = lerp(z0, z1, t) + nz * s, y = lerp(y0, y1, t) + ny * s; return [e * (side(z, y) + lift), y, z]; };
    for (let k = 0; k < n; k++) { const a = P(k / n, -1), c = P(k / n, 1), d = P((k + 1) / n, 1), f = P((k + 1) / n, -1); b.tri(a, c, d, col, [0, y0, z0]); b.tri(a, d, f, col, [0, y0, z0]); }
  }
}
/* Leiste, die der Flanke folgt: Stoßleiste, Schweller */
function strip(b, side, e, z0, z1, y, h, d, hex) {
  b.flat(2).loft([0, 0.03, 0.25, 0.5, 0.75, 0.97, 1].map((t, i, l) => { const z = lerp(z0, z1, t), x = side(z, y), k = i && i < l.length - 1 ? 1 : 0.35; return [[x - 0.01, -h], [x + d * 0.7 * k, -h * 0.9], [x + d * k, -h * 0.4], [x + d * k, h * 0.4], [x + d * 0.7 * k, h * 0.9], [x - 0.01, h]].map(([a, q]) => [e * a, y + q, z]); }), hex);
}
/* Stoßfänger: Querschnitt [y, vor], quer über das Auto gezogen und an den Ecken herumgeführt. dir = 1 vorn, −1 hinten */
function bumper(b, dir, w, z, wrap, r, prof, hex) {
  const path = []; path.push([w, z - dir * wrap, 1, 0]); for (let i = 0; i <= 5; i++) { const a = i / 5 * Math.PI / 2; path.push([w - r + r * Math.cos(a), z - dir * (r - r * Math.sin(a)), Math.cos(a), Math.sin(a)]); }
  const all = [...path, ...path.map(([x, q, nx, nz]) => [-x, q, -nx, nz]).reverse()];
  b.flat(0).loft(all.map(([x, q, nx, nz]) => prof.map(([y, d]) => [x + nx * d, y, q + dir * nz * d])), hex);
}
/* Öse: Ring mit Mittelpunkt genau am Abschlepppunkt, Ebene längs zum Auto */
const eye = (b, x, y, z, R, r, hex) => b.tube(list(12, i => { const a = i / 12 * Math.PI * 2; return [x, y + Math.cos(a) * R, z + Math.sin(a) * R]; }), r, 6, hex, true);
/* Kennzeichen mit blauem Streifen und angedeuteter Schrift. dir = Blickrichtung */
function plate(b, x, y, z, dir, w = 0.44, h = 0.1) {
  b.box(x, y, z, w, h, 0.012, PLATE); b.box(x - dir * (w / 2 - 0.018), y, z + dir * 0.002, 0.03, h - 0.012, 0.012, 0x1f3f8f);
  [-0.15, -0.105, -0.04, 0.005, 0.07, 0.115, 0.155].forEach(k => b.box(x + dir * k * w / 0.44, y, z + dir * 0.002, 0.026, h * 0.58, 0.012, BLACK));
}
/* Vordersitz: Kissen, geneigte Lehne, Kopfstütze */
function seat(b, x, y, z, w = 0.42) {
  const back = (t, d) => [y + 0.1 + t * 0.5, z - 0.2 - t * 0.13 + d];
  b.flat(1).loft([[0, 1], [0.6, 1], [0.92, 0.82], [1, 0.6]].map(([t, k]) => { const [q, r] = back(t, 0); return [[-w / 2 * k, 0], [-w / 2 * k + 0.05, 0.05], [w / 2 * k - 0.05, 0.05], [w / 2 * k, 0], [w / 2 * k, -0.07], [-w / 2 * k, -0.07]].map(([a, c]) => [x + a, q, r + c]); }), SEAT);
  const [q, r] = back(1.24, 0); b.box(x, q, r - 0.02, 0.25, 0.15, 0.08, SEAT, 0, 0.8); b.box(x, y + 0.05, z, w, 0.14, 0.44, SEAT);
}
function steering(b, x, y, z, r) {
  const P = (a, q) => [x + Math.cos(a) * q, y + Math.sin(a) * q * 0.85, z + Math.sin(a) * q * 0.52];
  b.tube(list(14, i => P(i / 14 * Math.PI * 2, r)), 0.013, 5, BLACK, true); for (const a of [0.2, Math.PI - 0.2, -Math.PI / 2]) b.tube([P(a, 0.02), P(a, r)], 0.012, 4, BLACK); b.disc('z', x, y, z + 0.02, 0.05, 0.05, 0.05, 8, BLACK);
}
/* Rundes Rollenfenster, durch das das Seil läuft */
function fairlead(metal, y, z, w = 0.2, h = 0.07) {
  for (const s of SIDES) { metal.disc('x', 0, y + s * h / 2, z, 0.013, 0.013, w, 8, CHROME); metal.disc('y', s * w / 2, y, z + 0.004, 0.013, 0.013, h + 0.03, 8, CHROME); metal.box(s * (w / 2 + 0.028), y, z - 0.012, 0.03, h + 0.07, 0.03, STEEL); }
}

/* ---------- Starter: kleiner Kombi, vier Türen angedeutet, runde Kanten ---------- */
function buildStarter(s, P) {
  const { paint, trim, metal, lamp, glass } = P, zf = s.wheelBase * (1 - s.frontShare), zr = zf - s.wheelBase, fb = -s.comH + s.clear, C = 0x4a6f80, z0 = zr - 0.5, z1 = zf + 0.665;
  const arch = z => ({ ...ARCH.starter, z, y: s.R - s.comH + ARCH.starter.up }), arches = [arch(zr), arch(zf)], drop = 0.12;
  const corner = (z, r) => { const t = clamp(Math.max(z - (z1 - r), z0 + r * 0.8 - z) / (z > 0 ? r : r * 0.8), 0, 1); return r * (1 - Math.sqrt(1 - t * t * 0.98)); };
  const wide = z => 0.795 - 0.045 * smooth(0.95, 1.6, z) - 0.03 * smooth(-1.3, -2, z) - corner(z, 0.13);
  const shoulder = z => 0.335 - 0.085 * smooth(0.75, z1, z) - 0.02 * smooth(z1 - 0.06, z1, z) - 0.012 * smooth(z0 + 0.05, z0, z);
  const side = (z, y) => { const ys = shoulder(z), k = ys - 0.1; return wide(z) - (y < 0 ? 0.42 : 0.1) * y * y - (y > k ? 0.02 + 0.09 * (y - k) : 0.011 * smooth(k - 0.16, k, y)) * 0.8; };
  const hood = z => 0.075 * smooth(0.74, 0.82, z) * (1 - 0.45 * smooth(1.25, z1, z));
  skin(paint, { arches, sill: z => fb + 0.05 + 0.07 * smooth(zf + 0.35, z1, z) + 0.09 * smooth(zr - 0.33, z0, z), end: [z0, z1], shoulder, side, crease: 0.1,
    stations: [z0, z0 + 0.015, z0 + 0.05, z0 + 0.1, -0.7, -0.27, 0.15, 0.55, 0.735, 0.76, 0.79, 0.82, 0.95, 1.1, 1.3, 1.42, z1 - 0.13, z1 - 0.085, z1 - 0.045, z1 - 0.015, z1],
    top: (z, ys) => { const w = side(z, ys), h = hood(z); return [[w - 0.02, ys], [w - 0.055, ys + 0.004 + h * 0.18], [w * 0.7, ys + h * 0.72], [w * 0.66, ys + h * 0.86], [w * 0.3, ys + h * 0.98], [0, ys + h]]; } }, C);
  for (const a of arches) { wheelhouse(trim, a, 0.79, 0.42, drop); for (const e of SIDES) flare(paint, e, a, [[0.75, -0.008], [0.818, -0.008], [0.826, 0.002], [0.822, 0.016], [0.8, 0.036], [0.76, 0.042]], 0.1, C); }

  /* Aufbau: Seitenrahmen mit Fensterausschnitten, Dach, Heckklappe */
  const yb = 0.325, yt = 0.875, wx = y => lerp(0.735, 0.61, (y - 0.35) / 0.52), roof = z => 0.875 + 0.03 * Math.sin(clamp((0.16 - z) / 1.86, 0, 1) * Math.PI);
  const outline = [[0.83, yb], [0.8, 0.36], [0.16, 0.87], [-0.15, 0.893], [-0.55, 0.904], [-1.0, 0.902], [-1.4, 0.888], [-1.66, 0.868], [-1.935, 0.36], [-1.945, yb]];
  const holes = [[[0.655, 0.385], [0.165, 0.79], [-0.03, 0.838], [-0.445, 0.85], [-0.445, 0.385]], [[-0.525, 0.385], [-0.525, 0.85], [-1.08, 0.848], [-1.2, 0.385]], [[-1.275, 0.385], [-1.155, 0.846], [-1.56, 0.828], [-1.8, 0.4]]].map(h => roundPoly(h, 0.035));
  for (const e of SIDES) {
    paint.extrude(outline, holes, 0.045, 0.007, C, (z, y, d) => [e * (wx(y) - 0.045 + d), y, z]);
    for (const h of holes) { glass.extrude(h.map(([z, y]) => [z, y]), [], 0.006, 0, 0x55646a, (z, y, d) => [e * (wx(y) - 0.026 + d), y, z]); }
    seam(trim, (z, y) => wx(y) + 0.001, e, [[0.67, 0.367], [-1.83, 0.367]], 0.008);                                        // Fensterschachtleiste
    trim.extrude([[-0.445, 0.39], [-0.525, 0.39], [-0.525, 0.846], [-0.445, 0.846]], [], 0.008, 0, BLACK, (z, y, d) => [e * (wx(y) - 0.004 + d), y, z]);   // B-Säule dunkel verkleidet
  }
  const bow = (x, k) => k * (1 - (x / 0.735) ** 2), across = n => list(n, i => i / (n - 1) * 2 - 1);
  paint.flat(0).loft([[0.165, 0.055, 0], [0.12, 0.05, 1], [-0.15, 0.02, 1], [-0.55, 0, 1], [-1.0, 0, 1], [-1.4, 0, 1], [-1.63, -0.02, 1], [-1.675, -0.025, 0]].map(([z, k, h]) => {
    const y = roof(z) - 0.004, w = wx(y); return [...across(9).map(u => [u * w, y + (h ? 0.008 + 0.028 * (1 - u ** 4) : 0.012 * (1 - u * u)), z + bow(u * w, k)]), [w - 0.01, y - 0.025, z + bow(w, k)], [-w + 0.01, y - 0.025, z + bow(w, k)]];
  }), C);
  const pane = (b, za, ya, ka, zb, yb, kb, wa, wb, hex) => { const G = [0, 0.5, 1].map(t => across(9).map(u => { const w = lerp(wa, wb, t); return [u * w, lerp(ya, yb, t), lerp(za, zb, t) + bow(u * w, lerp(ka, kb, t))]; })), c = rgb(hex), o = [0, 0.4, -0.6]; for (let j = 0; j < 2; j++) for (let i = 0; i < 8; i++) { b.tri(G[j][i], G[j][i + 1], G[j + 1][i + 1], c, o); b.tri(G[j][i], G[j + 1][i + 1], G[j + 1][i], c, o); } };
  pane(glass.flat(1), 0.795, 0.365, 0.07, 0.168, 0.87, 0.055, 0.71, 0.585, 0x55646a);                                       // Frontscheibe
  paint.extrude(roundPoly([[-0.72, 0.325], [0.72, 0.325], [0.6, 0.873], [-0.6, 0.873]], 0.02), [roundPoly([[-0.62, 0.43], [0.62, 0.43], [0.525, 0.815], [-0.525, 0.815]], 0.05)], 0.05, 0.008, C, (x, y, d) => [x, y, lerp(-1.93, -1.66, (y - 0.35) / 0.52) + 0.03 - bow(x, 0.03) - d]);
  glass.extrude(roundPoly([[-0.62, 0.43], [0.62, 0.43], [0.525, 0.815], [-0.525, 0.815]], 0.05), [], 0.006, 0, 0x4a565a, (x, y, d) => [x, y, lerp(-1.93, -1.66, (y - 0.35) / 0.52) + 0.012 - bow(x, 0.03) - d]);
  trim.box(0, 0.872, -1.70, 1.06, 0.018, 0.12, BLACK); lamp.box(0, 0.866, -1.762, 0.22, 0.014, 0.008, RED);               // Dachkante mit dritter Bremsleuchte
  trim.tube([[0, 0.428, -1.925], [0.02, 0.44, -1.93], [0.3, 0.5, -1.888]], 0.008, 4, BLACK);                                 // Heckwischer
  for (const e of SIDES) { trim.tube([[e * 0.56, roof(0) + 0.028, 0.0], [e * 0.56, roof(-0.1) + 0.055, -0.1], [e * 0.56, roof(-0.8) + 0.055, -0.8], [e * 0.56, roof(-1.4) + 0.055, -1.4], [e * 0.56, roof(-1.5) + 0.026, -1.5]], 0.014, 5, BLACK); trim.box(e * 0.56, roof(-0.75) + 0.035, -0.75, 0.03, 0.04, 0.09, BLACK); }   // Dachreling
  trim.tube([[0.35, 0.91, -1.45], [0.36, 1.13, -1.72]], [0.008, 0.003], 4, BLACK);

  /* Innenraum: dunkle Ebene knapp unter den Fenstern, daraus ragen Lehnen, Armaturen und Lenkrad */
  trim.extrude([[-0.72, -1.9], [0.72, -1.9], [0.72, 0.8], [-0.72, 0.8]], [], 0.01, 0, CABIN, (x, z, d) => [x, 0.349 - d, z]); trim.extrude([[-0.595, -1.64], [0.595, -1.64], [0.595, 0.14], [-0.595, 0.14]], [], 0.004, 0, CABIN, (x, z, d) => [x, 0.858 + d, z]);
  trim.flat(0).loft([[0.76, 0.35, 0.375], [0.55, 0.35, 0.42], [0.36, 0.35, 0.435], [0.27, 0.35, 0.39]].map(([z, a, c]) => [[-0.69, a, z], [0.69, a, z], [0.67, c, z], [-0.67, c, z]]), CABIN); trim.box(0.33, 0.45, 0.37, 0.3, 0.05, 0.14, CABIN);
  steering(trim, 0.33, 0.44, 0.19, 0.17); for (const e of SIDES) seat(trim, e * 0.33, 0.02, -0.2); trim.box(0, 0.42, -1.12, 1.2, 0.3, 0.09, SEAT, 0, 0.94); for (const x of [-0.36, 0.36]) trim.box(x, 0.62, -1.13, 0.24, 0.12, 0.07, SEAT, 0, 0.85);
  trim.box(0, 0.79, 0.13, 0.2, 0.05, 0.02, BLACK);                                                                           // Innenspiegel

  /* Front: Scheinwerfer sitzen in einem schwarzen Topf, davor die Streuscheibe */
  for (const e of SIDES) {
    const o = roundPoly([[0.35, 0.065], [0.665, 0.075], [0.655, 0.195], [0.35, 0.205]], [0.02, 0.03, 0.04, 0.02]), inner = roundPoly([[0.368, 0.081], [0.647, 0.09], [0.638, 0.18], [0.368, 0.189]], 0.018), back = x => z1 + 0.012 - 0.55 * Math.max(0, x - 0.56) ** 2 * 6;
    trim.extrude(o, [inner], 0.05, 0.006, BLACK, (x, y, d) => [e * x, y, back(x) - 0.03 + d]);
    lamp.extrude(inner, [], 0.004, 0, REFLECT, (x, y, d) => [e * x, y, back(x) - 0.028 + 0.10 * Math.hypot(x - 0.47, (y - 0.135) * 1.6) + d]);   // Reflektor
    lamp.disc('z', e * 0.47, 0.135, back(0.47) - 0.012, 0.036, 0.03, 0.012, 12, WARM); lamp.box(e * 0.6, 0.135, back(0.6) - 0.014, 0.05, 0.075, 0.012, AMBER);
    glass.extrude(inner, [], 0.004, 0, 0x8c9496, (x, y, d) => [e * x, y, back(x) + 0.006 + d]);
    // Heck: hohe Leuchten um die Ecke
    const t = roundPoly([[0.5, 0.1], [0.7, 0.1], [0.69, 0.3], [0.5, 0.3]], 0.025), bk = (x, d) => z0 - 0.018 + 0.9 * Math.max(0, x - 0.6) ** 2 * 6 - d;
    trim.extrude(roundPoly([[0.488, 0.088], [0.712, 0.088], [0.702, 0.312], [0.488, 0.312]], 0.03), [], 0.03, 0.004, BLACK, (x, y, d) => [e * x, y, bk(x, d) + 0.024]);
    lamp.extrude(t, [], 0.02, 0.005, RED, (x, y, d) => [e * x, y, bk(x, d)]); lamp.box(e * 0.565, 0.262, bk(0.565, 0.02), 0.1, 0.045, 0.008, AMBER); lamp.box(e * 0.565, 0.135, bk(0.565, 0.02), 0.1, 0.04, 0.008, 0x8d8a84);
  }
  trim.extrude(roundPoly([[-0.33, 0.085], [0.33, 0.085], [0.33, 0.195], [-0.33, 0.195]], 0.015), [], 0.02, 0.004, BLACK, (x, y, d) => [x, y, z1 - 0.012 + d]);
  for (let k = 0; k < 4; k++) trim.box(0, 0.102 + k * 0.026, z1 + 0.01, 0.64, 0.009, 0.014, 0x3a3c3b); metal.disc('z', 0, 0.141, z1 + 0.02, 0.034, 0.03, 0.012, 14, CHROME);
  // Stoßfänger: mattes Schwarz um beide Enden, darunter Lufteinlass
  const prof = [[-0.265, -0.05], [-0.262, 0.012], [-0.235, 0.026], [-0.15, 0.034], [-0.075, 0.04], [0.0, 0.034], [0.03, 0.016], [0.034, -0.05]];
  bumper(trim, 1, 0.752, z1, 0.3, 0.15, prof, PLASTIC); bumper(trim, -1, 0.768, z0, 0.13, 0.12, prof.map(([y, d]) => [y * 0.8 - 0.035, d]), PLASTIC);
  trim.box(0, -0.205, z1 + 0.026, 0.86, 0.055, 0.02, BLACK); for (const e of SIDES) { trim.disc('z', e * 0.56, -0.17, z1 + 0.02, 0.05, 0.05, 0.03, 12, BLACK); lamp.disc('z', e * 0.56, -0.17, z1 + 0.032, 0.036, 0.036, 0.012, 12, 0x9a948a); }
  plate(trim, 0, -0.03, z1 + 0.045, 1, 0.4, 0.075); plate(trim, 0, 0.17, z0 - 0.012, -1); paint.box(0, 0.255, z0 - 0.006, 0.5, 0.03, 0.03, C); metal.box(0, 0.236, z0 - 0.016, 0.3, 0.01, 0.014, CHROME);
  // Flanken: Fugen, Griffe, Stoßleiste, Schweller, Spiegel, Schmutzfänger
  for (const e of SIDES) {
    const low = fb + 0.09;
    for (const p of [[[0.62, 0.325], [0.63, 0.1], [0.585, low], [-0.485, low], [-0.485, 0.325]], [[-0.485, low], [-1.09, low], [-1.17, -0.02], [-1.235, 0.13], [-1.235, 0.325]]]) seam(trim, side, e, p);
    seam(trim, side, e, [[0.84, 0.255], [z1 - 0.1, 0.19]], 0.003);
    for (const z of [-0.36, -1.12]) { trim.box(e * (side(z, 0.262) + 0.001), 0.262, z, 0.012, 0.04, 0.15, BLACK); paint.box(e * (side(z, 0.268) + 0.018), 0.268, z, 0.014, 0.022, 0.13, C); }
    strip(trim, side, e, -1.12, 0.57, 0.03, 0.028, 0.016, PLASTIC); strip(trim, side, e, zr + 0.36, zf - 0.36, fb + 0.07, 0.03, 0.018, PLASTIC);
    lamp.box(e * (side(0.78, 0.16) + 0.004), 0.16, 0.78, 0.01, 0.022, 0.05, AMBER);
    trim.tube([[e * 0.72, 0.385, 0.6], [e * 0.8, 0.41, 0.585]], 0.018, 5, BLACK);
    paint.flat(2).loft([[0.63, 0.045, 0.028], [0.6, 0.085, 0.05], [0.57, 0.092, 0.055], [0.545, 0.088, 0.052]].map(([z, w, h]) => list(10, i => { const a = i / 10 * Math.PI * 2; return [e * (0.865 + Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** 0.6 * w), 0.435 + Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** 0.6 * h, z]; })), C);
    metal.box(e * 0.865, 0.435, 0.5435, 0.145, 0.082, 0.004, 0xd8dcde);
    for (const z of [zr - 0.33, zf - 0.335]) trim.box(e * 0.755, fb + 0.02, z, 0.14, 0.17, 0.012, BLACK);
  }
  const onGlass = (x, y, d) => [x, y, lerp(0.795, 0.168, (y - 0.365) / 0.505) + bow(x, 0.068) + d];                              // Punkt vor der Frontscheibe
  trim.flat(0).loft(list(9, i => (i / 4 - 1) * 0.6).map(x => { const y = 0.402 - 0.05 * (x / 0.6) ** 2; return [onGlass(x, y - 0.03, 0.0), onGlass(x, y + 0.012, 0.004), onGlass(x, y + 0.004, 0.03), onGlass(x, y - 0.03, 0.04)]; }), BLACK);   // Wasserkasten
  for (const [x0, x1] of [[0.02, 0.52], [-0.5, 0.0]]) trim.tube([0, 0.33, 0.66, 1].map(t => { const x = lerp(x0, x1, t); return onGlass(x, 0.418 - 0.045 * (x / 0.6) ** 2 + 0.05 * (1 - t), 0.014); }), 0.007, 4, BLACK);   // Wischer
  // Unterboden: Bleche vorn und hinten, damit nirgends der Himmel durchscheint
  trim.box(0, fb + 0.07, (zf + 0.345 + z1) / 2 - 0.02, 1.36, 0.05, z1 - zf - 0.37, LINER); trim.box(0, fb + 0.11, (zr - 0.345 + z0) / 2 + 0.02, 1.4, 0.05, zr - z0 - 0.37, LINER); trim.box(0, fb + 0.1, (zf + zr) / 2, 1.5, 0.06, s.wheelBase - 0.69, LINER);
  return { zf, zr, fb, arch: arches[0], rise: 0.2 };
}

/* ---------- 4x4: kantiger Gelände-Klassiker mit Trittblechen, Ersatzrad und hellem Dach ---------- */
function buildFourby(s, P) {
  const { paint, trim, metal, lamp, glass } = P, zf = s.wheelBase * (1 - s.frontShare), zr = zf - s.wheelBase, fb = -s.comH + s.clear, C = 0x96661c, ROOF = 0xb8b19c, z0 = zr - 0.57, z1 = zf + 0.6;
  const arch = z => ({ ...ARCH.fourby, z, y: s.R - s.comH + ARCH.fourby.up }), arches = [arch(zr), arch(zf)], drop = 0.06;
  const corner = z => { const t = clamp(Math.max(z - (z1 - 0.06), z0 + 0.05 - z) / 0.055, 0, 1); return 0.05 * (1 - Math.sqrt(1 - t * t * 0.98)); };
  const shoulder = z => lerp(0.405, 0.33, smooth(0.63, 0.665, z)) - 0.01 * smooth(z1 - 0.03, z1, z);
  const side = (z, y) => 0.8 - corner(z) - (y < -0.05 ? 0.16 * (y + 0.05) ** 2 : 0) - 0.05 * Math.max(0, y - 0.1) ** 2 - (y > shoulder(z) - 0.12 ? 0.008 : 0);
  const hood = z => 0.105 * smooth(0.64, 0.67, z) * (1 - 0.3 * smooth(z1 - 0.06, z1, z)) - 0.02 * smooth(1.0, z1, z);
  skin(paint, { arches, sill: z => fb + 0.2 + 0.08 * smooth(zf + 0.5, z1, z) + 0.06 * smooth(zr - 0.5, z0, z), end: [z0, z1], shoulder, side, crease: 0.12,
    stations: [z0, z0 + 0.012, z0 + 0.05, -0.6, -0.2, 0.2, 0.6, 0.63, 0.648, 0.665, 0.69, 1.0, 1.4, z1 - 0.06, z1 - 0.028, z1 - 0.008, z1],
    top: (z, ys) => { const w = side(z, ys), h = hood(z), g = h > 0.02 ? 1 : 0; return [[w - 0.012, ys - 0.002], [w - 0.03, ys + 0.004], [w - 0.17, ys + 0.004 * g], [w - 0.2, ys + h * 0.8], [w - 0.23, ys + h * 0.92], [w * 0.4, ys + h], [0, ys + h + 0.006 * g]]; } }, C);
  for (const a of arches) { wheelhouse(trim, a, 0.8, 0.4, drop); for (const e of SIDES) flare(trim, e, a, [[0.76, -0.03], [0.885, -0.03], [0.9, -0.018], [0.9, 0.012], [0.865, 0.05], [0.8, 0.066], [0.77, 0.06]], 0.09, PLASTIC); }

  const wx = y => lerp(0.775, 0.715, (y - 0.42) / 0.6), Y0 = 0.392, Y1 = 1.03;
  const outline = roundPoly([[0.665, Y0], [0.655, 0.45], [0.425, Y1], [-1.77, Y1], [-1.835, 0.45], [-1.84, Y0]], [0, 0, 0.02, 0.02, 0, 0]);
  const holes = [[[0.53, 0.47], [0.36, 0.955], [-0.33, 0.965], [-0.33, 0.47]], [[-0.43, 0.47], [-0.43, 0.965], [-1.1, 0.965], [-1.1, 0.47]], [[-1.2, 0.47], [-1.2, 0.965], [-1.66, 0.965], [-1.71, 0.47]]].map(h => roundPoly(h, 0.04));
  for (const e of SIDES) {
    paint.extrude(outline, holes, 0.05, 0.007, C, (z, y, d) => [e * (wx(y) - 0.05 + d), y, z]);
    for (const h of holes) { glass.extrude(h, [], 0.006, 0, 0x4f5a5a, (z, y, d) => [e * (wx(y) - 0.032 + d), y, z]); }
    trim.tube([[e * 0.745, 1.035, 0.46], [e * 0.745, 1.035, -1.82]], 0.014, 4, BLACK);                                      // Regenrinne
    // Dichtungen um die Scheiben
    for (const h of holes) trim.extrude(h, [h.map(([z, y]) => { const c = h.reduce((m, p) => [m[0] + p[0] / h.length, m[1] + p[1] / h.length], [0, 0]); return [z + Math.sign(c[0] - z) * 0.014, y + Math.sign(c[1] - y) * 0.014]; })], 0.012, 0, BLACK, (z, y, d) => [e * (wx(y) - 0.022 + d), y, z]);
  }
  paint.flat(0).loft([[0.455, 0], [0.43, 1], [0.2, 1], [-0.6, 1], [-1.4, 1], [-1.8, 1], [-1.835, 0]].map(([z, k]) => { const y = Y1 + 0.004; return [...[-1, -0.97, -0.88, -0.5, 0, 0.5, 0.88, 0.97, 1].map((u, i) => [u * 0.738, y + [0.006, 0.026, 0.04, 0.052, 0.056, 0.052, 0.04, 0.026, 0.006][i] * (k ? 1 : 0.45), z]), [0.73, y - 0.018, z], [-0.73, y - 0.018, z]]; }), ROOF);
  // Frontrahmen mit steiler Scheibe, Heckwand mit Tür und zwei Scheiben
  const screen = roundPoly([[-0.665, 0.5], [0.665, 0.5], [0.625, 0.965], [-0.625, 0.965]], 0.045), zs = y => lerp(0.66, 0.425, (y - 0.42) / 0.61), zh = y => lerp(-1.835, -1.79, (y - 0.42) / 0.61);
  paint.extrude([[-0.735, Y0], [0.735, Y0], [0.685, Y1], [-0.685, Y1]], [screen], 0.045, 0.007, C, (x, y, d) => [x, y, zs(y) - 0.04 + d]); glass.extrude(screen, [], 0.006, 0, 0x4f5a5a, (x, y, d) => [x, y, zs(y) - 0.022 + d]);
  const rear = roundPoly([[-0.56, 0.49], [0.56, 0.49], [0.54, 0.95], [-0.54, 0.95]], 0.045);
  paint.extrude([[-0.74, Y0], [0.74, Y0], [0.7, Y1], [-0.7, Y1]], [rear], 0.05, 0.007, C, (x, y, d) => [x, y, zh(y) + 0.045 - d]); glass.extrude(rear, [], 0.006, 0, 0x464f4f, (x, y, d) => [x, y, zh(y) + 0.02 - d]);

  // Innenraum
  trim.extrude([[-0.75, -1.82], [0.75, -1.82], [0.75, 0.64], [-0.75, 0.64]], [], 0.01, 0, CABIN, (x, z, d) => [x, 0.422 - d, z]); trim.extrude([[-0.7, -1.78], [0.7, -1.78], [0.7, 0.42], [-0.7, 0.42]], [], 0.004, 0, CABIN, (x, z, d) => [x, Y1 - 0.024 + d, z]);
  trim.flat(0).loft([[0.63, 0.42, 0.47], [0.36, 0.42, 0.5], [0.3, 0.42, 0.44]].map(([z, a, c]) => [[-0.71, a, z], [0.71, a, z], [0.69, c, z], [-0.69, c, z]]), CABIN); trim.box(0.35, 0.52, 0.42, 0.32, 0.06, 0.12, CABIN);
  steering(trim, 0.35, 0.53, 0.2, 0.19); for (const e of SIDES) seat(trim, e * 0.35, 0.12, -0.12, 0.46); trim.box(0, 0.54, -0.98, 1.26, 0.34, 0.1, SEAT, 0, 0.94); for (const x of [-0.38, 0.38]) trim.box(x, 0.77, -0.99, 0.25, 0.12, 0.07, SEAT, 0, 0.85);
  trim.box(0, 0.93, 0.39, 0.2, 0.05, 0.02, BLACK);

  // Front: matte Maske, runde Scheinwerfer mit Chromring, Blinker auf den Kotflügeln
  trim.extrude(roundPoly([[-0.71, 0.03], [0.71, 0.03], [0.71, 0.3], [-0.71, 0.3]], 0.03), [], 0.03, 0.008, 0x202120, (x, y, d) => [x, y, z1 - 0.01 + d]);
  trim.extrude(roundPoly([[-0.4, 0.055], [0.4, 0.055], [0.4, 0.275], [-0.4, 0.275]], 0.025), [roundPoly([[-0.37, 0.08], [0.37, 0.08], [0.37, 0.25], [-0.37, 0.25]], 0.015)], 0.026, 0.006, PLASTIC, (x, y, d) => [x, y, z1 + 0.012 + d]);
  for (let k = 0; k < 9; k++) trim.box(-0.32 + k * 0.08, 0.165, z1 + 0.026, 0.026, 0.17, 0.018, 0x3b3d3b); metal.box(0, 0.165, z1 + 0.036, 0.2, 0.03, 0.01, CHROME);
  for (const e of SIDES) {
    const x = e * 0.555, y = 0.165, z = z1 + 0.018;
    metal.lathe('z', [x, y, z], [[0.096, 0], [0.096, 0.022], [0.107, 0.03], [0.118, 0.022], [0.118, 0]], 20, CHROME); lamp.lathe('z', [x, y, z], [[0, 0], [0.05, 0.002], [0.098, 0.016]], 20, REFLECT);
    lamp.disc('z', x, y, z + 0.009, 0.034, 0.026, 0.012, 12, WARM); glass.lathe('z', [x, y, z], [[0, 0.035], [0.06, 0.03], [0.097, 0.018]], 20, 0x9aa1a1);
    lamp.disc('z', e * 0.665, 0.255, z + 0.012, 0.028, 0.026, 0.02, 10, AMBER); paint.box(e * 0.69, 0.345, z1 - 0.13, 0.08, 0.03, 0.13, C, 0, 0.8); lamp.box(e * 0.69, 0.35, z1 - 0.055, 0.075, 0.03, 0.03, AMBER);
    // Heckleuchten senkrecht in schwarzem Rahmen
    trim.extrude(roundPoly([[0.655, -0.04], [0.775, -0.04], [0.775, 0.3], [0.655, 0.3]], 0.015), [], 0.03, 0.005, BLACK, (a, b, d) => [e * a, b, z0 + 0.012 - d]);
    for (const [q, h, c] of [[0.24, 0.085, AMBER], [0.135, 0.105, RED], [0.02, 0.09, 0x97948c]]) lamp.extrude(roundPoly([[0.67, q - h / 2], [0.76, q - h / 2], [0.76, q + h / 2], [0.67, q + h / 2]], 0.012), [], 0.02, 0.005, c, (a, b, d) => [e * a, b, z0 - 0.012 - d]);
    // Flanken
    const low = fb + 0.25;
    for (const p of [[[0.6, 0.405], [0.6, 0.16], [0.56, low], [-0.38, low], [-0.38, 0.405]], [[-0.38, low], [-0.72, low], [-0.86, 0.12], [-1.15, 0.23], [-1.15, 0.405]]]) seam(trim, side, e, p, 0.005);
    seam(trim, side, e, [[0.7, 0.29], [z1 - 0.07, 0.29]], 0.003);
    for (const z of [-0.25, -1.03]) { trim.box(e * 0.8, 0.318, z, 0.012, 0.045, 0.16, BLACK); trim.box(e * 0.816, 0.325, z, 0.014, 0.022, 0.14, PLASTIC); }
    for (const y of [0.02, 0.27]) for (const z of [0.61, -0.37]) trim.box(e * 0.806, y, z, 0.022, 0.06, 0.03, BLACK);           // Scharniere
    strip(trim, side, e, zr + 0.55, zf - 0.55, 0.13, 0.022, 0.012, PLASTIC);
    trim.tube([[e * 0.72, fb + 0.17, zf - 0.56], [e * 0.86, fb + 0.15, zf - 0.68], [e * 0.86, fb + 0.15, zr + 0.68], [e * 0.72, fb + 0.17, zr + 0.56]], 0.036, 7, BLACK);   // Schwellerrohr
    trim.tube([[e * 0.77, 0.5, 0.52], [e * 0.89, 0.53, 0.53], [e * 0.9, 0.7, 0.53]], 0.011, 5, BLACK); trim.extrude(roundPoly([[-0.075, 0.51], [0.075, 0.51], [0.075, 0.72], [-0.075, 0.72]], 0.03, 4), [], 0.05, 0.012, BLACK, (a, b, d) => [e * (0.92 + a), b, 0.5 + d]); metal.box(e * 0.92, 0.615, 0.499, 0.125, 0.18, 0.004, 0xd8dcde);
    for (const z of [zr - 0.49, zf - 0.495]) trim.box(e * 0.79, fb + 0.08, z, 0.2, 0.26, 0.014, BLACK);
  }
  for (const z of [0.86, 1.02, 1.18]) for (const e of SIDES) trim.box(e * 0.3, 0.434 - 0.02 * smooth(1.0, z1, z), z, 0.22, 0.008, 0.05, BLACK);          // Lüftungsgitter der Haube
  for (const [a, b] of [[0.08, 0.5], [-0.5, -0.08]]) trim.tube([[a, 0.47, 0.675], [b, 0.56, 0.625]], 0.009, 4, BLACK);
  for (const e of SIDES) for (const z of [0.8, 1.6]) trim.box(e * 0.57, 0.40, z, 0.03, 0.03, 0.06, BLACK);

  // Heck: Stoßfänger, Tritt, Kennzeichen, Reserverad an der Tür
  const prof = [[-0.09, -0.06], [-0.088, 0.02], [-0.06, 0.035], [0.06, 0.035], [0.088, 0.02], [0.09, -0.06]].map(([y, d]) => [y + fb + 0.24, d]);
  bumper(trim, -1, 0.83, z0 - 0.045, 0.1, 0.06, prof, PLASTIC); trim.box(0, fb + 0.335, z0 - 0.03, 0.6, 0.012, 0.09, BLACK); plate(trim, 0.42, 0.01, z0 - 0.016, -1, 0.34, 0.11); trim.box(0.5, 0.25, z0 - 0.012, 0.13, 0.03, 0.03, BLACK);
  for (const e of SIDES) { trim.box(e * 0.62, 0.2, z0 - 0.002, 0.007, 0.42, 0.006, BLACK); eye(metal, e * 0.6, fb + 0.2, z0 - 0.1, 0.034, 0.011, STEEL); }
  const at = p => [p[1] - 0.12, 0.36 + p[2], z0 - 0.155 + p[0]], sp = new Build(); carcass(sp, 0.2, s.R - 0.012, 22, 0x1c1b1a); trim.add(sp, at); const sr = new Build(); wheelRim(sr, 'steel', 0.2, s.R - 0.01); metal.add(sr, p => at([-p[0], -p[1], p[2]])); trim.box(-0.12, 0.36, z0 - 0.03, 0.2, 0.2, 0.08, BLACK);
  // Unterboden
  trim.box(0, fb + 0.2, (zf + 0.48 + z1) / 2, 1.4, 0.06, 0.1, LINER); trim.box(0, fb + 0.25, (zr - 0.48 + z0) / 2 + 0.01, 1.45, 0.05, 0.12, LINER); trim.box(0, fb + 0.23, (zf + zr) / 2, 1.5, 0.05, s.wheelBase - 0.97, LINER);
  for (const e of SIDES) trim.box(e * 0.36, fb + 0.2, (zf + zr) / 2 - 0.03, 0.08, 0.1, z1 - z0 - 0.12, BLACK);                // Leiterrahmen
  return { zf, zr, fb, arch: arches[0], rise: 0.34 };
}

/* ---------- Anbauteile je Ausbau: Winde (0 Start, 1 verstärkt), beim 4x4 Höherlegung mit Schnorchel und Dachträger ---------- */
function buildKit(key, s, B, { trim, metal }, strong, lifted) {
  const [ty, tz] = WINCH.mount[key], z = B.zf + tz, small = key === 'starter', z1 = B.zf + (small ? 0.665 : 0.6);
  if (small) {
    if (strong) {                                             // Stahlplatte mit Rollenfenster und Trommel dahinter
      trim.extrude(roundPoly([[-0.31, ty - 0.085], [0.31, ty - 0.085], [0.27, ty + 0.085], [-0.27, ty + 0.085]], 0.025), [roundPoly([[-0.1, ty - 0.034], [0.1, ty - 0.034], [0.1, ty + 0.034], [-0.1, ty + 0.034]], 0.01)], 0.02, 0.005, BLACK, (x, y, d) => [x, y, z - 0.055 + d]);
      fairlead(metal, ty, z - 0.03, 0.17, 0.055); metal.disc('x', 0, ty, z - 0.07, 0.04, 0.04, 0.2, 10, 0xa9a08a); for (const e of SIDES) for (const y of [-0.05, 0.05]) metal.disc('z', e * 0.24, ty + y, z - 0.032, 0.011, 0.009, 0.012, 6, CHROME);
    } else trim.box(0, ty, z - 0.045, 0.16, 0.09, 0.03, BLACK);
    metal.disc('z', 0, ty, z - 0.045, 0.014, 0.014, 0.03, 8, STEEL);
  } else {
    // Stahlstoßfänger, die Winde sitzt mittig darin
    const h = strong ? 0.1 : 0.075, y = ty, prof = [[-h, -0.05], [-h, 0.02], [-h * 0.6, 0.035], [h * 0.7, 0.035], [h, 0.015], [h, -0.05]].map(([q, d]) => [y + q, d]);
    bumper(trim, 1, 0.84, z - (strong ? 0.11 : 0.09), strong ? 0.14 : 0.1, 0.12, prof, strong ? BLACK : PLASTIC); trim.box(0, y + 0.02, (z1 + z) / 2 - 0.06, 1.3, 0.12, z - z1 - 0.06, LINER);
    if (strong) {
      trim.extrude(roundPoly([[-0.34, y - 0.11], [0.34, y - 0.11], [0.3, y + 0.13], [-0.3, y + 0.13]], 0.03), [roundPoly([[-0.13, y - 0.045], [0.13, y - 0.045], [0.13, y + 0.045], [-0.13, y + 0.045]], 0.012)], 0.03, 0.006, BLACK, (a, b, d) => [a, b, z - 0.072 + d]);
      fairlead(metal, y, z - 0.032, 0.22, 0.07); metal.disc('x', 0, y, z - 0.1, 0.055, 0.055, 0.26, 12, 0xa9a08a); trim.box(0, y + 0.155, z - 0.12, 0.52, 0.06, 0.13, 0x1c1d1c); trim.disc('x', 0.33, y + 0.13, z - 0.13, 0.06, 0.06, 0.14, 10, BLACK);
      trim.tube([[0.44, y + 0.08, z - 0.1], [0.42, y + 0.28, z - 0.1], [0.34, y + 0.35, z - 0.1], [-0.34, y + 0.35, z - 0.1], [-0.42, y + 0.28, z - 0.1], [-0.44, y + 0.08, z - 0.1]], 0.024, 7, BLACK);
      for (const e of SIDES) { eye(metal, e * 0.74, y, z - 0.05, 0.036, 0.013, 0xa33a20); metal.box(e * 0.74, y, z - 0.085, 0.03, 0.09, 0.05, STEEL); }
    } else { trim.box(0, y, z - 0.055, 0.3, 0.13, 0.04, BLACK); plate(trim, -0.42, y, z - 0.052, 1, 0.34, 0.1); }
    if (strong) plate(trim, -0.52, y, z - 0.07, 1, 0.32, 0.1);
    metal.disc('z', 0, y, z - 0.05, 0.016, 0.016, 0.03, 8, STEEL);
    if (lifted) {
      // Schnorchel an der rechten A-Säule
      const sn = [[-0.79, 0.27, 1.02], [-0.835, 0.32, 0.86], [-0.838, 0.42, 0.7], [-0.808, 0.72, 0.575], [-0.782, 1.0, 0.455], [-0.785, 1.1, 0.43]]; trim.tube(sn, [0.045, 0.042, 0.038, 0.036, 0.036, 0.036], 8, BLACK);
      trim.flat(1).loft([[1.08, 0.036, 0.04], [1.11, 0.05, 0.07], [1.2, 0.052, 0.075], [1.225, 0.036, 0.05]].map(([y, a, b]) => [[-a, -b * 0.7], [a, -b * 0.7], [a, b], [-a, b]].map(([x, q]) => [-0.785 + x, y, 0.435 + q])), BLACK); trim.box(-0.755, 0.82, 0.53, 0.08, 0.03, 0.04, BLACK);
      // Dachträger: Rohrrahmen auf Füßen, Latten, vorn eine Kiste und eine Schaufel
      const X = 0.62, a = 0.2, b = -1.62, Y = 1.17; trim.tube([[X, Y, a], [X, Y, b], [-X, Y, b], [-X, Y, a]], 0.017, 6, BLACK, true); trim.tube([[X, Y - 0.05, a - 0.02], [X, Y - 0.05, b + 0.02]], 0.012, 5, BLACK); trim.tube([[-X, Y - 0.05, a - 0.02], [-X, Y - 0.05, b + 0.02]], 0.012, 5, BLACK);
      for (let k = 0; k < 7; k++) trim.box(0, Y - 0.05, lerp(a - 0.12, b + 0.12, k / 6), X * 2, 0.012, 0.06, 0x232423);
      for (const e of SIDES) for (const q of [0.05, -0.7, -1.45]) trim.box(e * (X + 0.05), 1.08, q, 0.035, 0.12, 0.04, BLACK);
      trim.extrude(roundPoly([[-0.4, -1.45], [0.12, -1.45], [0.12, -1.05], [-0.4, -1.05]], 0.03), [], 0.17, 0.012, 0x3c4030, (x, q, d) => [x, Y - 0.044 + d, q]); for (const x of [-0.27, 0]) metal.box(x, Y + 0.09, -1.045, 0.03, 0.04, 0.012, STEEL);
      metal.tube([[0.42, Y - 0.02, -0.1], [0.42, Y - 0.02, -1.0]], 0.014, 5, 0x8a6a45); metal.box(0.42, Y - 0.02, -1.13, 0.19, 0.012, 0.27, STEEL);
    }
  }
  eye(metal, 0, ty, z, small ? 0.03 : 0.034, small ? 0.009 : 0.011, 0xb3502c);                                             // Abschleppöse: Mittelpunkt = Seilanfang der Physik
}

/* Radausschnitt: Superellipse über der Radmitte. up = Mitte über der Radnabe bei ruhendem Auto (m), r = halbe Länge, h = Höhe, p = Kantigkeit. tests/wald.mjs prüft daran, dass kein Rad anstößt */
export const ARCH = { starter: { up: 0.035, r: 0.345, h: 0.345, p: 2 }, fourby: { up: 0.06, r: 0.5, h: 0.49, p: 2.5 } };

/* ---------- Räder ---------- */
/* Karkasse mit bauchiger Flanke. Querschnitt in Anteilen von W und R */
function carcass(b, W, R, seg, hex, groove = 0, bead = R) {
  const half = [[0.4, 0.6], [0.47, 0.625], [0.52, 0.7], [0.535, 0.78], [0.525, 0.86], [0.49, 0.93], [0.44, 0.968]], prof = half.map(([x, r], i) => [x * W, r * (i < 2 ? bead : R)]), T = R;
  if (groove) for (const g of [0.24, 0]) { prof.push([(g + 0.05) * W, T], [(g + 0.03) * W, T - groove], [(g - 0.03) * W, T - groove]); if (g) prof.push([(g - 0.05) * W, T]); }
  else prof.push([0.3 * W, R - 0.006], [0, R]);
  const all = [...prof, ...prof.filter(p => p[0] > 1e-6).reverse().map(([x, r]) => [-x, r])];
  b.lathe('x', [0, 0, 0], all.map(([x, r]) => [r, x]), seg, hex);
}
/* Stollen: Block auf der Lauffläche. u, l = Lage und halbe Länge am Umfang (rad), x0 … x1 quer, r0 … r1 Höhe, skew = Schräglauf */
function lug(b, u, l, x0, x1, r0, r1, skew, hex, drop = 0) {
  const P = (x, r, a) => [x, Math.cos(a) * r, Math.sin(a) * r], ring = (r, k) => [P(x0, r, u - l * k - skew), P(x1, r - drop, u - l * k + skew), P(x1, r - drop, u + l * k + skew), P(x0, r, u + l * k - skew)];
  b.loft([ring(r0, 1.12), ring(r1, 0.92)], hex);
}
/* Reifen je Ausbaustufe: 0 Straße (Längsrillen, feine Querfugen), 0,5 All-Terrain (versetzte Blöcke), 1 Mud-Terrain (grobe Stollen bis auf die Flanke).
   Außen misst jeder genau R wie in der Physik. uv = Meter (Matsch), uv1 = Bild tex.tyre: v 0–0,25 Straße, 0,25–0,5 Gelände, 0,5–1 Flanke */
export function tyreBuild(W, R, tread) {
  const t = new Build(), deep = tread === 1 ? 0.03 : tread > 0 ? 0.017 : 0, RUB = 0x1b1a19, TOP = 0x232221; carcass(t, W, R - deep, tread ? 28 : 36, RUB, tread ? 0 : 0.009, R); t.flat(1);
  if (tread === 1) for (let i = 0; i < 16; i++) for (const e of SIDES) {
    const u = (i + (e > 0 ? 0.5 : 0)) / 16 * Math.PI * 2, long = i % 2 ? 0.06 : 0.1;
    lug(t, u, 0.092, e * W * 0.27, e * W * 0.53, R * 0.92, R - 0.003, 0.035, TOP, 0.012); lug(t, u, 0.08, e * W * (0.5 + 0.045), e * W * 0.45, R * 0.82, R * 0.93, 0, TOP);
    lug(t, u + 0.17, 0.075, e * W * 0.02, e * W * (0.15 + long), R * 0.92, R, 0.055, TOP);
  }
  else if (tread > 0) for (let i = 0; i < 22; i++) for (const e of SIDES) {
    const u = (i + (e > 0 ? 0.5 : 0)) / 22 * Math.PI * 2;
    lug(t, u, 0.1, e * W * 0.3, e * W * 0.5, R * 0.945, R - 0.002, 0.02, TOP, 0.008); lug(t, u + 0.12, 0.095, e * W * 0.045, e * W * 0.26, R * 0.945, R, 0.05, TOP);
  }
  return t;
}
function tyreGeo(THREE, W, R, tread) {
  const t = tyreBuild(W, R, tread), g = t.geo(0.72), P = g.attributes.position.array, uv = g.attributes.uv.array, atlas = new Float32Array(P.length / 3 * 2);
  for (let f = 0; f < P.length; f += 9) {
    let ref = null; const wall = Math.abs(t.nor[f]) > 0.6;
    for (let k = f; k < f + 9; k += 3) {
      const o = k / 3 * 2, r = Math.hypot(P[k + 1], P[k + 2]), q = clamp(P[k] / W * 0.94 + 0.5, 0, 1); let u = Math.atan2(P[k + 2], P[k + 1]) / (2 * Math.PI); if (ref === null) ref = u; else u -= Math.round(u - ref);
      atlas[o] = u * 2; atlas[o + 1] = wall ? 0.51 + 0.48 * clamp((r / R - 0.6) / 0.38, 0, 1) : tread ? 0.27 + 0.21 * q : 0.02 + 0.21 * q;
      if (wall) { uv[o] = P[k + 2]; uv[o + 1] = P[k + 1]; } else { uv[o] = u * 6.283 * R; uv[o + 1] = P[k]; }
    }
  }
  g.setAttribute('uv1', new THREE.BufferAttribute(atlas, 2)); return g;
}
/* Felge, Außenseite zeigt nach +x. alloy = fünf Doppelspeichen, steel = Stahlfelge mit runden Fenstern */
function wheelRim(b, kind, W, R) {
  const alloy = kind === 'alloy', C = alloy ? 0xb3b5b5 : 0xa8a392, D = 0x232220, E = alloy ? 0x8f9191 : 0x8b8676, n = 30, r = R * 0.615, x = W * 0.42, ring = (X, q) => list(n, i => { const a = i / n * Math.PI * 2; return [X, Math.cos(a) * q, Math.sin(a) * q]; });
  // Schüssel: Rand mit Wulst außen, dunkles Bett, innen geschlossen
  b.lathe('x', [0, 0, 0], [[r * 0.9, x - 0.012], [r * 0.93, x + 0.004], [r * 0.975, x + 0.012], [r, x + 0.006], [r, x - 0.02]], n, C);
  const bed = (A, B, hex) => { const c = rgb(hex); for (let i = 0; i < n; i++) { const j = (i + 1) % n, o = [A[0][0] - 9 * (A === B ? 0 : 1), 0, 0]; b.tri(A[i], A[j], B[j], c, [o[0], A[i][1] * 3, A[i][2] * 3]); b.tri(A[i], B[j], B[i], c, [o[0], A[i][1] * 3, A[i][2] * 3]); } };
  bed(ring(x - 0.012, r * 0.9), ring(-W * 0.1, r * 0.86), D); b.disc('x', -W * 0.12, 0, 0, r * 0.88, r * 0.88, 0.02, 18, 0x191817); b.disc('x', -W * 0.05, 0, 0, r * 0.62, r * 0.62, 0.02, 20, 0x5c5a56);   // Bremsscheibe
  b.disc('x', -W * 0.42, 0, 0, r, r, 0.02, 18, D);
  const spoke = (a, w0, w1, r0, r1, xa, xb) => { const c = Math.cos(a), s = Math.sin(a), P = (X, q, d) => [X, c * q - s * d, s * q + c * d], sec = (X, q, w) => [P(X - 0.022, q, -w), P(X - 0.004, q, -w), P(X, q, -w * 0.55), P(X, q, w * 0.55), P(X - 0.004, q, w), P(X - 0.022, q, w)]; b.loft([sec(xa, r0, w0), sec((xa + xb) / 2 + 0.006, (r0 + r1) / 2, (w0 + w1) / 2 * 0.86), sec(xb, r1, w1)], C); };
  if (alloy) {
    for (let k = 0; k < 5; k++) for (const e of SIDES) spoke(k / 5 * Math.PI * 2 + e * 0.13, r * 0.075, r * 0.085, r * 0.22, r * 0.93, x - 0.006, x - 0.004);
    b.disc('x', x - 0.014, 0, 0, r * 0.33, r * 0.27, 0.03, 20, E);
  } else {
    // Scheibe mit acht Fenstern: Stege zwischen innerem und äußerem Ring
    for (let k = 0; k < 8; k++) spoke(k / 8 * Math.PI * 2, r * 0.16, r * 0.2, r * 0.45, r * 0.8, x - 0.024, x - 0.03);
    b.lathe('x', [0, 0, 0], [[r * 0.73, x - 0.05], [r * 0.74, x - 0.024], [r * 0.88, x - 0.02], [r * 0.905, x - 0.045]], n, C); b.lathe('x', [0, 0, 0], [[0, x - 0.012], [r * 0.3, x - 0.012], [r * 0.52, x - 0.018], [r * 0.53, x - 0.05]], n, C);
    b.disc('x', x + 0.008, 0, 0, r * 0.2, r * 0.16, 0.045, 14, 0x3a3936);
  }
  b.disc('x', x + (alloy ? 0.004 : 0.03), 0, 0, r * 0.13, r * 0.1, 0.012, 12, alloy ? 0x2b2c2c : 0x6e6b62);
  for (let k = 0; k < (alloy ? 4 : 6); k++) { const a = (k + 0.5) / (alloy ? 4 : 6) * Math.PI * 2, q = r * (alloy ? 0.2 : 0.38); b.disc('x', x + (alloy ? 0.002 : -0.008), Math.cos(a) * q, Math.sin(a) * q, 0.011, 0.009, 0.014, 6, 0x4b4a47); }
}

/* ---------- Zusammenbau ---------- */
export function makeCar(THREE, scene, key, tex, glossy) {
  const s = CARS[key], small = key === 'starter', grp = new THREE.Group(), P = { paint: new Build(), trim: new Build(), metal: new Build(), lamp: new Build(), glass: new Build() };
  const B = (small ? buildStarter : buildFourby)(s, P), { zf, zr, fb, arch } = B;
  // Auspuff: Topf und Endrohr genau dort, wo der Rauch entsteht (effects.js). Unterboden zwischen den Rädern: genau die Fläche, die aufsitzt
  const [ex, ey, ez] = tailpipe(key), pipe = [[ex, ey, ez], [ex, ey + 0.004, ez + 0.16], [ex, ey + 0.05, ez + 0.3]];
  P.metal.tube(pipe, 0.027, 10, 0x77726a); P.metal.disc('z', ex, ey, ez - 0.001, 0.021, 0.021, 0.004, 10, 0x0c0b0a); P.metal.box(ex * 0.8, fb + 0.1, zr + 0.62, 0.24, 0.12, 0.42, 0x5f5b54);
  P.trim.box(0, fb + 0.09, (zf + zr) / 2, s.track - s.W * 2 - 0.12, 0.18, s.wheelBase + 0.5, LINER);

  /* Klarlack: matterer, leicht metallischer Farbgrund unter einer glatten Klarschicht. Kunststoff ist ein einfaches Material ganz ohne Klarlack. */
  const dirt = new Dirt(), U = dirtUniforms(THREE, tex, [zf, zr, arch.y, arch.r], [fb + 0.06, B.rise]), std = o => new THREE.MeshStandardMaterial({ vertexColors: true, ...o });
  const paint = glossy(dirty(new THREE.MeshPhysicalMaterial({ vertexColors: true, metalness: small ? 0.42 : 0.16, roughness: 0.46, clearcoat: 1, clearcoatRoughness: 0.07 }), U), 1.05);
  const plastic = dirty(std({ roughness: 0.88 }), U), steel = glossy(dirty(std({ roughness: 0.3, metalness: 0.9 }), U), 0.95);
  const light = glossy(dirty(std({ roughness: 0.14, metalness: 0 }), U, null, 'LAMP'), 0.9);
  const pane = glossy(dirty(std({ roughness: 0.04, metalness: 0.55, opacity: 0.34, transparent: true, depthWrite: false }), U, null, 'GLASS'), 1.15);
  const part = (geo, mat, cast = true) => { const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = true; grp.add(m); return m; };
  part(P.paint.geo(0.8), paint); part(P.lamp.geo(0.8), light, false); const win = part(P.glass.geo(0.9), pane, false); win.renderOrder = 2; scene.add(grp);
  const body = part(undefined, plastic), bright = part(undefined, steel, false), kits = new Map(), base = {};
  /* Anbauteile stecken mit in den beiden Geometrien für Kunststoff und Metall: kein zusätzlicher Draw Call */
  const copy = b => { const n = new Build(); for (const k of ['pos', 'nor', 'col', 'uv']) n[k] = b[k].slice(); return n; };
  for (const k of ['trim', 'metal']) base[k] = P[k];
  const setKit = (strong, lifted) => {
    const id = (strong ? 1 : 0) + (lifted ? 2 : 0); if (!kits.has(id)) { const K = { trim: copy(base.trim), metal: copy(base.metal) }; buildKit(key, s, B, K, strong, lifted); kits.set(id, [K.trim.geo(0.8), K.metal.geo(0.7)]); }
    [body.geometry, bright.geometry] = kits.get(id);
  };

  const tyres = new Map(), W = s.W, R = s.R, rb = new Build(); wheelRim(rb, small ? 'alloy' : 'steel', W, R);
  const rg = rb.geo(0.8), wheels = [];
  for (let i = 0; i < 4; i++) {
    const g = new THREE.Group(), spin = new THREE.Group(), own = { smear: { value: 0 }, wheelR: { value: R } };
    const rubber = dirty(std({ roughness: 1, bumpMap: tex.tyre.detail, bumpScale: 0.012, roughnessMap: tex.tyre.detail }), U, own), alloy = glossy(dirty(std({ roughness: 0.34, metalness: 0.8 }), U, own), 0.95);
    const a = new THREE.Mesh(undefined, rubber), r = new THREE.Mesh(rg, alloy); if (i % 2) r.rotation.y = Math.PI;          // rechts zeigt die Außenseite nach −x
    a.castShadow = a.receiveShadow = r.receiveShadow = true; spin.add(a, r); g.add(spin); g.rotation.order = 'YXZ'; grp.add(g); wheels.push({ g, spin, tyre: a, smear: own.smear });
  }
  const setTyre = tread => { if (!tyres.has(tread)) tyres.set(tread, tyreGeo(THREE, W, R, tread)); for (const w of wheels) w.tyre.geometry = tyres.get(tread); };
  setTyre(s.tread); setKit(true, true);
  // Achsrohre: zeigen die Verschränkung
  const axles = [0, 1].map(i => {
    const d = new Build().disc('x', 0, 0, 0, small ? 0.03 : 0.045, small ? 0.03 : 0.045, s.track - s.W, 10, 0x2f2e2b);
    if (!small) { const c = i ? 0 : 0.2; d.flat(1).loft([-0.17, -0.12, -0.05, 0.05, 0.12, 0.17].map((x, k) => { const r = [0.05, 0.1, 0.135, 0.135, 0.1, 0.05][k]; return list(12, n => { const a = n / 12 * Math.PI * 2; return [c + x, Math.cos(a) * r, Math.sin(a) * r]; }); }), 0x2f2e2b); }
    const a = new THREE.Mesh(d.geo(0.7), plastic); grp.add(a); return a;
  });
  /* Niedrige Stufe: ohne eigenen Klarlack-Durchgang, dafür ein glatterer Grundlack */
  const setLevel = low => { paint.clearcoat = low ? 0 : 1; paint.roughness = low ? 0.24 : 0.46; paint.needsUpdate = true; };
  return { grp, wheels, axles, setTyre, setKit, setLevel, dirt, U, spec: null };
}

/* ---------- Holzanhänger: Stahlrahmen mit Rungen, Deichsel, Schutzblechen und Stämmen ----------
   Das Modell steht in eigenen Koordinaten: z = 0 ist der Kugelkopf und läuft nach hinten ins Minus, y = Höhe über dem Boden im Ruhestand.
   Maße der Achse, Räder und Kupplung kommen aus TRAILER. bark und cut sind die Materialien von Holzstapel und Wald. */
const FRAME = 0x2b2d2c, RAIL = 0x232524, STRAP = 0xc0631a, BED = 0.535, BUNKS = [-1.3, -2.15, -2.9];
/* Lage der Stämme [x, y, Radius]: Reihen übereinander, jede liegt in den Lücken der unteren */
function stack(logs) {
  const [rows, r, gap] = logs > 6 ? [[5, 4, 3], 0.114, 0.229] : [[4, 2], 0.098, 0.262], up = Math.sqrt(4 * r * r - gap * gap / 4), out = [];
  rows.forEach((n, k) => { for (let i = 0; i < n; i++) out.push([(i - (n - 1) / 2) * gap, BED + r + k * up, r * (0.95 + 0.05 * Math.sin(i * 5 + k * 3))]); });
  return { logs: out, rows, r, gap, up };
}
/* Fester Teil in vier Baugruppen. Gurte liegen über der jeweiligen Ladung */
function buildFrame(P, cargo) {
  const { steel, bright, lamp } = P, H = TRAILER.coupler, A = -TRAILER.axle, X = TRAILER.track / 2;
  // Deichsel: Mittelrohr mit Kupplungsmaul über der Kugel, zwei schräge Streben zu den Längsträgern
  steel.box(0, 0.43, -0.76, 0.075, 0.08, 1.12, FRAME); for (const e of SIDES) steel.tube([[e * 0.045, 0.43, -0.34], [e * 0.41, 0.42, -1.02], [e * 0.42, 0.42, -1.2]], 0.036, 6, FRAME);
  bright.flat(2).loft([[0.055, 0.034, 0.035], [0.02, 0.05, 0.048], [-0.06, 0.05, 0.046], [-0.12, 0.036, 0.038], [-0.23, 0.036, 0.036]].map(([z, w, h]) => [[-w, -h * 0.5], [w, -h * 0.5], [w, h * 0.5], [w * 0.55, h], [-w * 0.55, h], [-w, h * 0.5]].map(([x, y]) => [x, H + 0.022 + y, z])), 0x8c8b86);
  bright.tube([[0, H + 0.06, -0.05], [0, H + 0.115, -0.12], [0, H + 0.12, -0.21]], 0.012, 6, STEEL);                          // Griff der Kupplung
  steel.tube([[0.03, H, -0.2], [0.07, H - 0.08, -0.06], [0.05, H - 0.05, 0.05]], 0.006, 4, BLACK);                            // Abreißseil
  steel.tube([[-0.035, H + 0.05, -0.32], [-0.06, H + 0.02, -0.14], [-0.09, H - 0.02, 0.0], [-0.12, H - 0.0, 0.14]], 0.008, 5, BLACK);   // Lichtkabel
  // Stützrad, hochgekurbelt
  bright.tube([[0.14, 0.33, -0.62], [0.14, 0.86, -0.62]], 0.022, 8, STEEL); steel.box(0.09, 0.45, -0.62, 0.1, 0.07, 0.07, FRAME); bright.tube([[0.14, 0.86, -0.62], [0.14, 0.89, -0.62], [0.14, 0.89, -0.53]], 0.008, 5, STEEL); steel.disc('x', 0.14, 0.3, -0.64, 0.075, 0.075, 0.045, 14, BLACK);
  // Längs- und Querträger, Rungenbänke mit Rungen
  for (const e of SIDES) { steel.box(e * 0.42, 0.42, -2.05, 0.06, 0.09, 2.06, FRAME); steel.box(e * 0.42, 0.42, -1.015, 0.066, 0.096, 0.012, BLACK); }
  for (const z of [-1.06, -1.72, -2.52, -3.05]) steel.box(0, 0.42, z, 0.8, 0.06, 0.05, RAIL);
  for (const z of BUNKS) {
    steel.box(0, 0.5, z, 1.26, 0.07, 0.08, FRAME);
    for (const e of SIDES) { steel.box(e * 0.608, 0.55, z, 0.066, 0.17, 0.1, RAIL); steel.disc('y', e * 0.608, 0.83, z, 0.026, 0.024, 0.68, 8, FRAME); bright.disc('y', e * 0.608, 1.172, z, 0.029, 0.022, 0.014, 8, 0xb9b8b2); bright.disc('z', e * 0.608, 0.57, z + 0.056, 0.012, 0.012, 0.016, 6, STEEL); }
  }
  // Stirngitter schützt das Auto
  steel.tube([[0.56, 0.47, -1.03], [0.56, 1.13, -1.03], [-0.56, 1.13, -1.03], [-0.56, 0.47, -1.03]], 0.024, 7, FRAME); for (const y of [0.68, 0.9]) steel.tube([[0.56, y, -1.03], [-0.56, y, -1.03]], 0.013, 5, RAIL); for (const x of [-0.28, 0, 0.28]) steel.tube([[x, 0.47, -1.03], [x, 1.13, -1.03]], 0.011, 5, RAIL);
  // Schutzbleche: gewölbtes Band über dem Rad mit gebördeltem Rand, zwei Streben zum Rahmen
  const arc = list(13, i => lerp(0.12, 0.95, i / 12) * Math.PI), Y = 0.375, R0 = 0.44;
  for (const e of SIDES) {
    steel.flat(1).loft(arc.map(a => [[-0.115, -0.02], [-0.115, 0.006], [-0.06, 0.014], [0.06, 0.014], [0.125, 0.004], [0.13, -0.028], [0.12, -0.028], [0.115, -0.004], [0.05, 0.004], [-0.05, 0.004]].map(([x, d]) => [e * (X + x), Y + Math.sin(a) * (R0 + d), A + Math.cos(a) * (R0 + d)])), 0x303231);
    for (const z of [0.27, -0.27]) steel.tube([[e * 0.43, 0.44, A + z], [e * 0.6, 0.6, A + z * 1.02], [e * 0.72, Y + Math.sqrt(R0 * R0 - z * z) - 0.012, A + z]], 0.013, 5, RAIL);
    steel.box(e * X, 0.29, A - 0.435, 0.2, 0.24, 0.01, BLACK);                                                              // Schmutzlappen
    steel.flat(2).loft([[0.36, 0.035], [0.12, 0], [-0.12, 0], [-0.36, 0.035]].map(([z, y]) => [-0.022, 0.022].flatMap((q, k) => [[e * (0.47 + (k ? 0.025 : -0.025)), 0.335 + y - 0.02, A + z], [e * (0.47 + (k ? 0.025 : -0.025)), 0.335 + y + 0.02, A + z]]).sort((p, q) => p[0] === q[0] ? 0 : 1).map((p, i, l) => l[[0, 1, 3, 2][i]])), RAIL);   // Blattfeder
    // Rücklichter, Dreieckrückstrahler, weiße Rückstrahler vorn, gelbe an der Seite
    steel.box(e * 0.62, 0.43, -3.1, 0.25, 0.125, 0.04, BLACK); lamp.box(e * 0.665, 0.43, -3.125, 0.1, 0.09, 0.016, RED); lamp.box(e * 0.572, 0.455, -3.125, 0.07, 0.042, 0.016, AMBER); lamp.box(e * 0.572, 0.406, -3.125, 0.07, 0.036, 0.016, 0x8d8a84);
    lamp.flat(2).loft([-3.095, -3.11].map(z => [[e * 0.35 + 0.07, 0.37, z], [e * 0.35 - 0.07, 0.37, z], [e * 0.35, 0.49, z]]), 0xb0140c);
    lamp.box(e * 0.54, 0.5, -1.0, 0.055, 0.035, 0.012, 0xb8b4aa); for (const z of [-1.5, -2.7]) lamp.box(e * 0.455, 0.43, z, 0.012, 0.035, 0.08, AMBER);
  }
  steel.box(0, 0.42, -3.09, 1.44, 0.045, 0.03, RAIL); plate(steel, 0, 0.32, -3.1, -1, 0.34, 0.1);
  // Spanngurte: folgen den äußeren Stämmen, Ratsche links
  const s = stack(CARGO[cargo].logs), top = s.rows.length - 1, half = k => (s.rows[k] - 1) / 2 * s.gap, y = k => BED + s.r + k * s.up, q = s.r + 0.006;
  for (const z of [-1.62, -2.56]) {
    const path = [[0.5, 0.47], [half(0) + q * 0.95, y(0)]]; for (let k = 1; k <= top; k++) path.push([half(k) + q * 0.92, y(k) + q * 0.4]); path.push([half(top) + q * 0.35, y(top) + q * 0.94]);
    const full = [...path, ...path.map(([x, h]) => [-x, h]).reverse()]; steel.flat(0).loft(full.map(([x, h]) => [[x, h, z - 0.024], [x, h, z + 0.024], [x + Math.sign(x) * 0.005, h + 0.005, z + 0.024], [x + Math.sign(x) * 0.005, h + 0.005, z - 0.024]]), STRAP);
    bright.box(half(0) + q + 0.012, y(0) - 0.01, z, 0.03, 0.1, 0.066, STEEL);
  }
}
/* Stämme: leicht krumm, jeder anders lang, Stirnseiten mit Jahresringen */
function buildLogs(cargo) {
  const bark = new Build(SCALE.bark), cut = new Build(), turn = p => [-p[2], p[1], p[0]];
  stack(CARGO[cargo].logs).logs.forEach(([x, y, r], n) => {
    const b = new Build(SCALE.bark), c = new Build(), seg = 11, l = 1.02 + 0.035 * Math.sin(n * 4.3), mid = -2.12 + 0.03 * Math.sin(n * 7.1), bow = 0.006 * Math.sin(n * 2.7), at = [-1, -0.45, 0.1, 0.55, 1];
    // entlang x gebaut (daran richten sich Rinde und cutFace aus), dann nach z gedreht
    b.round('x', y, -x, 1).loft(at.map(t => list(seg, i => { const a = i / seg * Math.PI * 2, k = r * (1 - 0.035 * t); return [mid + t * l, y + bow * (1 - t * t) + Math.cos(a) * k, -x + Math.sin(a) * k]; })), [0x6b5644, 0x5f4d3d, 0x75604c, 0x665646][n * 3 % 4]);
    for (const e of SIDES) cutFace(c, 'x', mid + e * (l + 0.001), y, -x, r * (1 - 0.035 * e) * 0.975, seg, e, n % 3 ? 0xb0946c : 0xc4a67a);
    bark.add(b, turn); cut.add(c, turn);
  });
  return { bark, cut };
}
export function makeTrailer(THREE, scene, tex, glossy, mats) {
  const S = TRAILER, grp = new THREE.Group(), inner = new THREE.Group(), dirt = new Dirt(), U = dirtUniforms(THREE, tex, [-S.axle, -S.axle, 0.36, 0.42], [0.36, 0.62]), std = o => new THREE.MeshStandardMaterial({ vertexColors: true, ...o });
  const steel = glossy(dirty(std({ roughness: 0.66, metalness: 0.45 }), U), 0.7), shiny = glossy(dirty(std({ roughness: 0.36, metalness: 0.85 }), U), 0.9), light = glossy(dirty(std({ roughness: 0.16, metalness: 0 }), U, null, 'LAMP'), 0.9);
  const part = (mat, cast) => { const m = new THREE.Mesh(undefined, mat); m.castShadow = cast; m.receiveShadow = true; inner.add(m); return m; };
  const body = part(steel, true), bright = part(shiny, false), lamps = part(light, false), logs = part(mats.bark, true), ends = part(mats.cut, false), sets = new Map();
  grp.add(inner); grp.visible = false; scene.add(grp);
  const load = key => {                                      // beide Ladungen entstehen beim ersten Mal und bleiben
    if (!sets.has(key)) { const P = { steel: new Build(), bright: new Build(), lamp: new Build() }, L = buildLogs(key); buildFrame(P, key); sets.set(key, [P.steel.geo(0.75), P.bright.geo(0.75), P.lamp.geo(0.8), L.bark.geo(0.5), L.cut.geo()]); }
    [body.geometry, bright.geometry, lamps.geometry, logs.geometry, ends.geometry] = sets.get(key); inner.position.set(0, -CARGO[key].comH, S.com);
  };
  load('heavy'); load('light');
  const rb = new Build(); wheelRim(rb, 'steel', S.W, S.R); const tyre = tyreGeo(THREE, S.W, S.R, 0.5), rim = rb.geo(0.8);
  const wheels = SIDES.map(e => {
    const spin = new THREE.Group(), own = { smear: { value: 0 }, wheelR: { value: S.R } }, a = new THREE.Mesh(tyre, dirty(std({ roughness: 1, bumpMap: tex.tyre.detail, bumpScale: 0.012, roughnessMap: tex.tyre.detail }), U, own)), r = new THREE.Mesh(rim, glossy(dirty(std({ roughness: 0.5, metalness: 0.6 }), U, own), 0.8));
    if (e < 0) r.rotation.y = Math.PI; a.castShadow = a.receiveShadow = r.receiveShadow = true; spin.add(a, r); grp.add(spin); return { spin, smear: own.smear };
  });
  // Gekröpfte Achse: zwischen den Rädern hoch, damit sie über dem Mittelsteg des Hohlwegs bleibt
  const X = S.track / 2, ab = new Build(), axle = new THREE.Mesh(ab.tube([[X, 0, 0], [0.6, 0, 0], [0.5, 0.075, 0], [-0.5, 0.075, 0], [-0.6, 0, 0], [-X, 0, 0]], 0.032, 8, RAIL).geo(0.7), steel); axle.castShadow = true; grp.add(axle);
  // Kugelkopf am Auto: je Auto ein eigener Träger, nur mit Anhänger zu sehen
  const balls = {}; for (const key in S.hitch) {
    const [y, back] = S.hitch[key], s = CARS[key], z = -s.wheelBase * s.frontShare - back, b = new Build(), g = new THREE.Mesh(undefined, shiny);
    b.box(0, y - 0.075, z + 0.19, 0.07, 0.04, 0.42, 0x3b3b39).disc('y', 0, y - 0.04, z, 0.026, 0.018, 0.05, 10, STEEL); b.flat(1).loft([[-0.024, 0.012], [-0.017, 0.02], [0, 0.026], [0.017, 0.02], [0.025, 0.006]].map(([d, r]) => list(10, i => { const a = i / 10 * Math.PI * 2; return [Math.cos(a) * r, y + d, z + Math.sin(a) * r]; })), CHROME);
    g.geometry = b.geo(0.7); g.visible = false; g.receiveShadow = true; scene.add(g); balls[key] = g;
  }
  const shade = contact(THREE, scene, tex.axle.detail);
  /* Der Dreck rechnet je Rad in der Reihenfolge des Autos, beide Achsplätze zeigen auf dieselben zwei Räder */
  const seen = { spec: S, speed: 0, wheels: [null, null, null, null] }; let key = '';
  return {
    grp, dirt, U, contact: shade.mesh,
    draw(car, dt) {
      const t = car.trailer, on = t.on; grp.visible = shade.mesh.visible = on; for (const k in balls) balls[k].visible = on && k === car.key; if (!on) return;
      if (key !== t.key) { key = t.key; load(key); }
      const ball = balls[car.key]; ball.position.set(car.p[0], car.p[1], car.p[2]); ball.quaternion.set(car.q[0], car.q[1], car.q[2], car.q[3]);
      grp.position.set(t.p[0], t.p[1], t.p[2]); grp.quaternion.set(t.q[0], t.q[1], t.q[2], t.q[3]);
      seen.speed = t.speed; for (let n = 0; n < 4; n++) seen.wheels[n] = t.wheels[n & 1];
      dirt.step(seen, dt);
      for (let n = 0; n < 2; n++) { const w = car.wheels[n + 2]; if (w.spray > 0) { const f = Math.min(1, dt * 0.012 * Math.min(w.spray, 4)); dirt.body[n] += (1 - dirt.body[n]) * f; dirt.body[n + 2] += (1 - dirt.body[n + 2]) * f; } }   // Hinterräder werfen dem Anhänger Matsch entgegen
      U.fling.value.set(dirt.body[0], dirt.body[1], dirt.body[2], dirt.body[3]); U.fresh.value = dirt.fresh;
      for (let n = 0; n < 2; n++) { const w = t.wheels[n], V = wheels[n]; V.spin.position.set(w.ax, w.ay - w.len, w.az); V.spin.rotation.x = w.rot; V.smear.value = dirt.tyre[n]; }
      const l = t.wheels[0], r = t.wheels[1]; axle.position.set(0, l.ay - (l.len + r.len) / 2, l.az); axle.rotation.z = Math.atan2(r.len - l.len, S.track);
      shade(car, t.m, t.p, 1.95, 3.9, S.com - 1.75, t.comH);
    }
  };
}

/* ---------- Kontaktschatten: weiche dunkle Fläche, die sich unter dem Auto an den Boden schmiegt ----------
   Das Bild zeigt den Wagenboden und vier satte Flecken an den Reifen. Beide Autos haben Spur und Radstand
   fast im gleichen Verhältnis zu ihrer Größe, ein Bild passt deshalb für beide. Der Anhänger hat ein eigenes (axle). */
export function makeContact(THREE, scene, tex) {
  const shade = contact(THREE, scene, tex.contact.detail);
  return car => { const s = car.spec; shade(car, car.m, car.p, s.size[0] + 0.7, s.size[1] + 0.7, s.wheelBase * (0.5 - s.frontShare), s.comH); };
}
/* w, l = Größe der Fläche, mid = Versatz ihrer Mitte vor den Schwerpunkt, comH = Höhe des Schwerpunkts */
function contact(THREE, scene, map) {
  const NX = 7, NZ = 11, pos = new Float32Array(NX * NZ * 3), uv = new Float32Array(NX * NZ * 2), idx = [], geo = new THREE.BufferGeometry(), attr = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) { const k = j * NX + i; uv[k * 2] = i / (NX - 1); uv[k * 2 + 1] = j / (NZ - 1); if (i < NX - 1 && j < NZ - 1) idx.push(k, k + NX, k + 1, k + 1, k + NX, k + NX + 1); }
  geo.setAttribute('position', attr); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); geo.setIndex(idx);
  const mat = new THREE.MeshBasicMaterial({ color: 0x0b0805, alphaMap: map, transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6, side: THREE.DoubleSide });
  const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; scene.add(m);
  function shade(car, M, p, w, l, mid, comH) {
    const hx = Math.sqrt(M[0] * M[0] + M[6] * M[6]) || 1, hz = Math.sqrt(M[2] * M[2] + M[8] * M[8]) || 1;
    let gap = 0;
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
      const k = (j * NX + i) * 3, a = (i / (NX - 1) - 0.5) * w, b = (j / (NZ - 1) - 0.5) * l + mid, x = p[0] + M[0] / hx * a + M[2] / hz * b, z = p[2] + M[6] / hx * a + M[8] / hz * b, y = car.surface(x, z);
      pos[k] = x; pos[k + 1] = y + 0.02; pos[k + 2] = z; if (i === 3) gap += (p[1] + M[5] / hz * b - comH - y) / NZ;
    }
    attr.needsUpdate = true; mat.opacity = 0.68 * (1 - smooth(0.05, 0.8, gap));                                    // hebt das Auto ab, verblasst der Schatten
  }
  shade.mesh = m; return shade;
}

/* ---------- Fahrzeugmodell und Anhänger an den Physikzustand angleichen ---------- */
export function drawCar({ models, shade, trailer }, car, dt) {
  const M = models[car.key], s = car.spec, U = M.U, D = M.dirt, p = car.p, q = car.q;
  if (M.spec !== s) { M.spec = s; M.setKit(car.winchSpec.pull >= WINCH.pull, s.clear >= CARS[car.key].clear); }              // nur nach einem Umbau in der Garage
  M.grp.position.set(p[0], p[1], p[2]); M.grp.quaternion.set(q[0], q[1], q[2], q[3]);
  D.step(car, dt); U.fling.value.set(D.body[0], D.body[1], D.body[2], D.body[3]); U.fresh.value = D.fresh;
  for (let i = 0; i < 4; i++) {
    const w = car.wheels[i], V = M.wheels[i]; V.g.position.set(w.ax, w.ay - w.len, w.az); V.g.rotation.y = w.steer; V.spin.rotation.x = w.rot % (Math.PI * 2);
    V.smear.value = Math.max(w.clog * 0.9, D.tyre[i]);     // zugeschmiertes Profil aus der Physik ist immer auch zu sehen
  }
  for (let a = 0; a < 2; a++) {
    const l = car.wheels[a * 2], r = car.wheels[a * 2 + 1], yl = l.ay - l.len, yr = r.ay - r.len;
    M.axles[a].position.set(0, (yl + yr) / 2, l.az); M.axles[a].rotation.z = Math.atan2(yl - yr, s.track);
  }
  shade(car); trailer.draw(car, dt);
}
