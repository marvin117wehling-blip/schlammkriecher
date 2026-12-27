/* =====================================================================
   Zwei-Schichten-Boden: harter Untergrund + verformbarer Schlamm.
   Einzige Quelle für Physik-Abfrage UND Mesh-Verformung.
   ===================================================================== */
import { TUNE, clamp, lerp, smooth, rgb } from './config.js';
import { groundHeight, mudDepth, hardHeight } from './track.js';

/* Schicht 1 (harter Untergrund) ist analytisch und steht in track.js */
export const CELL = 0.16, N = 64, TILE = N * CELL;
export const MUD_X0 = -5.12, MUD_Z0 = 6.4;                 // Ursprung des durchgehenden Zellrasters

/* ---------- Schicht 2: verformbarer Schlamm in Kacheln ---------- */
export class MudPatch {
  constructor(tx, tz) {
    this.tx = tx; this.tz = tz;
    this.x0 = MUD_X0 + tx * TILE; this.z0 = MUD_Z0 + tz * TILE;
    this.hard = new Float32Array(N * N);
    this.t0 = new Float32Array(N * N);     // unberührte Dicke
    this.t = new Float32Array(N * N);      // aktuelle Dicke – Quelle für Physik UND Mesh
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = this.x0 + i * CELL, z = this.z0 + j * CELL;
      this.hard[j * N + i] = groundHeight(x, z);
      this.t0[j * N + i] = mudDepth(x, z);
    }
    // Rand zum festen Gelände: rim = 0 bleibt immer unverformt, damit dort nie eine Stufe entsteht
    this.rim = new Float32Array(N * N).fill(1); this.open = [false, false, false, false];
    this.reset();
  }
  /* open: Seiten ohne Nachbarkachel [-x, +x, -z, +z] */
  setOpen(open) {
    this.open = open;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const d = Math.min(open[0] ? i : N, open[1] ? N - 1 - i : N, open[2] ? j : N, open[3] ? N - 1 - j : N);
      this.rim[j * N + i] = clamp((d - 1) / 4, 0, 1);
    }
  }
  reset() { this.t.set(this.t0); this.dirty = true; }
}

/* Mehrere, auch einzeln liegende Kacheln auf einem gemeinsamen Raster.
   coords = [[tx, tz], …], Kachel (tx, tz) beginnt bei MUD_X0 + tx·TILE / MUD_Z0 + tz·TILE. */
export class MudField {
  constructor(coords) {
    this.tiles = coords.map(([tx, tz]) => new MudPatch(tx, tz));
    const X = coords.map(c => c[0]), Z = coords.map(c => c[1]);
    this.ax = Math.min(...X); this.az = Math.min(...Z);
    this.nx = Math.max(...X) - this.ax + 1; this.nz = Math.max(...Z) - this.az + 1;
    this.map = new Array(this.nx * this.nz).fill(null);
    for (const p of this.tiles) this.map[(p.tz - this.az) * this.nx + p.tx - this.ax] = p;
    for (const { tx, tz } of this.tiles) this.at(tx, tz).setOpen([!this.at(tx - 1, tz), !this.at(tx + 1, tz), !this.at(tx, tz - 1), !this.at(tx, tz + 1)]);
  }
  reset() { for (const p of this.tiles) p.reset(); }
  at(tx, tz) { const a = tx - this.ax, b = tz - this.az; return a < 0 || b < 0 || a >= this.nx || b >= this.nz ? null : this.map[b * this.nx + a]; }
  tile(i, j) { return this.at(i >> 6, j >> 6); }
  get(i, j) { const p = this.tile(i, j); return p ? p.t[(j & 63) * N + (i & 63)] : 0; }
  get0(i, j) { const p = this.tile(i, j); return p ? p.t0[(j & 63) * N + (i & 63)] : 0; }
  rim(i, j) { const p = this.tile(i, j); return p ? p.rim[(j & 63) * N + (i & 63)] : 0; }
  hardAt(i, j) { const p = this.tile(i, j); return p ? p.hard[(j & 63) * N + (i & 63)] : hardHeight(MUD_X0 + i * CELL, MUD_Z0 + j * CELL); }
  add(i, j, d) {
    const p = this.tile(i, j); if (!p) return 0;
    const a = i & 63, b = j & 63, k = b * N + a, old = p.t[k];
    if (p.rim[k] === 0) return 0;
    p.t[k] = Math.max(0, old + d);
    p.dirty = true;
    // Nachbarkachel teilt Randhöhen und Randnormalen
    if (b < 2 || b > 62) { const q = this.tile(i, b < 2 ? j - 3 : j + 3); if (q) q.dirty = true; }
    if (a < 2 || a > 62) { const q = this.tile(a < 2 ? i - 3 : i + 3, j); if (q) q.dirty = true; }
    return p.t[k] - old;
  }
  inside(x, z) { return this.tile(Math.floor((x - MUD_X0) / CELL), Math.floor((z - MUD_Z0) / CELL)) !== null; }
  bilinear(x, z, fresh) {
    if (!this.inside(x, z)) return 0;
    const u = (x - MUD_X0) / CELL, v = (z - MUD_Z0) / CELL, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
    const f = fresh ? this.get0 : this.get;
    return lerp(lerp(f.call(this, i, j), f.call(this, i + 1, j), a), lerp(f.call(this, i, j + 1), f.call(this, i + 1, j + 1), a), b);
  }
  thickness(x, z) { return this.bilinear(x, z, false); }
  fresh(x, z) { return this.bilinear(x, z, true); }

