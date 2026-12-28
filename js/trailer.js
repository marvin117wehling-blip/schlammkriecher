/* =====================================================================
   Einachs-Anhänger – reine Rechnung ohne Three.js: eigener starrer Körper hinter dem Auto,
   zwei gefederte Räder, Kugelkopf-Kupplung, Verformung des Schlamms, Hindernisse.
   Maße in TRAILER, Ladungen in CARGO (config.js). Achsen wie beim Auto: x = links, y = oben, z = vorn.

   Kupplung: Statt einer steifen Feder wird je Schritt genau der Stoß berechnet, der Auto und Anhänger am Kugelkopf
   zusammenhält (beide Massen und Trägheiten gehen ein). Dadurch kann sich nichts aufschaukeln, und jede Last am
   Anhänger – Hang, Schlamm, Baum – kommt ehrlich am Auto und am Windenseil an. Dämpfung und Nachgiebigkeit: SOFT.

   step() legt nichts an: alle Zwischenwerte liegen in festen Feldern.
   ===================================================================== */
import { TUNE, LUMBER, cargoOf, TRAILER as S, G, clamp, lerp, smooth } from './config.js';
import { CELL, MUD_X0, MUD_Z0 } from './mudpatch.js';
import { map } from './maps.js';
import { wade, hullPoints } from './water.js';

const SOFT = { k: 1.2e6, c: 25000, max: 40000, lost: 0.5 };  // N/m, Ns/m, N, m – ab "lost" wird der Anhänger neu angesetzt statt herangerissen
const STOP = { k: 45000, k2: 420000, c: 4000 };              // Anschlag bei Knick und Verdrehung: Nm/rad, Nm/rad², Nms/rad
const AGAIN = 0.15;                                          // die Autoräder haben den Schlamm schon aufgeweicht: zusätzlicher Anteil, um den der Anhänger tiefer drückt
const WHEEL_I = 1.6;                                         // kg m²
/* Grundriss für Hindernisse als Kreise [Abstand hinter der Kugel, Radius]: vorn spitz, damit ein Stamm zur Seite abgleitet statt einzuhaken */
const PLAN = [[0.5, 0.16], [0.95, 0.5], [1.5, 0.72], [2.15, 0.83], [2.75, 0.7], [3.1, 0.55]];
/* Punkte des Rahmens, die aufsetzen können [x, Abstand hinter der Kugel]: Deichsel, Rahmen vorn, Achse, Rahmen hinten */
const BELLY = [[0, 0.7], [-0.45, 1.15], [0.45, 1.15], [0, 2.15], [-0.45, 2.95], [0.45, 2.95]];

/* Matrix a·diag(1/I)·aᵀ: Umkehrung der Trägheit in Weltachsen */
function inertia(out, a, I) {
  const x = 1 / I[0], y = 1 / I[1], z = 1 / I[2];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out[r * 3 + c] = a[r * 3] * x * a[c * 3] + a[r * 3 + 1] * y * a[c * 3 + 1] + a[r * 3 + 2] * z * a[c * 3 + 2];
}
/* Wie stark der Punkt r eines Körpers einem Stoß nachgibt: K += 1/m + [r]·A·[r]ᵀ */
function yielding(K, im, A, x, y, z) {
  for (let j = 0; j < 3; j++) {
    const tx = j === 0 ? 0 : j === 1 ? -z : y, ty = j === 0 ? z : j === 1 ? 0 : -x, tz = j === 0 ? -y : j === 1 ? x : 0;
    const a = A[0] * tx + A[1] * ty + A[2] * tz, b = A[3] * tx + A[4] * ty + A[5] * tz, c = A[6] * tx + A[7] * ty + A[8] * tz;
    K[j] += b * z - c * y; K[3 + j] += c * x - a * z; K[6 + j] += a * y - b * x; K[j * 4] += im;
  }
}

const wheel = left => ({ left, ax: (left ? 1 : -1) * S.track / 2, ay: 0.06, az: S.com - S.axle, k: 0, c: 0, rest: 0, minLen: 0, len: 0, comp: 0, om: 0, rot: 0, dx: 0, dy: 0, gf: NaN,
  N: 0, sink: 0, mud: 0, stand: 0, vs: 0, wade: 0, wx: 0, wy: 0, wz: 0 });

