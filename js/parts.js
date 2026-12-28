/* =====================================================================
   Bauteile, die alle Fahrzeugmodelle teilen: Radhaus, Außenhaut, Fugen, Stoßfänger, Ösen, Sitze, Reifen und Felgen.
   Zusammengesetzt werden sie in vehicles.js und ural.js.
   ===================================================================== */
import { clamp, lerp, rgb } from './config.js';
import { Build } from './geo.js';

export const PLASTIC = 0x272827, BLACK = 0x141514, CABIN = 0x1d1e20, SEAT = 0x2c2b2a, LINER = 0x0f0f0e, CHROME = 0xc9cac8, STEEL = 0x7d7c78, WARM = 0xffd9a0, REFLECT = 0xa8987e, RED = 0xa3140c, AMBER = 0xc85a0c, PLATE = 0xd8d6cc;
export const SIDES = [1, -1];                                       // links, rechts
export const list = (n, f) => Array.from({ length: n }, (_, i) => f(i));

/* ---------- Radhaus ----------
   Bogen als Superellipse um (zc, yc): p = 2 ist ein Kreis, größer wird eckiger. Unten läuft er senkrecht bis zum Schweller aus. */
export function archPath(a, n, drop) {
  const pts = [[1, -drop / a.h, 1, 0]];
  for (let i = 0; i <= n; i++) { const t = i / n * Math.PI, c = Math.cos(t), s = Math.sin(t), q = 2 / a.p; pts.push([Math.sign(c) * Math.abs(c) ** q, s ** q, c, s]); }
  pts.push([-1, -drop / a.h, -1, 0]);
  return pts.map(([u, v, nz, ny]) => ({ z: a.z + u * a.r, y: a.y + v * a.h, nz, ny }));
}
export const archTop = (a, z) => { const t = Math.abs(z - a.z) / a.r; return t < 1 ? a.y + a.h * (1 - t ** a.p) ** (1 / a.p) : null; };
/* Kotflügelverbreiterung: Querschnitt prof = [x, Abstand vom Bogen], entlang des Bogens gezogen */
export function flare(b, e, a, prof, drop, hex, n = 16) {
  b.flat(1).loft(archPath(a, n, drop).map(q => prof.map(([x, d]) => [e * x, q.y + q.ny * d, q.z + q.nz * d])), hex);
}
/* Dunkle Innenverkleidung: Schale über dem Rad und Wand dahinter */
export function wheelhouse(b, a, x0, x1, drop) {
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
export function skin(b, o, hex) {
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
export function seam(b, side, e, pts, w = 0.004, hex = BLACK, lift = 0.002) {
  const col = rgb(hex); b.flat(1);
  for (let i = 0; i + 1 < pts.length; i++) {
    const [z0, y0] = pts[i], [z1, y1] = pts[i + 1], l = Math.hypot(z1 - z0, y1 - y0) || 1, nz = (y1 - y0) / l * w, ny = -(z1 - z0) / l * w, n = Math.max(1, Math.round(l / 0.12));
    const P = (t, s) => { const z = lerp(z0, z1, t) + nz * s, y = lerp(y0, y1, t) + ny * s; return [e * (side(z, y) + lift), y, z]; };
    for (let k = 0; k < n; k++) { const a = P(k / n, -1), c = P(k / n, 1), d = P((k + 1) / n, 1), f = P((k + 1) / n, -1); b.tri(a, c, d, col, [0, y0, z0]); b.tri(a, d, f, col, [0, y0, z0]); }
  }
}
/* Leiste, die der Flanke folgt: Stoßleiste, Schweller */
export function strip(b, side, e, z0, z1, y, h, d, hex) {
  b.flat(2).loft([0, 0.03, 0.25, 0.5, 0.75, 0.97, 1].map((t, i, l) => { const z = lerp(z0, z1, t), x = side(z, y), k = i && i < l.length - 1 ? 1 : 0.35; return [[x - 0.01, -h], [x + d * 0.7 * k, -h * 0.9], [x + d * k, -h * 0.4], [x + d * k, h * 0.4], [x + d * 0.7 * k, h * 0.9], [x - 0.01, h]].map(([a, q]) => [e * a, y + q, z]); }), hex);
}
/* Stoßfänger: Querschnitt [y, vor], quer über das Auto gezogen und an den Ecken herumgeführt. dir = 1 vorn, −1 hinten */
export function bumper(b, dir, w, z, wrap, r, prof, hex) {
  const path = []; path.push([w, z - dir * wrap, 1, 0]); for (let i = 0; i <= 5; i++) { const a = i / 5 * Math.PI / 2; path.push([w - r + r * Math.cos(a), z - dir * (r - r * Math.sin(a)), Math.cos(a), Math.sin(a)]); }
  const all = [...path, ...path.map(([x, q, nx, nz]) => [-x, q, -nx, nz]).reverse()];
  b.flat(0).loft(all.map(([x, q, nx, nz]) => prof.map(([y, d]) => [x + nx * d, y, q + dir * nz * d])), hex);
}
/* Öse: Ring mit Mittelpunkt genau am Abschlepppunkt, Ebene längs zum Auto */
export const eye = (b, x, y, z, R, r, hex) => b.tube(list(12, i => { const a = i / 12 * Math.PI * 2; return [x, y + Math.cos(a) * R, z + Math.sin(a) * R]; }), r, 6, hex, true);
/* Kennzeichen mit blauem Streifen und angedeuteter Schrift. dir = Blickrichtung */
export function plate(b, x, y, z, dir, w = 0.44, h = 0.1) {
  b.box(x, y, z, w, h, 0.012, PLATE); b.box(x - dir * (w / 2 - 0.018), y, z + dir * 0.002, 0.03, h - 0.012, 0.012, 0x1f3f8f);
  [-0.15, -0.105, -0.04, 0.005, 0.07, 0.115, 0.155].forEach(k => b.box(x + dir * k * w / 0.44, y, z + dir * 0.002, 0.026, h * 0.58, 0.012, BLACK));
}
/* Vordersitz: Kissen, geneigte Lehne, Kopfstütze */
export function seat(b, x, y, z, w = 0.42) {
  const back = (t, d) => [y + 0.1 + t * 0.5, z - 0.2 - t * 0.13 + d];
  b.flat(1).loft([[0, 1], [0.6, 1], [0.92, 0.82], [1, 0.6]].map(([t, k]) => { const [q, r] = back(t, 0); return [[-w / 2 * k, 0], [-w / 2 * k + 0.05, 0.05], [w / 2 * k - 0.05, 0.05], [w / 2 * k, 0], [w / 2 * k, -0.07], [-w / 2 * k, -0.07]].map(([a, c]) => [x + a, q, r + c]); }), SEAT);
  const [q, r] = back(1.24, 0); b.box(x, q, r - 0.02, 0.25, 0.15, 0.08, SEAT, 0, 0.8); b.box(x, y + 0.05, z, w, 0.14, 0.44, SEAT);
}
export function steering(b, x, y, z, r) {
  const P = (a, q) => [x + Math.cos(a) * q, y + Math.sin(a) * q * 0.85, z + Math.sin(a) * q * 0.52];
  b.tube(list(14, i => P(i / 14 * Math.PI * 2, r)), 0.013, 5, BLACK, true); for (const a of [0.2, Math.PI - 0.2, -Math.PI / 2]) b.tube([P(a, 0.02), P(a, r)], 0.012, 4, BLACK); b.disc('z', x, y, z + 0.02, 0.05, 0.05, 0.05, 8, BLACK);
}
/* Rundes Rollenfenster, durch das das Seil läuft */
export function fairlead(metal, y, z, w = 0.2, h = 0.07) {
  for (const s of SIDES) { metal.disc('x', 0, y + s * h / 2, z, 0.013, 0.013, w, 8, CHROME); metal.disc('y', s * w / 2, y, z + 0.004, 0.013, 0.013, h + 0.03, 8, CHROME); metal.box(s * (w / 2 + 0.028), y, z - 0.012, 0.03, h + 0.07, 0.03, STEEL); }
}

/* ---------- Räder ---------- */
/* Karkasse mit bauchiger Flanke. Querschnitt in Anteilen von W und R */
export function carcass(b, W, R, seg, hex, groove = 0, bead = R) {
  const half = [[0.4, 0.6], [0.47, 0.625], [0.52, 0.7], [0.535, 0.78], [0.525, 0.86], [0.49, 0.93], [0.44, 0.968]], prof = half.map(([x, r], i) => [x * W, r * (i < 2 ? bead : R)]), T = R;
  if (groove) for (const g of [0.24, 0]) { prof.push([(g + 0.05) * W, T], [(g + 0.03) * W, T - groove], [(g - 0.03) * W, T - groove]); if (g) prof.push([(g - 0.05) * W, T]); }
  else prof.push([0.3 * W, R - 0.006], [0, R]);
  const all = [...prof, ...prof.filter(p => p[0] > 1e-6).reverse().map(([x, r]) => [-x, r])];
  b.lathe('x', [0, 0, 0], all.map(([x, r]) => [r, x]), seg, hex);
}
/* Stollen: Block auf der Lauffläche. u, l = Lage und halbe Länge am Umfang (rad), x0 … x1 quer, r0 … r1 Höhe, skew = Schräglauf */
export function lug(b, u, l, x0, x1, r0, r1, skew, hex, drop = 0) {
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
export function tyreGeo(THREE, W, R, tread) {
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
/* Lastwagenfelge: tiefe Schüssel mit Sprengring, Radmuttern und weit vorstehender Nabe */
function truckRim(b, W, R) {
  const n = 28, r = R * 0.615, x = W * 0.42, C = 0x3f4729, D = 0x31371f;
  b.lathe('x', [0, 0, 0], [[r * 0.86, x - 0.03], [r * 0.90, x - 0.004], [r * 0.95, x + 0.012], [r, x + 0.004], [r, x - 0.03]], n, C); b.lathe('x', [0, 0, 0], [[r * 0.62, x - 0.14], [r * 0.80, x - 0.12], [r * 0.86, x - 0.03]], n, D);
  b.lathe('x', [0, 0, 0], [[0, x - 0.10], [r * 0.44, x - 0.10], [r * 0.58, x - 0.115], [r * 0.62, x - 0.14]], n, C); b.disc('x', -W * 0.42, 0, 0, r, r, 0.02, 18, 0x191817);
  for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2, q = r * 0.71; b.disc('x', x - 0.123, Math.cos(a) * q, Math.sin(a) * q, 0.034, 0.034, 0.02, 10, 0x0f0f0e); }
  b.disc('x', x - 0.075, 0, 0, r * 0.34, r * 0.32, 0.06, 18, C); b.disc('x', x - 0.02, 0, 0, r * 0.25, r * 0.20, 0.09, 16, D); b.disc('x', x + 0.03, 0, 0, r * 0.11, r * 0.09, 0.02, 10, 0x6e6b62);
  for (let k = 0; k < 10; k++) { const a = (k + 0.5) / 10 * Math.PI * 2, q = r * 0.42; b.disc('x', x - 0.088, Math.cos(a) * q, Math.sin(a) * q, 0.015, 0.012, 0.03, 6, 0x77746c); }
}
/* Felge, Außenseite zeigt nach +x. alloy = fünf Doppelspeichen, steel = Stahlfelge mit runden Fenstern, truck = Lastwagen */
export function wheelRim(b, kind, W, R) {
  if (kind === 'truck') return truckRim(b, W, R);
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
