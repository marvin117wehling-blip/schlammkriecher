/* =====================================================================
   Geometrie-Baukasten: sammelt viele kleine Körper in EINE Geometrie (wenige Draw Calls).
   Gemeinsam genutzt von world.js, forest.js und vehicles.js. Rechnet in einfachen Feldern,
   erst geo() und extrude() brauchen Three.js (setThree, sobald es geladen ist).
   ===================================================================== */
import { rgb } from './config.js';

let THREE;
export const setThree = t => { THREE = t; };

const AXIS = { x: 0, y: 1, z: 2 };
/* Jede Fläche bekommt gleich Texturkoordinaten in Metern × scale: Kastenprojektion oder, nach round(), um einen Zylinder gewickelt.
   grain = Achse, entlang der die Maserung (v) läuft. */
export class Build {
  constructor(scale = 1) { this.pos = []; this.nor = []; this.col = []; this.uv = []; this.scale = scale; this.grain = 1; this.wrap = null; }
  /* Um Achse axis durch (cx, cz) wickeln, n Wiederholungen je Umfang */
  round(axis, a, b, n) { this.wrap = { g: AXIS[axis], a, b, n }; this.grain = AXIS[axis]; return this; }
  flat(grain = 1) { this.wrap = null; this.grain = grain; return this; }
  _uv(ps, n) {
    const g = this.grain, w = this.wrap, k = this.scale, ax = Math.abs(n[0]), ay = Math.abs(n[1]), az = Math.abs(n[2]);
    if (w && Math.abs(n[g]) < 0.92) {
      const i = g === 0 ? 1 : 0, j = g === 2 ? 1 : 2; let ref = null;
      for (const p of ps) { let u = Math.atan2(p[j] - w.b, p[i] - w.a) / (2 * Math.PI); if (ref === null) ref = u; else u -= Math.round(u - ref); this.uv.push(u * w.n, p[g] * k); }
      return;
    }
    const m = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2; let u = (m + 1) % 3, v = (m + 2) % 3; if (u === g || (v !== g && v < u)) { const t = u; u = v; v = t; }
    for (const p of ps) this.uv.push(p[u] * k, p[v] * k);
  }
  tri(a, b, c, col, o) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n); if (l < 1e-9) return;
    const out = !o || n[0] * (a[0] - o[0]) + n[1] * (a[1] - o[1]) + n[2] * (a[2] - o[2]) >= 0;
    const f = (out ? 1 : -1) / l, ps = out ? [a, b, c] : [a, c, b]; n = [n[0] * f, n[1] * f, n[2] * f];
    for (const p of ps) { this.pos.push(...p); this.nor.push(...n); this.col.push(...col); }
    this._uv(ps, n);
  }
  /* Schlauch aus Querschnitten gleicher Punktzahl. open: letzter und erster Punkt eines Rings bleiben unverbunden */
  loft(rings, hex, caps = true, open = false) {
    const col = rgb(hex), mid = r => r.reduce((s, p) => [s[0] + p[0] / r.length, s[1] + p[1] / r.length, s[2] + p[2] / r.length], [0, 0, 0]);
    for (let k = 0; k + 1 < rings.length; k++) {
      const A = rings[k], B = rings[k + 1], ma = mid(A), mb = mid(B), o = [(ma[0] + mb[0]) / 2, (ma[1] + mb[1]) / 2, (ma[2] + mb[2]) / 2];
      for (let i = 0; i < A.length - (open ? 1 : 0); i++) { const j = (i + 1) % A.length; this.tri(A[i], A[j], B[j], col, o); this.tri(A[i], B[j], B[i], col, o); }
      if (caps && k === 0) for (let i = 1; i + 1 < A.length; i++) this.tri(A[0], A[i], A[i + 1], col, o);
      if (caps && k + 2 === rings.length) for (let i = 1; i + 1 < B.length; i++) this.tri(B[0], B[i], B[i + 1], col, o);
    }
    return this;
  }
  box(x, y, z, sx, sy, sz, hex, yaw = 0, taper = 1) {
    const c = Math.cos(yaw), s = Math.sin(yaw), P = (a, b, d, k) => { const X = a * sx / 2 * k, Z = d * sz / 2 * k; return [x + X * c + Z * s, y + b * sy / 2, z - X * s + Z * c]; };
    const ring = (b, k) => [P(-1, b, -1, k), P(1, b, -1, k), P(1, b, 1, k), P(-1, b, 1, k)];
    this.flat(sx >= sy && sx >= sz ? 0 : sy >= sz ? 1 : 2);
    return this.loft([ring(-1, 1), ring(1, taper)], hex);
  }
  disc(axis, x, y, z, r0, r1, len, seg, hex) {
    const ring = (r, d) => Array.from({ length: seg }, (_, i) => { const a = i / seg * Math.PI * 2, c = Math.cos(a) * r, s = Math.sin(a) * r; return axis === 'x' ? [x + d, y + c, z + s] : axis === 'y' ? [x + c, y + d, z + s] : [x + c, y + s, z + d]; });
    const n = Math.max(1, Math.round(Math.max(r0, r1) * 6.283 * this.scale)); if (axis === 'x') this.round('x', y, z, n); else if (axis === 'y') this.round('y', x, z, n); else this.round('z', x, y, n);
    return this.loft([ring(r0, -len / 2), ring(r1, len / 2)], hex);
  }
  /* Drehkörper um Achse x oder z durch c. prof = [Radius, Lage auf der Achse], von innen nach außen gelistet zeigt die Fläche zur +Achse. Feste Wicklung, taugt auch für Ringe und Rillen */
  lathe(axis, c, prof, seg, hex) {
    const col = rgb(hex), ring = prof.map(([r, d]) => Array.from({ length: seg }, (_, i) => { const a = i / seg * Math.PI * 2, u = Math.cos(a) * r, v = Math.sin(a) * r; return axis === 'x' ? [c[0] + d, c[1] + u, c[2] + v] : [c[0] + u, c[1] + v, c[2] + d]; }));
    this.flat(1);
    for (let k = 0; k + 1 < ring.length; k++) for (let i = 0; i < seg; i++) { const j = (i + 1) % seg, A = ring[k], B = ring[k + 1]; this.tri(A[i], B[j], A[j], col); this.tri(A[i], B[i], B[j], col); }
    return this;
  }
  /* Rohr entlang einer Punktfolge. closed = Ring (Öse, Lenkrad), r darf je Punkt verschieden sein */
  tube(path, r, seg, hex, closed = false) {
    let u = null; const L = path.length, rings = path.map((p, i) => {
      const a = path[closed ? (i + L - 1) % L : Math.max(0, i - 1)], b = path[closed ? (i + 1) % L : Math.min(L - 1, i + 1)], t = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
      if (!u) u = cross(t, Math.abs(t[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0]);
      const k = u[0] * t[0] + u[1] * t[1] + u[2] * t[2]; u = unit([u[0] - t[0] * k, u[1] - t[1] * k, u[2] - t[2] * k]);   // Querachse mitführen, sonst verdreht sich das Rohr in Kurven
      const w = u, v = cross(t, w), q = r.length ? r[i] : r;
      return Array.from({ length: seg }, (_, n) => { const g = n / seg * Math.PI * 2, c = Math.cos(g) * q, s = Math.sin(g) * q; return [p[0] + w[0] * c + v[0] * s, p[1] + w[1] * c + v[1] * s, p[2] + w[2] * c + v[2] * s]; });
    });
    if (closed) rings.push(rings[0]);
    return this.flat(1).loft(rings, hex, !closed);
  }
  /* Umriss (mit Löchern) als Platte mit abgerundeten Kanten. f bildet (u, v, Tiefe 0 … depth) in den Raum ab, dadurch darf die Platte geneigt oder gewölbt sein */
  extrude(pts, holes, depth, bevel, hex, f, soft = 1) {
    const V = l => l.map(p => new THREE.Vector2(p[0], p[1])), S = new THREE.Shape(V(pts)); for (const h of holes) S.holes.push(new THREE.Path(V(h)));
    const g = new THREE.ExtrudeGeometry(S, { depth: depth - bevel * 2, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: soft, steps: 1, curveSegments: 1 });
    const P = g.attributes.position.array, col = rgb(hex), o = f(...pts[0], 0), d = [[0.01, 0, 0], [0, 0.01, 0], [0, 0, 0.01]].map(e => { const q = f(pts[0][0] + e[0], pts[0][1] + e[1], e[2]); return [q[0] - o[0], q[1] - o[1], q[2] - o[2]]; });
    const c = cross(d[0], d[1]), flip = c[0] * d[2][0] + c[1] * d[2][1] + c[2] * d[2][2] < 0, at = i => f(P[i], P[i + 1], P[i + 2] + bevel);
    for (let i = 0; i < P.length; i += 9) { const p = at(i), q = at(i + 3), r = at(i + 6); if (flip) this.tri(p, r, q, col); else this.tri(p, q, r, col); }
    g.dispose(); return this;
  }
  /* Andere Baugruppe gedreht oder verschoben übernehmen: f bildet Punkte ab, Richtungen ohne Verschiebung */
  add(o, f) {
    const z = f([0, 0, 0]);
    for (let i = 0; i < o.pos.length; i += 3) { const n = f([o.nor[i], o.nor[i + 1], o.nor[i + 2]]); this.pos.push(...f([o.pos[i], o.pos[i + 1], o.pos[i + 2]])); this.nor.push(n[0] - z[0], n[1] - z[1], n[2] - z[2]); }
    this.col.push(...o.col); this.uv.push(...o.uv); return this;
  }
  /* crease = Kosinus des Winkels, bis zu dem benachbarte Flächen ineinander übergehen (ohne Angabe bleiben alle Kanten hart) */
  geo(crease = 1) {
    const g = new THREE.BufferGeometry();
    for (const [name, d, n] of [['position', this.pos, 3], ['normal', crease < 1 ? smoothNormals(this.pos, this.nor, crease) : this.nor, 3], ['color', this.col, 3], ['uv', this.uv, 2]]) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(d), n));
    return g;
  }
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = a => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
/* Vieleck mit gerundeten Ecken. r = Radius (eine Zahl oder je Ecke) */
export function roundPoly(pts, r, seg = 3) {
  const out = [], L = pts.length;
  pts.forEach((p, i) => {
    const a = pts[(i + L - 1) % L], b = pts[(i + 1) % L], q = r.length ? r[i] : r, la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]), fa = Math.min(0.45, q / la), fb = Math.min(0.45, q / lb);
    if (q <= 0) return out.push(p);
    for (let k = 0; k <= seg; k++) { const t = k / seg, w0 = (1 - t) ** 2, w1 = t * t; out.push([p[0] + (a[0] - p[0]) * fa * w0 + (b[0] - p[0]) * fb * w1, p[1] + (a[1] - p[1]) * fa * w0 + (b[1] - p[1]) * fb * w1]); }
  });
  return out;
}
/* Mittelt die Flächennormalen aller Dreiecke an einem Punkt, soweit sie höchstens um crease auseinanderliegen. Gewicht = Fläche. */
function smoothNormals(pos, nor, crease) {
  const at = new Map(), out = new Float32Array(nor.length), area = new Float32Array(pos.length / 9);
  for (let i = 0; i < pos.length; i += 3) {
    if (i % 9 === 0) { const u = [pos[i + 3] - pos[i], pos[i + 4] - pos[i + 1], pos[i + 5] - pos[i + 2]], v = [pos[i + 6] - pos[i], pos[i + 7] - pos[i + 1], pos[i + 8] - pos[i + 2]]; area[i / 9] = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]); }
    const k = Math.round(pos[i] * 2000) + ',' + Math.round(pos[i + 1] * 2000) + ',' + Math.round(pos[i + 2] * 2000), l = at.get(k); if (l) l.push(i); else at.set(k, [i]);
  }
  for (const list of at.values()) for (const i of list) {
    let x = 0, y = 0, z = 0;
    for (const j of list) if (nor[i] * nor[j] + nor[i + 1] * nor[j + 1] + nor[i + 2] * nor[j + 2] > crease) { const w = area[j / 9 | 0]; x += nor[j] * w; y += nor[j + 1] * w; z += nor[j + 2] * w; }
    const l = Math.hypot(x, y, z) || 1; out[i] = x / l; out[i + 1] = y / l; out[i + 2] = z / l;
  }
  return out;
}