  /* Mittlere Schlammdicke unter der Aufstandsfläche */
  footprint(x, z, fx, fz, hl, hw) {
    if (!this.inside(x, z)) return 0;
    const r = hl + CELL, i0 = Math.ceil((x - r - MUD_X0) / CELL), i1 = Math.floor((x + r - MUD_X0) / CELL);
    const j0 = Math.ceil((z - r - MUD_Z0) / CELL), j1 = Math.floor((z + r - MUD_Z0) / CELL);
    let s = 0, w = 0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const dx = MUD_X0 + i * CELL - x, dz = MUD_Z0 + j * CELL - z;
      const lo = Math.abs(dx * fx + dz * fz), la = Math.abs(dx * fz - dz * fx);
      const q = clamp(1 - (lo - hl) / CELL, 0, 1) * clamp(1 - (la - hw) / CELL, 0, 1);
      s += this.get(i, j) * q * q; w += q * q;
    }
    return w > 1e-4 ? s / w : this.thickness(x, z);
  }

  /* Reifen drückt Schlamm weg: Spurrille + seitlicher/vorderer Wulst.
     frac = Eindrück-Anteil, dig = zusätzliche Grabtiefe in diesem Schritt,
     dir = Fahrtrichtung (±1), throwDir = Auswurfrichtung beim Durchdrehen */
  press(x, z, fx, fz, hl, hw, frac, dig, dir, throwDir, dt) {
    if (!this.inside(x, z)) return 0;
    const k = 1 - Math.exp(-dt / TUNE.sinkTau);
    const ci = Math.round((x - MUD_X0) / CELL), cj = Math.round((z - MUD_Z0) / CELL), R = 4;
    let vPress = 0, vDig = 0;
    for (let j = cj - R; j <= cj + R; j++) for (let i = ci - R; i <= ci + R; i++) {
      const dx = MUD_X0 + i * CELL - x, dz = MUD_Z0 + j * CELL - z;
      const lo = Math.abs(dx * fx + dz * fz), la = Math.abs(dx * fz - dz * fx);
      const w = clamp(1 - (lo - hl) / CELL, 0, 1) * clamp(1 - (la - hw) / CELL, 0, 1);
      if (w <= 0) continue;
      const t = this.get(i, j); if (t <= 0.004) continue;
      const target = this.get0(i, j) * (1 - frac);
      const a = t > target ? (t - target) * k * w : 0, b = Math.min(dig * w, Math.max(0, t - a - 0.004));
      if (a + b < 1e-6) continue;
      this.add(i, j, -(a + b)); vPress += a; vDig += b;
    }
    const out = vPress * TUNE.bulge + vDig * 0.7;
    if (out < 1e-7) return vPress + vDig;
    // Zielzellen gewichten (Ring um die Aufstandsfläche), danach Volumen verteilen
    let sum = 0;
    for (let pass = 0; pass < 2; pass++) for (let j = cj - R; j <= cj + R; j++) for (let i = ci - R; i <= ci + R; i++) {
      const dx = MUD_X0 + i * CELL - x, dz = MUD_Z0 + j * CELL - z;
      const lo = dx * fx + dz * fz, la = Math.abs(dx * fz - dz * fx);
      const side = clamp(1 - Math.abs(la - hw - 1.45 * CELL) / (0.9 * CELL), 0, 1) * clamp(1 - (Math.abs(lo) - hl) / (1.5 * CELL), 0, 1);
      const front = clamp(1 - Math.abs(lo * dir - hl - 1.5 * CELL) / CELL, 0, 1) * clamp(1 - (la - hw) / CELL, 0, 1);
      const back = clamp(1 - Math.abs(lo * throwDir - hl - 1.7 * CELL) / (1.3 * CELL), 0, 1) * clamp(1 - (la - hw) / (1.6 * CELL), 0, 1);
      const w = (side + 0.35 * front) * vPress * TUNE.bulge + (0.45 * side + back) * vDig * 0.7;
      if (w <= 0) continue;
      const room = clamp((this.get0(i, j) + 0.13 - this.get(i, j)) / 0.05, 0, 1) * (this.get0(i, j) > 0 ? 1 : 0.3) * this.rim(i, j);
      if (pass === 0) sum += w * room;
      else if (sum > 1e-9 && room > 0) this.add(i, j, out * w * room / sum);
    }
    return vPress + vDig;
  }

  /* Zu steile Wände rutschen nach (nur auf Kacheln, die sich gerade verändern) */
  relax(dt) {
    const rate = clamp(dt * 5, 0, 0.24);
    for (const p of this.tiles) {
      if (!p.dirty) continue;
      const gi = p.tx * N, gj = p.tz * N;
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) for (let n = 0; n < 2; n++) {
        if (n ? j < N - 1 : i < N - 1) {                    // Nachbar in derselben Kachel: trockene und ruhige Zellen direkt überspringen
          const k = j * N + i, q = n ? k + N : k + 1, ta = p.t[k], tc = p.t[q];
          if (ta + tc < 0.01 || Math.abs(p.hard[k] + ta - p.hard[q] - tc) - TUNE.slump < 0.004) continue;
        }
        const a = gi + i, b = gj + j, c = a + (n ? 0 : 1), d = b + (n ? 1 : 0);
        if (this.rim(a, b) === 0 || this.rim(c, d) === 0) continue;
        const ta = this.get(a, b), tc = this.get(c, d);
        if (ta + tc < 0.01) continue;
        const diff = this.hardAt(a, b) + ta - this.hardAt(c, d) - tc, over = Math.abs(diff) - TUNE.slump;
        if (over < 0.004) continue;
        const m = Math.min(over * rate, diff > 0 ? ta : tc) * Math.sign(diff);
        this.add(a, b, -m); this.add(c, d, m);
      }
    }
  }
}

