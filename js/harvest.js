/* =====================================================================
   Holzeinschlag – ohne Three.js und ohne DOM: Fällen, Ablängen, Aufladen. Die Plätze mit den markierten Bäumen stehen in cuts.js.
   Werte in LUMBER (config.js), Aussehen in woodlook.js, Tasten in foot.js.
   Markierte Bäume sind von den Winden-Ankern getrennt: Sie stehen nur in cuts.js und kommen nie in map.anchors vor.

   Zustand eines Baums (state): 0 steht, 1 fällt, 2 liegt, 3 abgelängt. Ein neuer Lauf (reset) stellt alle wieder auf.
   Aus einem Baum werden LUMBER.pieces Stämme (tree.pieces): 0 weg, 1 liegt am Boden, 2 wird gerade gehoben, 3 aufgeladen.
   Alles liegt in festen Feldern, step() legt nichts an.
   ===================================================================== */
import { LUMBER, G, clamp, lerp, smooth } from './config.js';
import { map } from './maps.js';

/* Maße je Baumart wie STEM in forest.js: Höhe und Stammradius bei Größe 1. CUT = Höhe des Sägeschnitts in Metern der Stammform */
const SHAPE = { pine: [9.2, 0.205], spruce: [8.2, 0.195], birch: [8.6, 0.19] };
export const CUT = 0.38, LOG = 2.04, LOG_R = 0.114;
const REST = 0.22;                                           // m – so hoch halten Äste den liegenden Stamm über dem Boden
const NEAR = { fell: 1.5, cut: 1.7, load: 3.4 };             // m – Griffweite des Spielers

/* Fester Zufall aus der Lage */
const mix = (a, b, k) => { const s = Math.sin(a * 12.9898 + b * 78.233 + k * 37.719) * 43758.5453; return s - Math.floor(s); };

const push = [0, 0];
export class Harvest {
  /* obstacles: Liste der Welt. Jeder Baum trägt dort sein eigenes Hindernis (o.cut), das beim Fällen zum Stumpf wird. on(name, x, y, z, was) meldet, was zu hören und zu sehen ist. */
  constructor(obstacles, on = () => {}) {
    this.on = on; this.busy = 0; this.tick = 0;              // tick wächst mit jeder Änderung, die das Bild betrifft
    this.plots = map.cuts || []; this.trees = []; this.pieces = []; this.lift = null; this.car = null;
    for (const p of this.plots) for (const o of p.trees) {
      const [h, r] = SHAPE[o.kind], y = map.hardHeight(o.x, o.z), sy = (o.s * h + o.lift) / 9, t = { o, plot: p, n: this.trees.length, x: o.x, y, z: o.z, r: r * o.s, sy, cut: CUT * sy, len: (9 - CUT) * sy, state: 0, saw: 0, a: 0, w: 0, end: 1.4, hops: 0, dx: 0, dz: 1, pieces: [], ob: obstacles.find(b => b.cut === o) || { x: o.x, z: o.z, r: 0, top: 0, kind: '' } };
      for (let i = 0; i < LUMBER.pieces; i++) { const q = { tree: t, i, n: this.pieces.length, state: 0, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, r: r * o.s * lerp(0.93, 0.62, i / Math.max(1, LUMBER.pieces - 1)), t: 0, sx: 0, sy: 0, sz: 0, slot: 0, bed: false }; t.pieces.push(q); this.pieces.push(q); }
      this.trees.push(t);
    }
    this.act = { kind: '', tree: null, piece: null, why: '' }; this.reset();
  }
  /* Neue Fahrt: alle Bäume stehen wieder, nichts liegt herum */
  reset() {
    for (const t of this.trees) { t.state = 0; t.saw = t.a = t.w = t.hops = 0; t.ob.r = t.r * 1.05; t.ob.top = t.y + 6 * t.o.s; t.ob.kind = 'Baumstamm'; }
    for (const p of this.pieces) p.state = 0;
    this.lift = null; this.moving = 0; this.tick++; this.idle();
  }
  idle() { this.act.kind = this.act.why = ''; this.act.tree = this.act.piece = null; return this.act; }