export class Trailer {
  constructor() {
    this.on = false; this.key = 'none'; this.spec = S; this.mass = 0; this.comH = 0.7; this.logs = 0; this.pale = 0;
    this.p = [0, 0, 0]; this.q = [0, 0, 0, 1]; this.v = [0, 0, 0]; this.w = [0, 0, 0]; this.m = new Float64Array(9); this.I = [1, 1, 1];
    this.F = [0, 0, 0]; this.T = [0, 0, 0]; this.near = new Int32Array(24); this.nNear = 0; this.scan = 0;
    this.A = new Float64Array(9); this.B = new Float64Array(9); this.K = new Float64Array(9);
    this.wheels = [wheel(true), wheel(false)]; this.wade = 0; this.wet = 0; this.hull = []; this.pen = new Float64Array(BELLY.length);
    this.rest();
  }
  /* Nur zum Ansehen und Hören: speed = Tempo, bend = Knickwinkel, twist = Verdrehung (rad), pull = Zug an der Deichsel nach hinten,
     nose = Stützlast (N, beide geglättet), snag = Hindernis, an dem der Anhänger gerade streift, age = Sekunden seit dem Ansetzen */
  rest() {
    this.v.fill(0); this.w.fill(0); this.pen.fill(0); this.speed = 0; this.bend = 0; this.twist = 0; this.pull = 0; this.nose = 0; this.snag = null; this.snagT = 0; this.scan = 0; this.age = 0;
    for (const w of this.wheels) { w.wade = 0; w.om = w.dx = w.dy = w.vs = w.stand = 0; w.gf = NaN; }
  }
  /* Ladung aus CARGO oder den leeren Anhänger (LUMBER.empty) aufnehmen. Danach align() rufen. */
  load(key) {
    const c = cargoOf(key); this.logs = 0; this.pale = 0; this.on = !!c.mass; this.key = this.on ? key : 'none'; this.rest(); if (this.on) this.weigh(c.mass, c.comH, c.sag);
  }
  /* So viele eigene Stämme passen auf diesen Anhänger. Vorbeladene haben keinen Platz mehr */
  get room() { return this.on && this.key === 'empty' ? LUMBER.empty.maxLogs : 0; }
  /* n eigene Stämme im Gestell: Masse, Schwerpunkt, Trägheit und Federn wachsen mit, der Rahmen bleibt, wo er ist */
  stow(n) {
    if (!this.room) return; const c = LUMBER.empty, k = this.logs = clamp(n, 0, c.maxLogs), t = k / c.maxLogs, m = this.m, h = this.comH, a = this.wheels[0].len, b = this.wheels[1].len; this.weigh(c.mass + k * LUMBER.mass, lerp(c.comH, c.full.comH, t), lerp(c.sag, c.full.sag, t));
    const up = this.comH - h; this.p[0] += m[1] * up; this.p[1] += m[4] * up; this.p[2] += m[7] * up;
    for (const w of this.wheels) { w.len = (w.left ? a : b) + up; w.comp = w.rest - w.len; }
  }
  weigh(m, h, sagged) {
    const w = 1.3, l = 2.4; this.mass = m; this.comH = h; this.hull = hullPoints(0.5, S.clear - h, S.com - 3, S.com - 0.9);
    this.I[0] = m * (l * l + h * h) / 12; this.I[1] = m * (l * l + w * w) / 12; this.I[2] = m * (w * w + h * h) / 10;
    for (const o of this.wheels) {
      const load = m * G * S.com / S.axle / 2, stat = o.ay + h - S.R;
      o.k = load / sagged; o.c = 0.9 * Math.sqrt(o.k * load / G); o.rest = stat + sagged; o.minLen = Math.max(0.02, o.rest - S.travel); o.len = stat; o.comp = sagged;
    }
  }
  yaw() { return Math.atan2(this.m[2], this.m[8]); }
  /* Setzt den Anhänger ohne Restschwung an die Kugel, Richtung yaw, beide Räder auf dem Boden */
  align(car, yaw) {
    const [y0, back] = S.hitch[car.key], m = car.m, z0 = car.rearZ - back, sn = Math.sin(yaw), cs = Math.cos(yaw);
    const bx = car.p[0] + m[1] * y0 + m[2] * z0, by = car.p[1] + m[4] * y0 + m[5] * z0, bz = car.p[2] + m[7] * y0 + m[8] * z0;
    const side = e => { const o = e * S.track / 2; return car.surface(bx - sn * S.axle + cs * o, bz - cs * S.axle - sn * o); }, L = side(1), R = side(-1);
    const pitch = Math.asin(clamp((by - (L + R) / 2 - S.coupler - 0.02) / S.axle, -0.6, 0.6)), roll = Math.asin(clamp((L - R) / S.track, -0.35, 0.35));
    // Drehung = Richtung · Neigung · Seitenneigung. Vorn hoch dreht rechtshändig um −x, links hoch um +z.
    const a = Math.sin(yaw / 2), b = Math.cos(yaw / 2), c = -Math.sin(pitch / 2), d = Math.cos(pitch / 2), e = Math.sin(roll / 2), f = Math.cos(roll / 2);
    this.q[0] = b * c * f + a * d * e; this.q[1] = a * d * f - b * c * e; this.q[2] = b * d * e - a * c * f; this.q[3] = b * d * f + a * c * e;
    this.rest(); this.updateMatrix();
    const M = this.m, y = S.coupler - this.comH, z = S.com;
    this.p[0] = bx - M[1] * y - M[2] * z; this.p[1] = by - M[4] * y - M[5] * z; this.p[2] = bz - M[7] * y - M[8] * z;
    for (const w of this.wheels) { w.len = w.ay + this.comH - S.R; w.comp = w.rest - w.len; }
    this.measure(car);
  }
  updateMatrix() {
    const x = this.q[0], y = this.q[1], z = this.q[2], w = this.q[3], m = this.m;
    m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y - z * w); m[2] = 2 * (x * z + y * w);
    m[3] = 2 * (x * y + z * w); m[4] = 1 - 2 * (x * x + z * z); m[5] = 2 * (y * z - x * w);
    m[6] = 2 * (x * z - y * w); m[7] = 2 * (y * z + x * w); m[8] = 1 - 2 * (x * x + y * y);
  }
  measure(car) {
    const a = car.m, b = this.m;
    this.bend = Math.atan2(b[2] * a[8] - b[8] * a[2], b[2] * a[2] + b[8] * a[8]);
    // Verdrehung um die Längsachse des Anhängers: Hochachse Auto × Hochachse Anhänger
    this.twist = (a[4] * b[7] - a[7] * b[4]) * b[2] + (a[7] * b[1] - a[1] * b[7]) * b[5] + (a[1] * b[4] - a[4] * b[1]) * b[8];
    this.speed = this.v[0] * b[2] + this.v[1] * b[5] + this.v[2] * b[8];
  }
  force(fx, fy, fz, rx, ry, rz) {
    const F = this.F, T = this.T; F[0] += fx; F[1] += fy; F[2] += fz;
    T[0] += ry * fz - rz * fy; T[1] += rz * fx - rx * fz; T[2] += rx * fy - ry * fx;
  }

  /* Läuft am Ende von Vehicle.step(): car.F und car.T enthalten schon alles andere. brake = Bremse des Autos (0–1) */
  step(car, dt, brake) {
    this.age += dt;
    this.F[0] = this.F[2] = 0; this.F[1] = -this.mass * G; this.T[0] = this.T[1] = this.T[2] = 0;
    // Im Stand löst die Bremse des Anhängers, sonst stemmen sich beide gegeneinander. Das Auto hält das Gespann.
    const slow = brake * smooth(0.02, 0.3, Math.abs(this.speed)); for (let i = 0; i < 2; i++) this.roll(this.wheels[i], car.mud, dt, slow);
    this.frame(car, dt); this.bump(car, dt); if (map.water.length) wade(this, this.hull, 1.1, this.mass, S.R, S.W); this.couple(car, dt); this.integrate(dt); this.measure(car);
  }

  /* --- Rad: Federung, Reifen und Schlamm wie beim Auto (physics.js), aber ohne Antrieb --- */
  roll(w, mud, dt, brake) {
    const m = this.m, p = this.p, v = this.v, W = this.w, F = this.F, R = S.R, ux = m[1], uy = m[4], uz = m[7];
    const ax = m[0] * w.ax + m[1] * w.ay + m[2] * w.az, ay = m[3] * w.ax + m[4] * w.ay + m[5] * w.az, az = m[6] * w.ax + m[7] * w.ay + m[8] * w.az;
    let cx = p[0] + ax - ux * w.len, cz = p[2] + az - uz * w.len, fx = m[2], fy = m[5], fz = m[8];
    const fl = Math.sqrt(fx * fx + fz * fz) || 1, hx = fx / fl, hz = fz / fl, hl = S.contact / 2, hw = S.W / 2;
    let hard = -99; for (let e = -1; e <= 1; e++) { const o = e * 0.55 * R, h = map.hardHeight(cx + hx * o, cz + hz * o) - (R - Math.sqrt(R * R - o * o)); if (h > hard) hard = h; }
    const inMud = mud.inside(cx, cz), thick = inMud ? mud.footprint(cx, cz, hx, hz, hl, hw) : 0, g = Math.max(hard, map.hardHeight(cx, cz) + thick);
    w.gf = w.gf !== w.gf ? g : w.gf + (g - w.gf) * Math.min(1, dt * 45);
    const e = 0.3; let nx = map.hardHeight(cx - e, cz) - map.hardHeight(cx + e, cz), nz = map.hardHeight(cx, cz - e) - map.hardHeight(cx, cz + e), ny = 2 * e;
    const nl = Math.sqrt(nx * nx + ny * ny + nz * nz); nx /= nl; ny /= nl; nz /= nl;

    const raw = (p[1] + ay - w.gf - R / ny) / Math.max(0.3, uy), c = w.rest - raw, rate = clamp((c - w.comp) / dt, -2.5, 2.5); w.comp = c;
    w.len = clamp(raw, w.minLen, w.rest);
    const wy = p[1] + ay - uy * w.len; cx = p[0] + ax - ux * w.len; cz = p[2] + az - uz * w.len;
    let N = 0; if (c > 0 && uy > 0.2) { N = w.k * c + w.c * rate * (rate > 0 ? 0.75 : 1.15); const over = c - S.travel; if (over > 0) N += w.k * 5 * over; N = clamp(N, 0, this.mass * G * 2); }
    w.N = N;

    const rx = cx - nx * R - p[0], ry = wy - ny * R - p[1], rz = cz - nz * R - p[2];
    const vx = v[0] + W[1] * rz - W[2] * ry, vy = v[1] + W[2] * rx - W[0] * rz, vz = v[2] + W[0] * ry - W[1] * rx;
    let d = fx * nx + fy * ny + fz * nz; fx -= nx * d; fy -= ny * d; fz -= nz * d; d = Math.sqrt(fx * fx + fy * fy + fz * fz) || 1; fx /= d; fy /= d; fz /= d;
    const sx = ny * fz - nz * fy, sy = nz * fx - nx * fz, sz = nx * fy - ny * fx, vlo = vx * fx + vy * fy + vz * fz, vla = vx * sx + vy * sy + vz * sz, vs = vlo - w.om * R, film = w.mud = smooth(0.004, 0.05, thick);
    let Fx = 0, Fy = 0;
    if (N > 0) {
      const K = 42000, D = 480, rel = Math.min(1, Math.abs(w.om * R) / 0.28 * dt), max = lerp(map.grip ? S.muDirt * map.grip[map.floor(cx, cz)] : S.muDirt, S.muMud, film) * N;
      w.dx += vs * dt - w.dx * rel; w.dy += vla * dt - w.dy * rel; Fx = -(K * w.dx + D * vs); Fy = -(K * w.dy + D * vla);
      const mag = Math.sqrt(Fx * Fx + (Fy / (1 + 2 * w.sink)) ** 2); if (mag > max) { const f = max / mag; Fx *= f; Fy *= f; w.dx = -Fx / K; w.dy = -Fy / K; }
      this.force(nx * N + fx * Fx + sx * Fy, ny * N + fy * Fx + sy * Fy, nz * N + fz * Fx + sz * Fy, rx, ry, rz);
      w.sink = 0;
      if (inMud) {                                           // Rille drücken, Schlamm vor dem Rad wegschieben
        const still = smooth(0.5, 0.05, Math.abs(vlo)); w.stand = still > 0 && film > 0 ? Math.min(0.2, w.stand + dt * TUNE.creep * still) : w.stand * (1 - dt * 3);
        const frac = clamp(TUNE.sinkFrac * Math.pow(N / (2 * hw * S.contact) / 1e5, 0.8) + AGAIN + w.stand, 0, 0.94), dir = vlo < 0 ? -1 : 1;
        mud.press(cx, cz, hx, hz, hl, hw, frac, 0, dir, dir, dt); w.sink = Math.max(0, mud.fresh(cx, cz) - thick);
        const ahead = Math.max(0, mud.thickness(cx + hx * dir * R * 0.8, cz + hz * dir * R * 0.8) - thick);
        const f = -(TUNE.resist * S.W * 0.5 * ahead * ahead + (0.06 + 0.9 * w.sink) * N * film) * (1 + Math.abs(vlo)) * Math.tanh(vlo / 0.04);
        this.force(fx * f, fy * f, fz * f, rx, ry, rz);
      }
    } else w.dx = w.dy = w.sink = 0;
    w.om -= (Fx * R + 0.02 * N * R * Math.tanh(w.om * 2) + 0.3 * w.om) / WHEEL_I * dt;
    if (brake > 0) { const b = brake * S.brake * N * R / WHEEL_I * dt; w.om = Math.abs(w.om) <= b ? 0 : w.om - Math.sign(w.om) * b; }
    w.rot = (w.rot + w.om * dt) % (Math.PI * 2); w.vs = vs; w.wx = cx; w.wy = wy; w.wz = cz;
  }

  /* --- Rahmen setzt auf: gleitet leichter als der Unterboden des Autos, damit er bremst, aber nicht festhängt --- */
  frame(car, dt) {
    const m = this.m, p = this.p, v = this.v, W = this.w, mud = car.mud, y = S.clear - this.comH;
    for (let n = 0; n < BELLY.length; n++) {
      const x = BELLY[n][0], z = S.com - BELLY[n][1], rx = m[0] * x + m[1] * y + m[2] * z, ry = m[3] * x + m[4] * y + m[5] * z, rz = m[6] * x + m[7] * y + m[8] * z;
      const X = p[0] + rx, Y = p[1] + ry, Z = p[2] + rz, th = mud.thickness(X, Z), h = map.hardHeight(X, Z), pm = h + th - Y; if (pm <= 0) { this.pen[n] = 0; continue; }
      const vx = v[0] + W[1] * rz - W[2] * ry, vy = v[1] + W[2] * rx - W[0] * rz, vz = v[2] + W[0] * ry - W[1] * rx, ph = h - Y, hit = (pm - this.pen[n]) / dt * (ph > 0 ? 0.8 : 0.3); this.pen[n] = pm;
      if (hit > car.hit) car.hit = hit;
      let N = th > 0.01 ? Math.max(0, TUNE.bellyMud * pm - 700 * vy) : 0, drag = N * 0.3 + 900 * pm * (th > 0.01 ? 1 : 0);
      if (ph > 0) { const k = Math.max(0, 70000 * ph - 3500 * vy); N += k; drag += 0.35 * k; }
      const sp = Math.sqrt(vx * vx + vz * vz), f = sp > 1e-5 ? -drag * Math.tanh(sp / 0.05) / sp : 0; this.force(vx * f, N, vz * f, rx, ry, rz);
      if (ph > 0) car.rub = Math.max(car.rub, 0.7 * sp * Math.min(1, N / 3000));
      if (th > 0.02) {
        const i = Math.round((X - MUD_X0) / CELL), j = Math.round((Z - MUD_Z0) / CELL);
        for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) if (mud.hardAt(i + a, j + c) + mud.get(i + a, j + c) > Y) mud.add(i + a, j + c, -pm * dt * 0.35);
      }
    }
  }

  /* --- Bäume, Felsen, Pfosten: weiche, begrenzte Kraft ohne Reibung, dadurch gleitet er daran entlang --- */
  bump(car, dt) {
    const m = this.m, p = this.p, v = this.v, W = this.w, obst = car.obst;
    if (--this.scan <= 0) {                                  // Nachbarschaft zehnmal je Sekunde neu suchen
      this.scan = 24; this.nNear = 0;
      for (let n = 0; n < obst.length && this.nNear < this.near.length; n++) { const o = obst[n], r = 4 + o.r; if (Math.abs(o.x - p[0]) < r && Math.abs(o.z - p[2]) < r) this.near[this.nNear++] = n; }
    }
    this.snagT -= dt; if (this.snagT <= 0) this.snag = null;
    for (let k = 0; k < this.nNear; k++) {
      const o = obst[this.near[k]]; if (!o) continue;
      for (let n = 0; n < PLAN.length; n++) {
        const l = S.com - PLAN[n][0], rx = m[2] * l, rz = m[8] * l, dx = p[0] + rx - o.x, dz = p[2] + rz - o.z, reach = o.r + PLAN[n][1], d2 = dx * dx + dz * dz; if (d2 >= reach * reach) continue;
        const d = Math.sqrt(d2) || 1, a = dx / d, b = dz / d, vx = v[0] + W[1] * rz, vz = v[2] - W[1] * rx, vn = vx * a + vz * b, f = clamp(45000 * (reach - d) - 4000 * vn, 0, 14000);
        this.force(a * f, 0, b * f, rx, 0, rz);
        car.hit = Math.max(car.hit, -vn * 0.8); car.rub = Math.max(car.rub, Math.abs(vx * b - vz * a) * Math.min(1, f / 3000)); if (f > 300) { this.snag = o; this.snagT = 0.6; }
      }
    }
  }

  /* --- Kupplung: Reibung, Anschläge für Knick und Verdrehung, dann der Stoß, der beide Kugelpunkte zusammenhält --- */
  couple(car, dt) {
    const a = car.m, b = this.m, Wa = car.w, Wb = this.w, Ta = car.T, Tb = this.T;
    const ry = Wb[1] - Wa[1], hold = -clamp(ry * 6000, -S.steady, S.steady); Ta[1] -= hold; Tb[1] += hold;
    // Knick in jede Richtung: Achse der Drehung vom Auto zum Anhänger
    let x = a[5] * b[8] - a[8] * b[5], y = a[8] * b[2] - a[2] * b[8], z = a[2] * b[5] - a[5] * b[2]; const s = Math.sqrt(x * x + y * y + z * z), over = Math.atan2(s, a[2] * b[2] + a[5] * b[5] + a[8] * b[8]) - S.bend;
    if (over > 0 && s > 1e-6) { x /= s; y /= s; z /= s; this.stop(car, x, y, z, over); }
    const t = this.twist, roll = Math.abs(t) - S.twist; if (roll > 0) { const e = t > 0 ? 1 : -1; this.stop(car, e * b[2], e * b[5], e * b[8], roll); }

    // Kugel am Auto (A) und Kupplung am Anhänger (B), jeweils ab Schwerpunkt
    const h = S.hitch[car.key], ya = h[0], za = car.rearZ - h[1], yb = S.coupler - this.comH, zb = S.com;
    const ax = a[1] * ya + a[2] * za, ay = a[4] * ya + a[5] * za, az = a[7] * ya + a[8] * za, bx = b[1] * yb + b[2] * zb, by = b[4] * yb + b[5] * zb, bz = b[7] * yb + b[8] * zb;
    const ex = this.p[0] + bx - car.p[0] - ax, ey = this.p[1] + by - car.p[1] - ay, ez = this.p[2] + bz - car.p[2] - az;
    if (!(ex * ex + ey * ey + ez * ez < SOFT.lost * SOFT.lost)) return this.align(car, Number.isFinite(this.m[0]) ? this.yaw() : car.yaw());
    // Tempo beider Punkte am Ende dieses Schritts, noch ohne Kupplung
    const A = this.A, B = this.B, K = this.K, ma = car.mass, mb = this.mass, Fa = car.F, Fb = this.F, va = car.v, vb = this.v; inertia(A, a, car.I); inertia(B, b, this.I);
    const pa = Wa[0] + dt * (A[0] * Ta[0] + A[1] * Ta[1] + A[2] * Ta[2]), qa = Wa[1] + dt * (A[3] * Ta[0] + A[4] * Ta[1] + A[5] * Ta[2]), sa = Wa[2] + dt * (A[6] * Ta[0] + A[7] * Ta[1] + A[8] * Ta[2]);
    const pb = Wb[0] + dt * (B[0] * Tb[0] + B[1] * Tb[1] + B[2] * Tb[2]), qb = Wb[1] + dt * (B[3] * Tb[0] + B[4] * Tb[1] + B[5] * Tb[2]), sb = Wb[2] + dt * (B[6] * Tb[0] + B[7] * Tb[1] + B[8] * Tb[2]);
    const pull = SOFT.k / (SOFT.c + dt * SOFT.k), give = 1 / (dt * (SOFT.c + dt * SOFT.k));
    const ux = vb[0] + dt * Fb[0] / mb + qb * bz - sb * by - va[0] - dt * Fa[0] / ma - qa * az + sa * ay + pull * ex;
    const uy = vb[1] + dt * Fb[1] / mb + sb * bx - pb * bz - va[1] - dt * Fa[1] / ma - sa * ax + pa * az + pull * ey;
    const uz = vb[2] + dt * Fb[2] / mb + pb * by - qb * bx - va[2] - dt * Fa[2] / ma - pa * ay + qa * ax + pull * ez;
    K.fill(0); K[0] = K[4] = K[8] = give; yielding(K, 1 / ma, A, ax, ay, az); yielding(K, 1 / mb, B, bx, by, bz);
    const c0 = K[4] * K[8] - K[5] * K[7], c1 = K[5] * K[6] - K[3] * K[8], c2 = K[3] * K[7] - K[4] * K[6], f = -1 / (dt * (K[0] * c0 + K[1] * c1 + K[2] * c2));
    let fx = f * (c0 * ux + (K[2] * K[7] - K[1] * K[8]) * uy + (K[1] * K[5] - K[2] * K[4]) * uz);
    let fy = f * (c1 * ux + (K[0] * K[8] - K[2] * K[6]) * uy + (K[2] * K[3] - K[0] * K[5]) * uz);
    let fz = f * (c2 * ux + (K[1] * K[6] - K[0] * K[7]) * uy + (K[0] * K[4] - K[1] * K[3]) * uz);
    const l = Math.sqrt(fx * fx + fy * fy + fz * fz); if (l > SOFT.max) { const q = SOFT.max / l; fx *= q; fy *= q; fz *= q; }
    this.force(fx, fy, fz, bx, by, bz); car.force(-fx, -fy, -fz, ax, ay, az);
    const ease = Math.min(1, dt * 25); this.pull += (fx * a[2] + fy * a[5] + fz * a[8] - this.pull) * ease; this.nose += (fy - this.nose) * ease;
  }
  /* Anschlag um die Achse (x, y, z): Feder, die schnell steifer wird. Gedämpft wird nur das Weiterdrehen, er wirft also nicht zurück. */
  stop(car, x, y, z, over) {
    const A = car.w, B = this.w, rate = (B[0] - A[0]) * x + (B[1] - A[1]) * y + (B[2] - A[2]) * z, t = -(STOP.k * over + STOP.k2 * over * over + STOP.c * Math.max(0, rate)), P = car.T, Q = this.T;
    Q[0] += x * t; Q[1] += y * t; Q[2] += z * t; P[0] -= x * t; P[1] -= y * t; P[2] -= z * t;
  }

  integrate(dt) {
    const m = this.m, F = this.F, T = this.T, I = this.I, v = this.v, W = this.w, p = this.p, q = this.q, im = dt / this.mass;
    v[0] += F[0] * im; v[1] += F[1] * im; v[2] += F[2] * im;
    const a = (m[0] * T[0] + m[3] * T[1] + m[6] * T[2]) / I[0], b = (m[1] * T[0] + m[4] * T[1] + m[7] * T[2]) / I[1], c = (m[2] * T[0] + m[5] * T[1] + m[8] * T[2]) / I[2], damp = 1 - 0.25 * dt;
    W[0] = clamp((W[0] + (m[0] * a + m[1] * b + m[2] * c) * dt) * damp, -6, 6); W[1] = clamp((W[1] + (m[3] * a + m[4] * b + m[5] * c) * dt) * damp, -6, 6); W[2] = clamp((W[2] + (m[6] * a + m[7] * b + m[8] * c) * dt) * damp, -6, 6);
    p[0] += v[0] * dt; p[1] += v[1] * dt; p[2] += v[2] * dt;
    const h = dt / 2, x = q[0], y = q[1], z = q[2], w = q[3];
    q[0] += h * (W[0] * w + W[1] * z - W[2] * y); q[1] += h * (W[1] * w + W[2] * x - W[0] * z); q[2] += h * (W[2] * w + W[0] * y - W[1] * x); q[3] += h * (-W[0] * x - W[1] * y - W[2] * z);
    const n = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]); q[0] /= n; q[1] /= n; q[2] /= n; q[3] /= n;
    this.updateMatrix();
  }
}