export const EDGE = 4;                                     // Zellen je Geländequadrat (siehe addTerrain)
function snapEdge(P, Nn, first, step) {
  for (let n = 0; n < N; n++) {
    const f = (n % EDGE) / EDGE; if (!f) continue;
    const k = (first + n * step) * 3, a = (first + (n - n % EDGE) * step) * 3, b = a + EDGE * step * 3;
    P[k + 1] = lerp(P[a + 1], P[b + 1], f);
    for (let c = 0; c < 3; c++) Nn[k + c] = lerp(Nn[a + c], Nn[b + c], f);
  }
}
/* ---------- Mesh-Update: liest direkt aus MudPatch.t (Mesh wird in world.js angelegt) ---------- */
const MUD_FRESH = rgb(0x5f4c37), MUD_DEEP = rgb(0x33271c), MUD_HIGH = rgb(0x7a6347);
export function refreshPatch(mud, p) {
  const V = N + 1, Q = V + 2, H = p.H, gi = p.tx * N, gj = p.tz * N, A = p.mesh.geometry.attributes, P = A.position.array, Nn = A.normal.array, C = A.color.array;
  for (let j = 0; j < Q; j++) for (let i = 0; i < Q; i++) H[j * Q + i] = mud.hardAt(gi + i - 1, gj + j - 1) + mud.get(gi + i - 1, gj + j - 1);
  for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
    const k = (j * V + i) * 3, h = (j + 1) * Q + i + 1;
    P[k + 1] = H[h];
    const a = H[h - 1] - H[h + 1], b = H[h - Q] - H[h + Q], l = Math.hypot(a, 2 * CELL, b);
    Nn[k] = a / l; Nn[k + 1] = 2 * CELL / l; Nn[k + 2] = b / l;
    const t = mud.get(gi + i, gj + j), t0 = mud.get0(gi + i, gj + j), wet = smooth(0.0, 0.05, Math.max(t, t0)), d = t - t0;
    const lo = clamp(-d / 0.13, 0, 1), hi = clamp(d / 0.07, 0, 1);
    for (let n = 0; n < 3; n++) C[k + n] = lerp(p.dry[k + n], lerp(lerp(MUD_FRESH[n], MUD_DEEP[n], lo), MUD_HIGH[n], hi), wet);
  }
  // Offene Ränder: das Gelände hat dort nur jeden 4. Punkt. Dazwischen auf dessen Gerade legen → keine Ritzen.
  if (p.open[0]) snapEdge(P, Nn, 0, V); if (p.open[1]) snapEdge(P, Nn, N, V);
  if (p.open[2]) snapEdge(P, Nn, 0, 1); if (p.open[3]) snapEdge(P, Nn, N * V, 1);
  A.position.needsUpdate = A.normal.needsUpdate = A.color.needsUpdate = true;
  p.dirty = false;
}