  /* ---------- Was geht gerade? ----------
     Liefert act: kind 'fell' | 'cut' | 'load' | '' und why, falls Aufladen gerade nicht möglich ist. Aufgerufen einige Male je Sekunde und bei jedem Druck. */
  offer(x, z, car) {
    const A = this.act; let kind = '', best = 9, tree = null, piece = null;
    for (const t of this.trees) {
      if (t.state === 0) { const d = Math.hypot(t.x - x, t.z - z) - t.r; if (d < NEAR.fell && d < best) { best = d; kind = 'fell'; tree = t; } }
      else if (t.state === 2) { const d = this.along(t, x, z); if (d < NEAR.cut && d < best) { best = d; kind = 'cut'; tree = t; } }
    }
    if (kind !== 'cut') { let near = NEAR.load; for (const p of this.pieces) if (p.state === 1) { const d = Math.hypot(p.x - x, p.z - z); if (d < near && (d < 1.6 || !kind)) { near = d; piece = p; } } if (piece) { kind = 'load'; tree = null; } }
    A.kind = kind; A.tree = tree; A.piece = piece; A.why = piece ? this.refuse(piece, car) : ''; return A;
  }
  /* Abstand zum liegenden Stamm */
  along(t, x, z) { const f = Math.sin(t.a), s = clamp(((x - t.x) * t.dx + (z - t.z) * t.dz) / f, 0, t.len * 0.8) * f; return Math.hypot(x - t.x - t.dx * s, z - t.z - t.dz * s); }
  /* Freier Platz auf Anhänger und Ladefläche. Ein Stamm, der noch schwebt, zählt schon mit */
  static room(car) { return car.trailer.room - car.trailer.logs + (car.bed ? car.bed.maxLogs - car.logs : 0); }
  refuse(p, car) {
    const t = car.trailer, room = Harvest.room(car); if (!t.room && !car.bed) return t.on ? 'Der Anhänger ist schon beladen' : 'Kein Platz: Leeren Anhänger in der Garage wählen';
    if (room < 1) return 'Voll beladen'; if (Math.hypot(car.v[0], car.v[2]) > 0.6) return 'Das Fahrzeug rollt noch';
    return this.reach(p, car) > LUMBER.reach ? 'Fahr näher ran' : '';
  }
  /* Abstand eines Stamms zu Auto oder Anhänger, etwa ab Außenkante */
  reach(p, car) { const t = car.trailer; return Math.min(Math.hypot(car.p[0] - p.x, car.p[2] - p.z) - car.spec.size[1] * 0.4, t.on ? Math.hypot(t.p[0] - p.x, t.p[2] - p.z) - 1.2 : 99); }

  /* ---------- Säge ---------- px, pz = Spieler. Liefert den Fortschritt 0–1, solange gesägt wird */
  saw(dt, px, pz, car) {
    const { kind, tree: t } = this.act; if (!t || kind === 'fell' && t.state !== 0 || kind === 'cut' && t.state !== 2) return 0;
    t.saw = Math.min(1, t.saw + dt / (kind === 'fell' ? LUMBER.fell : LUMBER.cut)); if (t.saw < 1) return t.saw;
    t.saw = 0; if (kind === 'fell') this.fell(t, px, pz, car); else this.buck(t); this.idle(); return 1;
  }
  /* Losgelassen: der angefangene Schnitt verfällt langsam, damit kurzes Absetzen nichts kostet */
  settle(dt) { for (const t of this.trees) if (t.saw > 0) t.saw = Math.max(0, t.saw - dt * 0.35); }

  /* Fallrichtung: vom Spieler weg. Unter 24 Richtungen gewinnt die mit den geringsten Kosten: Fahrzeug und Anhänger, Bäume und Felsen in der Bahn, Weltrand */
  aim(t, px, pz, car) {
    let ax = t.x - px, az = t.z - pz; const l = Math.hypot(ax, az) || 1; ax /= l; az /= l; let best = 1e9; const L = t.len + t.cut;
    for (let n = 0; n < 24; n++) {
      const a = n / 24 * Math.PI * 2, dx = Math.sin(a), dz = Math.cos(a), away = dx * ax + dz * az; if (away < 0.2) continue;
      let cost = (1 - away) * 2.2 + this.lane(t, dx, dz, car.p[0], car.p[2], L, 3.4, car.spec.size[1] / 2) * 40; const T = car.trailer; if (T.on) cost += this.lane(t, dx, dz, T.p[0], T.p[2], L, 3, 1.6) * 40;
      for (const o of car.obst) if (o !== t.ob && o.top > t.y + 0.6) cost += this.lane(t, dx, dz, o.x, o.z, L, o.r + 0.5, 0) * 1.6;
      map.border(t.x + dx * L, t.z + dz * L, push); cost += (Math.abs(push[0]) + Math.abs(push[1])) * 0.5; map.border(t.x + dx * L * 0.6, t.z + dz * L * 0.6, push); cost += (Math.abs(push[0]) + Math.abs(push[1])) * 2;
      if (map.water.length && map.waterLevel(t.x + dx * 5, t.z + dz * 5) > map.hardHeight(t.x + dx * 5, t.z + dz * 5) + 0.2) cost += 20;
      if (cost < best) { best = cost; t.dx = dx; t.dz = dz; }
    }
  }
  /* 1 = Punkt liegt mitten in der Fallbahn, 0 = Bahn ist frei */
  lane(t, dx, dz, x, z, L, wide, long) { const ex = x - t.x, ez = z - t.z, s = ex * dx + ez * dz; if (s < -long || s > L + long) return 0; const d = Math.abs(ex * dz - ez * dx); return 1 - smooth(wide * 0.8, wide * 1.25, d); }
  fell(t, px, pz, car) {
    this.aim(t, px, pz, car); t.state = 1; t.a = 0.02; t.w = 0.06; t.hops = 0;
    // Endlage: Der Stamm dreht um die Schnittkante, bis er irgendwo aufliegt
    const y = t.y + t.cut; let end = 1.85; for (let s = 1.2; s <= t.len; s += 0.4) end = Math.min(end, Math.PI / 2 - Math.atan2(map.hardHeight(t.x + t.dx * s, t.z + t.dz * s) + REST - y, s)); t.end = Math.max(0.9, end);
    t.ob.r = t.r * 1.15; t.ob.top = y; t.ob.kind = 'Baumstumpf'; this.moving++; this.tick++; this.on('crack', t.x, y, t.z, t); this.on('felled', t.x, y, t.z, t);
  }
  /* Stamm auf Kurzholz, die Krone bleibt als Reisig liegen */
  buck(t) {
    const f = Math.sin(t.a), c = Math.cos(t.a), y0 = t.y + t.cut; t.state = 3;
    for (const p of t.pieces) {
      const m = p.i * (LOG + 0.16) + LOG / 2 + 0.05, roll = (mix(t.x, t.z, 9 + p.i) - 0.5) * 0.24; p.state = 1; p.x = t.x + t.dx * f * m + t.dz * roll * 1.6; p.z = t.z + t.dz * f * m - t.dx * roll * 1.6; p.yaw = Math.atan2(t.dx, t.dz) + roll;
      const a = this.ground(p, 0.8), b = this.ground(p, -0.8), mid = Math.max((a + b) / 2, map.hardHeight(p.x, p.z)); p.y = mid + p.r * 0.92; p.pitch = Math.atan2(a - b, 1.6); if (y0 + c * m > p.y + 2) p.y = Math.max(p.y, mid + p.r);
    }
    this.tick++; this.on('bucked', t.x + t.dx * f * 3.2, t.y + 0.3, t.z + t.dz * f * 3.2, t);
  }
  ground(p, s) { return map.hardHeight(p.x + Math.sin(p.yaw) * s, p.z + Math.cos(p.yaw) * s); }

  /* ---------- Aufladen ---------- */
  /* Hebt den Stamm aus act an. Zuerst wird der Anhänger voll, dann die Pritsche. Liefert false, solange schon einer schwebt */
  load(car) {
    const p = this.act.piece; if (!p || this.act.kind !== 'load' || p.state !== 1 || this.lift || this.refuse(p, car)) return false;
    const t = car.trailer; p.bed = !(t.room > t.logs); p.slot = p.bed ? car.logs : t.logs; p.state = 2; p.t = 0; p.sx = p.x; p.sy = p.y; p.sz = p.z; this.lift = p; this.car = car; this.tick++; this.idle(); return true;
  }
  /* Der gehobene Stamm liegt im Stapel: jetzt erst zählt sein Gewicht */
  land() {
    const p = this.lift, car = this.car; if (!p) return; const t = car.trailer; this.lift = null; p.state = 3; const bit = p.tree.o.kind === 'birch' ? 1 << p.slot : 0;
    if (p.bed) { car.stow(car.logs + 1); car.pale = car.pale & ~(1 << p.slot) | bit; } else { t.stow(t.logs + 1); t.pale = t.pale & ~(1 << p.slot) | bit; t.v[1] -= 0.12; }
    this.tick++; this.on('loaded', p.bed ? car.p[0] : t.p[0], p.bed ? car.p[1] : t.p[1], p.bed ? car.p[2] : t.p[2], p);
  }

  /* ---------- Bewegung ---------- */
  step(dt) {
    if (this.moving) for (const t of this.trees) if (t.state === 1) this.swing(t, dt);
    if (this.lift && (this.lift.t += dt / LUMBER.load) >= 1) this.land();
  }
  /* Kippender Stab: erst langsam, dann immer schneller. Die Krone bremst in der Luft, am Boden federt der Stamm zweimal leicht nach */
  swing(t, dt) {
    for (let n = 0; n < 2 && t.state === 1; n++) {
      const h = dt / 2; t.w += (1.9 * G / t.len * Math.sin(t.a) - 0.22 * t.w * Math.abs(t.w)) * h; t.a += t.w * h; if (t.a < t.end) continue;
      const hit = t.w; t.a = t.end; const f = Math.sin(t.a) * t.len * 0.6, x = t.x + t.dx * f, z = t.z + t.dz * f;
      if (!t.hops) this.on('thud', x, map.hardHeight(x, z), z, t);
      if (++t.hops > 3 || hit < 0.12) { t.w = 0; t.state = 2; this.moving--; } else t.w = -hit * (t.hops > 1 ? 0.3 : 0.17);
    }
    this.tick++;
  }
  /* Alles zu Ende bringen, was gerade in der Luft ist (Einsteigen, App-Wechsel, Kartenwechsel) */
  finish() { this.land(); }

  /* Liegt ein Stamm im Weg? Liefert, wie hoch der Spieler dort steigt (m) */
  under(x, z) {
    let up = 0;
    for (const t of this.trees) if (t.state === 2) up = Math.max(up, (1 - smooth(0.12, 0.42, this.along(t, x, z))) * (t.r * 1.4 + REST));
    for (const p of this.pieces) if (p.state === 1) { const dx = x - p.x, dz = z - p.z, s = Math.sin(p.yaw), c = Math.cos(p.yaw); if (Math.abs(dx * s + dz * c) < LOG / 2 + 0.1) up = Math.max(up, (1 - smooth(0.1, 0.4, Math.abs(dx * c - dz * s))) * p.r * 1.8); }
    return up;
  }
  /* Nächster Platz, auf dem noch etwas zu tun ist (für den Hinweis beim Aussteigen): Abstand in m */
  distance(x, z) { let d = 1e9; for (const t of this.trees) if (t.state < 3) d = Math.min(d, Math.hypot(t.x - x, t.z - z)); for (const p of this.pieces) if (p.state === 1) d = Math.min(d, Math.hypot(p.x - x, p.z - z)); return d; }
}
/* Hindernisse der markierten Bäume für die Liste der Welt, stehen dort nach allen anderen */
export const cutObstacles = () => (map.cuts || []).flatMap(p => p.trees.map(o => { const [, r] = SHAPE[o.kind]; return { x: o.x, z: o.z, r: r * o.s * 1.05, top: map.hardHeight(o.x, o.z) + 6 * o.s, kind: 'Baumstamm', cut: o }; }));
/* Eigene Stämme auf Anhänger und Pritsche */
export const onBoard = car => car.trailer.logs + car.logs;
/* Nimmt alle eigenen Stämme vom Fahrzeug und liefert, wie viele es waren */
export function unload(car) { const n = onBoard(car); if (car.trailer.logs) car.trailer.stow(0); if (car.logs) car.stow(0); car.trailer.pale = car.pale = 0; return n; }
