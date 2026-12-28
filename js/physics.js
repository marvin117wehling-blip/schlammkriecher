/* =====================================================================
   Fahrphysik – komplett ohne Three.js: Federung, Radlast, Schlupf,
   Sperre, Low-Range, Bodenfreiheit, Seilwinde. Der Anhänger steht in trailer.js.
   ===================================================================== */
import { TUNE, CARS, WINCH, LUMBER, LOW_RATIO, G, buildSpec, buildWinch, clamp, lerp, smooth } from './config.js';
import { CELL, MUD_X0, MUD_Z0 } from './mudpatch.js';
import { Trailer } from './trailer.js';
import { map } from './maps.js';
import { wade, hullPoints } from './water.js';

/* Erstes Hindernis (stehender Zylinder { x, z, r, top }), das die Strecke P0 → P1 schneidet, sonst null.
   margin = zusätzlicher Abstand, skip = eigener Anker am Seilende */
export function blocker(obst, x0, y0, z0, x1, y1, z1, margin, skip) {
  const dx = x1 - x0, dz = z1 - z0, L2 = dx * dx + dz * dz || 1e-9;
  for (let n = 0; n < obst.length; n++) {
    const o = obst[n], R = o.r + margin, ex = o.x - x0, ez = o.z - z0;
    if ((ez < -R && ez < dz - R) || (ez > R && ez > dz + R) || (skip && o.anchor === skip)) continue;
    const t = clamp((ex * dx + ez * dz) / L2, 0, 1), px = ex - t * dx, pz = ez - t * dz;
    if (px * px + pz * pz < R * R && y0 + t * (y1 - y0) < o.top + margin) return o;
  }
  return null;
}

/* Läuft die Gerade P0 → P1 durch Gelände (Böschung, Hangkante)? Tastet die Höhenfunktion alle 0,4 m ab.
   tol = so tief darf sie eintauchen (Seil schleift über eine weiche Kante), an den Enden zählt der letzte halbe Meter nicht. */
const BANK = { kind: 'Böschung', anchor: null };
export function groundBlock(x0, y0, z0, x1, y1, z1, tol) {
  const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, d = Math.hypot(dx, dz);
  for (let l = 0.5; l < d - 0.5; l += 0.4) { const t = l / d; if (map.groundHeight(x0 + dx * t, z0 + dz * t) > y0 + dy * t + tol) return BANK; }
  return null;
}
const ROPE_SCAN = 0.08, ROPE_PULL = 0.2;                     // m – beim Einhängen strenger als unter Zug, sonst flattert die Sperre

/* ---------- Seilwinde: das Seil kann nur ziehen, nie drücken ----------
   Anker kommen als Liste { name, x, y, z } von außen (siehe createAnchors in world.js).
   len = abgewickelte Seillänge, dist = Abstand Abschlepppunkt → Anker.
   len > dist: Seil hängt durch. len < dist: Seil ist gedehnt und zieht.
   Verdeckte Anker lassen sich nicht einhängen (hidden/hiddenBy). Verdeckt heißt:
   Stamm, Fels oder Böschung dazwischen. Gerät beim Ziehen etwas ins Seil (blocked), stoppt die Winde, bis der Weg wieder frei ist. */
export class Winch {
  constructor() {
    this.x = 0; this.y = 0; this.z = 0;                      // Abschlepppunkt in der Welt
    this.setAnchors([]);
  }
  setAnchors(list) { this.anchors = list; this.tried = new Uint8Array(list.length); this.detach(); }
  /* Trennt sofort und vollständig. Ein noch gehaltener Knopf zieht erst nach erneutem Drücken. */
  detach() {
    this.anchor = null; this.next = null; this.hidden = null; this.hiddenBy = null; this.blocked = null; this.bank = null; this.probe = 0; this.tried.fill(0);
    this.tension = 0; this.load = 0; this.power = 0; this.len = 0; this.dist = 0; this.reel = 0;
    this.armed = false; this.used = false; this.lost = false; this.atEnd = false;
  }
  attach(car, a) {
    this.tension = 0; this.load = 0; this.power = 0; this.reel = 0; this.blocked = null; this.bank = null; this.probe = 0;
    this.armed = !car.input.winch; this.used = false; this.lost = false; this.atEnd = false;
    this.anchor = a; this.tried[this.anchors.indexOf(a)] = 1;
    this.locate(car); this.dist = this.distTo(a); this.len = this.dist + 0.08;
    this.scan(car);
  }
  /* Einhängen → nächster Anker → … → lösen. Nach dem Ziehen löst der nächste Tipp sofort. */
  cycle(car) {
    this.scan(car);
    if (this.next) this.attach(car, this.next); else this.detach();
    return this.anchor;
  }
  /* Nächster Kandidat: erst Anker im vorderen Sichtfeld, dort nah und mittig bevorzugt */
  scan(car) {
    this.next = null; this.hidden = null; this.hiddenBy = null; this.locate(car);
    if (this.anchor && this.used) return;
    const fx = car.m[2], fz = car.m[8]; let best = 1e9, bestHidden = 1e9;
    for (let i = 0; i < this.anchors.length; i++) {
      if (this.tried[i]) continue;
      const a = this.anchors[i], d = this.distTo(a);
      if (d > car.winchSpec.range || d < WINCH.minDist + 0.5) continue;
      const cos = ((a.x - this.x) * fx + (a.z - this.z) * fz) / d;
      const score = d * (2 - cos) + (cos > 0.35 ? 0 : 100) + (d < 5 ? 20 : 0);   // sehr nahe Anker bringen kaum Weg
      if (score >= best && score >= bestHidden) continue;
      const o = blocker(car.obst, this.x, this.y, this.z, a.x, a.y, a.z, 0.1, a) || groundBlock(this.x, this.y, this.z, a.x, a.y, a.z, ROPE_SCAN);
      if (o) { if (score < bestHidden) { bestHidden = score; this.hidden = a; this.hiddenBy = o; } }
      else if (score < best) { best = score; this.next = a; }
    }
  }
  locate(car) {
    const m = car.m, p = car.p, y = car.towY, z = car.towZ;
    this.x = p[0] + m[1] * y + m[2] * z; this.y = p[1] + m[4] * y + m[5] * z; this.z = p[2] + m[7] * y + m[8] * z;
  }
  distTo(a) { return Math.hypot(a.x - this.x, a.y - this.y, a.z - this.z); }

  step(car, dt) {
    const a = this.anchor, spec = car.winchSpec; if (!a) return;
    this.locate(car);
    const d = this.dist = this.distTo(a);
    if (d > spec.maxRope) { this.detach(); this.lost = true; return; }
    const nx = (a.x - this.x) / d, ny = (a.y - this.y) / d, nz = (a.z - this.z) / d;
    const rx = this.x - car.p[0], ry = this.y - car.p[1], rz = this.z - car.p[2], v = car.v, W = car.w;
    const closing = (v[0] + W[1] * rz - W[2] * ry) * nx + (v[1] + W[2] * rx - W[0] * rz) * ny + (v[2] + W[0] * ry - W[1] * rx) * nz;

    const held = car.input.winch > 0;
    if (!held) { this.armed = true; this.atEnd = false; }
    else if (this.armed && d < WINCH.minDist) { this.armed = false; this.atEnd = true; }
    if (--this.probe <= 0) { this.probe = 8; this.bank = groundBlock(this.x, this.y, this.z, a.x, a.y, a.z, ROPE_PULL); }   // Gelände 30-mal je Sekunde
    this.blocked = blocker(car.obst, this.x, this.y, this.z, a.x, a.y, a.z, 0.02, a) || this.bank;
    const pulling = held && this.armed && !this.blocked;
    this.power = clamp(this.power + (pulling ? dt / WINCH.rampUp : -dt / WINCH.rampDown), 0, 1);

    const max = spec.pull * car.spec.mass * G, limit = max * this.power;
    const len0 = this.len; let reel = 0;
    if (pulling) {
      reel = this.len > d ? WINCH.takeUp : spec.speed * (1 - 0.75 * this.load);
      this.len -= reel * dt;
    } else {                                                  // Freilauf: Trommel gibt nach, etwas loses Seil bleibt
      this.len += Math.min(0.4 * dt, Math.max(0, d * 1.006 - this.len));
      this.len = Math.min(this.len, d + 1.2);
    }
    const stretch = d - this.len;
    this.tension = stretch > 0 ? clamp(WINCH.k * stretch + WINCH.c * (reel - closing), 0, limit) : 0;
    this.len = Math.max(this.len, d - limit / WINCH.k);       // Rutschkupplung: über der Grenzlast läuft Seil ab
    this.load = this.tension / max;
    this.reel = pulling ? Math.max(0, len0 - this.len) / dt : 0;   // wirklich aufgewickeltes Seil (m/s), nur für Ton
    if (this.load > 0.25) this.used = true;
    if (this.tension > 0) car.force(nx * this.tension, ny * this.tension, nz * this.tension, rx, ry, rz);
  }
}

/* ---------- Starrkörper + Raycast-Federung + Reifen ----------
   Nur für Ton, Partikel und Vibration, wirkt nicht auf die Fahrphysik zurück:
   cmd = Gasstellung am Motor, revs = Drehzahl (0–1), effort = abgerufene Kraft (0–1),
   hit = härtester Aufprall (m/s) und rub = stärkstes Schleifen (m/s) seit dem letzten Bild,
   bump = davon nur der Durchschlag der Federung. main.js setzt alle drei zurück. */
export class Vehicle {
  constructor(mud, obstacles, anchors) {
    this.mud = mud; this.obst = obstacles || []; this.winch = new Winch(); this.winch.setAnchors(anchors || []); this.trailer = new Trailer();
    this.p = [0, 1, 0]; this.q = [0, 0, 0, 1]; this.v = [0, 0, 0]; this.w = [0, 0, 0];
    this.m = new Float64Array(9); this.out = [0, 0]; this.F = [0, 0, 0]; this.T = [0, 0, 0];
    this.input = { gas: 0, brake: 0, steer: 0, winch: 0 };
    this.wade = 0; this.wet = 0; this.hull = [];          // Wassertiefe an den Rädern (m) und eingetauchter Anteil des Rumpfs, siehe water.js
    this.aired = 0; this.drive = 0; this.low = false;      // drive: 0 = 2WD, 1 = 4WD, 2 = 4WD + Sperren
    this.handbrake = false; this.pale = 0; this.setCar('starter'); this.place(map.START.x, map.START.z, map.START.yaw);
  }
  /* fit = eingebaute Stufen { tyre, lift, drive, low, air, winch }, ohne Angabe gelten genau CARS und WINCH */
  setCar(key, fit) {
    const s = this.spec = buildSpec(key, fit); this.winchSpec = buildWinch(fit); this.key = key; this.winch.detach();
    this.drive = Math.max(s.driveMin || 0, Math.min(this.drive, s.driveMax));
    if (!s.canLow) this.low = false;
    if (!s.air) this.aired = 0;
    /* Achsen von vorn nach hinten, je Achse links und rechts: Räder 0–3 beim Zweiachser, 0–5 beim Dreiachser.
       Beim Tandem teilen sich beide Hinterachsen die Last. rearZ = letzte Achse, daran hängen Unterboden, Heck und Kugelkopf */
    const axles = s.tandem ? 3 : 2, N = axles * 2, half = (s.tandem || 0) / 2, zf = s.wheelBase * (1 - s.frontShare), zm = zf - s.wheelBase, zr = this.rearZ = zm - half, [w, l, h] = s.size;
    this.I = [s.mass * (h * h + l * l) / 13, s.mass * (w * w + l * l) / 12, s.mass * (h * h + w * w) / 11];
    this.towY = WINCH.mount[key][0]; this.towZ = zf + WINCH.mount[key][1];
    this.wheelI = 0.055 * s.mass * s.R * s.R / 2.6 * (4 / N);
    this.firm = Math.max(1, s.mass / CARS.fourby.mass);    // Anschläge aus Stamm und Fels geben einem schweren Auto nicht weiter nach als einem leichten
    this.wheels = [];
    for (let n = 0; n < N; n++) {
      const front = n < 2, left = n % 2 === 0;
      const load = s.mass * G * (front ? s.frontShare : (1 - s.frontShare) / (axles - 1)) / 2, k = s.k[front ? 0 : 1], sag = load / k;
      const ay = 0.06, stat = ay + s.comH - s.R;
      this.wheels.push({ front, left, ax: (left ? 1 : -1) * s.track / 2, ay, az: front ? zf : n < 4 ? zm + half : zr, k, c: s.c[front ? 0 : 1],
        rest: stat + sag, minLen: Math.max(0.02, stat + sag - s.travel), load, stop: front ? 0.62 : 0.38 * (2 / (N - 2)), pair: null, lean: 0,
        len: stat, comp: sag, om: 0, rot: 0, dx: 0, dy: 0, gf: null, N: load, steer: 0,
        slipV: 0, sink: 0, mud: 0, wade: 0, clog: 0, spray: 0, wx: 0, wy: 0, wz: 0, gy: 0, fx: 0, fz: 1 });
    }
    if (axles > 2) for (let n = 2; n < N; n++) this.wheels[n].pair = this.wheels[n < 4 ? n + 2 : n - 2];   // Balancier: Vorder- und Hinterrad des Tandems auf derselben Seite
    this.driven = [this.wheels.filter(w => w.front !== s.rear), this.wheels];   // Räder mit Antrieb ohne und mit Allrad
    // Unterboden (15, beim Dreiachser 21), Stoßfänger (4) und Dach (4)
    this.pts = []; const rows = s.sill || 5;
    const yb = -s.comH + s.clear, hw = s.track / 2 - s.W / 2 - 0.08;
    for (let a = 0; a < rows; a++) for (let b = -1; b <= 1; b++) this.pts.push({ x: b * hw, y: yb, z: lerp(zr + 0.1, zf - 0.05, a / (rows - 1)), belly: true, pen: 0 });
    for (const e of [-1, 1]) for (const b of [-1, 1]) {
      this.pts.push({ x: b * (w / 2 - 0.1), y: yb + 0.12, z: e > 0 ? zf + s.R + 0.33 : zr - s.R - 0.25, belly: false, pen: 0 });
      this.pts.push({ x: b * (w / 2 - 0.25), y: h - s.comH, z: e * 0.7 - 0.35, belly: false, pen: 0 });
    }
    this.hull = hullPoints(w * 0.4, yb, zr - 0.2, zf + 0.35); this.wade = 0; this.wet = 0;
    this.steer = 0; this.rev = 0; this.revT = 0; this.belly = 0; this.bellyLoad = 0; this.stuckT = 0; this.state = 0; this.slip = 0; this.sink = 0; this.speed = 0;
    this.cmd = 0; this.revs = 0; this.effort = 0; this.hit = 0; this.rub = 0; this.bump = 0;
    this.bed = LUMBER.bed[key] || null; this.dry = this.I; this.stow(0);
  }
  /* n Stämme auf der Ladefläche. Der Schwerpunkt des Autos bleibt der Bezugspunkt: Das Holz zählt als Masse an seinem Platz auf der Pritsche,
     sein Gewicht drückt dort (Hebel in step) und verstärkt die Trägheit. Ohne Holz rechnet alles genau wie immer. */
  stow(n) {
    const b = this.bed, k = this.logs = b ? clamp(n, 0, b.maxLogs) : 0, m = this.extra = k * LUMBER.mass, y = this.bedY = k ? lerp(b.y[0], b.y[1], k / b.maxLogs) : 0, z = this.bedZ = k ? b.z : 0;
    this.mass = this.spec.mass + m; this.I = k ? [this.dry[0] + m * (y * y + z * z + 0.4), this.dry[1] + m * (z * z + 0.6), this.dry[2] + m * (y * y + 0.3)] : this.dry;
  }
  /* Neue Karte (nach useMap): Schlamm, Hindernisse und Anker tauschen, Seil und Anhänger lösen, am Start absetzen */
  enter(mud, obstacles, anchors) {
    this.mud = mud; this.obst = obstacles; this.winch.setAnchors(anchors); this.trailer.load('none'); this.stow(0); this.handbrake = false;
    this.steer = 0; this.slip = 0; this.sink = 0; this.belly = 0; this.bellyLoad = 0; this.place(map.START.x, map.START.z, map.START.yaw);
  }
  /* Umbau an Ort und Stelle: Lage bleibt, nur die Höhe folgt dem neuen Fahrwerk. Das Auto steht danach still. */
  refit(key, fit) {
    const old = this.wheels, tread = this.spec.tread, h = this.spec.comH, m = this.m, same = key === this.key, logs = this.logs;
    this.setCar(key, fit); if (same) this.stow(logs);
    const up = this.spec.comH - h; this.p[0] += m[1] * up; this.p[1] += m[4] * up; this.p[2] += m[7] * up;
    this.v.fill(0); this.w.fill(0);
    if (same && this.spec.tread === tread) for (let n = 0; n < old.length; n++) this.wheels[n].clog = old[n].clog;
    if (this.trailer.on) this.trailer.align(this, this.trailer.yaw());
  }
  /* Ladung aus CARGO ankuppeln (gerade hinter dem Auto), 'none' kuppelt ab */
  hitch(key) { this.trailer.load(key); if (this.trailer.on) this.trailer.align(this, this.yaw()); }
  /* App-Wechsel mit Anhänger: das Gespann steht still, Lage und Knickwinkel bleiben */
  halt() { if (!this.trailer.on) return; this.v.fill(0); this.w.fill(0); for (const w of this.wheels) w.om = w.dx = w.dy = 0; this.trailer.rest(); }
  surface(x, z) { return map.hardHeight(x, z) + this.mud.thickness(x, z); }
  place(x, z, yaw) {
    const s = this.spec; let top = -9; this.winch.detach();
    for (const w of this.wheels) {
      const cx = x + w.ax * Math.cos(yaw) + w.az * Math.sin(yaw), cz = z - w.ax * Math.sin(yaw) + w.az * Math.cos(yaw);
      top = Math.max(top, this.surface(cx, cz)); w.om = w.dx = w.dy = w.slipV = w.lean = 0; w.gf = null;
    }
    this.p = [x, top + s.comH + 0.04, z]; this.q = [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];
    this.v = [0, 0, 0]; this.w = [0, 0, 0]; this.rev = 0; this.revT = 0; this.stuckT = 0; this.state = 0; this.wade = 0; this.wet = 0;
    this.cmd = 0; this.revs = 0; this.effort = 0; this.hit = 0; this.rub = 0; this.bump = 0; for (const w of this.wheels) w.wade = 0; for (const b of this.pts) b.pen = 0;
    this.updateMatrix();
    if (this.trailer.on) this.trailer.align(this, yaw);
  }
  yaw() { return Math.atan2(this.m[2], this.m[8]); }
  updateMatrix() {
    const [x, y, z, w] = this.q, m = this.m;
    m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y - z * w); m[2] = 2 * (x * z + y * w);
    m[3] = 2 * (x * y + z * w); m[4] = 1 - 2 * (x * x + z * z); m[5] = 2 * (y * z - x * w);
    m[6] = 2 * (x * z - y * w); m[7] = 2 * (y * z + x * w); m[8] = 1 - 2 * (x * x + y * y);
  }
  force(fx, fy, fz, rx, ry, rz) {
    this.F[0] += fx; this.F[1] += fy; this.F[2] += fz;
    this.T[0] += ry * fz - rz * fy; this.T[1] += rz * fx - rx * fz; this.T[2] += rx * fy - ry * fx;
  }

  /* Dreiachser: alle Achsen hängen am selben Strang. Offen (1) dürfen sich nur links und rechts unterscheiden,
     gesperrt (2) drehen die vier Hinterräder gleich, mit voller Sperre auch die vorderen */
  couple(ws, N) {
    let o = 0; for (let n = 0; n < N; n++) o += ws[n].om / N;
    for (let n = 0; n < N; n += 2) {
      const l = ws[n], r = ws[n + 1], d = this.drive === 2 && (n > 0 || !this.spec.rearLock) ? 0 : (l.om - r.om) / 2; l.om = o + d; r.om = o - d;
    }
  }

  step(dt) {
    const s = this.spec, m = this.m, p = this.p, v = this.v, W = this.w, mud = this.mud, inp = this.input;
    this.F[0] = 0; this.F[1] = -this.mass * G; this.F[2] = 0; this.T[0] = this.T[1] = this.T[2] = 0;
    if (this.extra) { const g = this.extra * G; this.T[0] += (m[7] * this.bedY + m[8] * this.bedZ) * g; this.T[2] -= (m[1] * this.bedY + m[2] * this.bedZ) * g; }
    const ux = m[1], uy = m[4], uz = m[7];
    const vf = v[0] * m[2] + v[1] * m[5] + v[2] * m[8];
    this.speed = vf;

    /* --- Lenkung: träge, bei Tempo weniger Einschlag --- */
    const stMax = s.steer / (1 + 0.05 * vf * vf * 0.35), want = inp.steer * stMax, rate = (s.turn ? (inp.steer ? 1 : 1.7) * s.turn : inp.steer ? 1.3 : 2.2) * dt;
    this.steer += clamp(want - this.steer, -rate, rate);

    /* --- Bremse / Rückwärts: erst anhalten, dann nach kurzer Pause rückwärts --- */
    let brake = 0, thr = inp.gas;
    if (this.handbrake) { brake = 1; thr = 0; this.rev = 0; this.revT = 0; }   // Handbremse, solange niemand am Steuer sitzt
    else if (inp.brake) {
      if (this.rev > 0 || vf < 0.25) { this.revT += dt; } else this.revT = 0;
      if (this.revT > 0.3) this.rev = Math.min(0.5, Math.max(0.12, this.rev + dt * 0.35)); else brake = 1;
      thr = 0;
    } else {
      this.rev = 0; this.revT = 0;
      if (thr > 0 && vf < -0.4) brake = 0.6;
      if (thr < 0.02 && vf < (s.hold || 0.2)) brake = 0.7 * (1 - smooth(0.08, 0.3, this.winch.load));   // hält am Hang von selbst, gibt unter Windenzug frei
    }
    const dirDrive = this.rev > 0 ? -1 : 1, cmd = this.rev > 0 ? this.rev : thr;

    /* --- Antrieb: Pedal gibt Drehmoment UND Zieldrehzahl vor --- */
    const ws = this.wheels, N = ws.length, awd = this.drive > 0, driven = this.driven[awd ? 1 : 0];
    const ratio = this.low ? LOW_RATIO : 1, omMax = s.vmax / s.R / ratio;
    let omC = 0; for (const w of driven) omC += w.om; omC /= driven.length;
    let tq = 0;
    const omT = cmd * omMax, omD = omC * dirDrive;
    if (cmd > 0.01) {
      tq = s.torque * ratio * Math.pow(cmd, 0.6) * clamp((omT - omD) / (0.22 * omT + 0.4), 0, 1);
      tq = Math.min(tq, s.power * Math.pow(cmd, 0.6) / Math.max(1, Math.abs(omD)));
    }
    this.cmd = cmd; this.revs = clamp(omD / omMax, 0, 1.2);
    this.effort = cmd > 0.01 ? Math.pow(cmd, 0.6) * clamp((omT - omD) / (0.22 * omT + 0.4), 0, 1) : 0;
    const engBrake = clamp((omD - omT) * 9 * ratio, 0, 0.16 * s.torque * ratio);
    tq = (tq - engBrake) * dirDrive;

    /* --- Räder --- */
    const grip = map.grip;
    const air = this.aired * s.air;                          // 0 = Straßendruck, 1 = voller Geländedruck
    let slipMax = 0, sinkMax = 0, wheelLoad = 0;
    for (let i = 0; i < N; i++) {
      const w = ws[i], pull = awd || w.front !== s.rear;
      const ax = m[0] * w.ax + m[1] * w.ay + m[2] * w.az, ay = m[3] * w.ax + m[4] * w.ay + m[5] * w.az, az = m[6] * w.ax + m[7] * w.ay + m[8] * w.az;
      let cx = p[0] + ax - ux * w.len, cz = p[2] + az - uz * w.len;
      const st = w.steer = w.front ? this.steer : 0, sn = Math.sin(st), cs = Math.cos(st);
      let fx = m[0] * sn + m[2] * cs, fy = m[3] * sn + m[5] * cs, fz = m[6] * sn + m[8] * cs;
      const fl = Math.hypot(fx, fz) || 1, hx = fx / fl, hz = fz / fl;

      // Raycast 1: harter Boden entlang des Radprofils
      let hard = -99;
      for (let e = -1; e <= 1; e++) {
        const o = e * 0.55 * s.R, h = map.hardHeight(cx + hx * o, cz + hz * o) - (s.R - Math.sqrt(s.R * s.R - o * o));
        if (h > hard) hard = h;
      }
      // Raycast 2: Schlammoberfläche unter der Aufstandsfläche
      const L = s.contact[this.aired], hl = L / 2, hw = s.W / 2 * (1 + 0.08 * air);
      const inMud = mud.inside(cx, cz), h0 = map.hardHeight(cx, cz);
      const thick = inMud ? mud.footprint(cx, cz, hx, hz, hl, hw) : 0;
      const g = Math.max(hard, h0 + thick);
      w.gf = w.gf === null ? g : w.gf + (g - w.gf) * Math.min(1, dt * 45);

      const e = 0.3;
      let nx = map.hardHeight(cx - e, cz) - map.hardHeight(cx + e, cz), nz = map.hardHeight(cx, cz - e) - map.hardHeight(cx, cz + e), ny = 2 * e;
      const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;

      const raw = (p[1] + ay - w.gf - s.R / ny) / Math.max(0.3, uy);
      let c = w.rest - raw; const rateC = clamp((c - w.comp) / dt, -2.5, 2.5); w.comp = c;
      w.len = clamp(raw, w.minLen, w.rest);
      if (w.pair) {                                          // Balancier gleicht die Last der Tandemräder aus: das entlastete Rad senkt sich, bis beide tragen
        w.lean = clamp((w.pair.comp - c) / 2, -s.swing, s.swing); c += w.lean; w.len = clamp(raw, w.minLen + Math.min(0, w.lean), w.rest + w.lean);
      }
      const wy = p[1] + ay - uy * w.len;
      cx = p[0] + ax - ux * w.len; cz = p[2] + az - uz * w.len;

      let Nf = 0;
      if (c > 0 && uy > 0.2) {
        Nf = w.k * c + w.c * rateC * (rateC > 0 ? 0.75 : 1.15);
        const over = c - s.travel; if (over > 0) { Nf += w.k * 6 * over; this.hit = Math.max(this.hit, rateC * 0.4); this.bump = Math.max(this.bump, rateC * 0.4); }   // Anschlagpuffer
        const other = ws[i ^ 1]; Nf += s.arb * (c - Math.max(0, other.comp + other.lean));   // Stabilisator
        Nf = clamp(Nf, 0, s.mass * G * 2);
      }
      w.N = Nf; wheelLoad += Nf;

      // Kontaktpunkt und Reifenkoordinaten
      const rx = cx - nx * s.R - p[0], ry = wy - ny * s.R - p[1], rz = cz - nz * s.R - p[2];
      const vx = v[0] + W[1] * rz - W[2] * ry, vy = v[1] + W[2] * rx - W[0] * rz, vz = v[2] + W[0] * ry - W[1] * rx;
      let d = fx * nx + fy * ny + fz * nz; fx -= nx * d; fy -= ny * d; fz -= nz * d; d = Math.hypot(fx, fy, fz) || 1; fx /= d; fy /= d; fz /= d;
      const sx = ny * fz - nz * fy, sy = nz * fx - nx * fz, sz = nx * fy - ny * fx;
      const vlo = vx * fx + vy * fy + vz * fz, vla = vx * sx + vy * sy + vz * sz;
      const roll = Math.abs(w.om * s.R), vs = vlo - w.om * s.R, av = Math.abs(vs);

      // Grip: trocken ↔ Schlammfilm, sinkt mit Schlupf und zugeschmiertem Profil
      const mf = w.mud = smooth(0.004, 0.05, thick);
      const airG = 1 + lerp(0.2, 0.13, s.tread) * air;         // tread: 0 = Straße, 0,5 = All-Terrain, 1 = Mud-Terrain
      const muMud = s.muMud * airG * (1 - s.fade * smooth(0.4, 3.2, av)) * (1 - lerp(0.38, 0.12, s.tread) * w.clog);
      const muDry = s.muDirt * (1 - 0.18 * smooth(0.5, 5, av)) * (1 - 0.2 * w.clog);
      const mu = lerp(grip ? muDry * grip[map.floor(cx, cz)] : muDry, muMud, mf);

      let Fx = 0, Fy = 0;
      if (Nf > 0) {
        // Bürstenmodell: kleine elastische Verformung haftet, darüber rutscht der Reifen
        const K = 42000, D = 480, rel = Math.min(1, roll / 0.28 * dt);
        w.dx += vs * dt - w.dx * rel; w.dy += vla * dt - w.dy * rel;
        Fx = -(K * w.dx + D * vs); Fy = -(K * w.dy + D * vla);
        const max = mu * Nf, mag = Math.hypot(Fx, Fy / (1 + 2 * w.sink));
        if (mag > max) { const f = max / mag; Fx *= f; Fy *= f; w.dx = -Fx / K; w.dy = -Fy / K; }
        this.force(nx * Nf + fx * Fx + sx * Fy, ny * Nf + fy * Fx + sy * Fy, nz * Nf + fz * Fx + sz * Fy, rx, ry, rz);
      } else { w.dx = w.dy = 0; }

      // Schlamm verformen, Einsinktiefe und Bulldozing-Widerstand
      w.sink = 0; w.spray = 0;
      if (inMud && Nf > 0) {
        const press = Nf / (2 * hw * L), still = smooth(0.5, 0.05, Math.max(Math.abs(vlo), 0));
        w.stand = still > 0 && mf > 0 ? Math.min(0.2, (w.stand || 0) + dt * TUNE.creep * still) : (w.stand || 0) * (1 - dt * 3);
        const frac = clamp(TUNE.sinkFrac * Math.pow(press / 1e5, 0.8) + w.stand, 0, 0.94);
        const dig = TUNE.dig * s.digMul * Math.max(0, av - 0.25) * clamp(Nf / 3000, 0, 1.6) * dt;
        const dir = Math.sign(vlo) || 1;
        mud.press(cx, cz, hx, hz, hl, hw, frac, dig, dir, vs < 0 ? -1 : 1, dt);
        w.sink = Math.max(0, mud.fresh(cx, cz) - thick);
        const qx = cx + hx * dir * s.R * 0.8, qz = cz + hz * dir * s.R * 0.8;
        const ahead = Math.max(0, mud.thickness(qx, qz) - thick);
        const Fr = (TUNE.resist * s.W * 0.5 * ahead * ahead + 0.05 * Nf * mf) * (1 + 1.0 * Math.abs(vlo));
        const f = -Fr * Math.tanh(vlo / 0.04);
        this.force(fx * f, fy * f, fz * f, rx, ry, rz);
        w.spray = mf * Math.max(0, av - 0.6);
      }
      // Profil setzt sich zu / reinigt sich
      if (mf > 0.3) w.clog += dt * (0.03 + 0.16 * Math.min(av, 5)) * lerp(1, 0.4, s.tread);
      else w.clog -= dt * 0.09 * Math.min(roll, 5);
      if (roll > 2.2) w.clog -= dt * 0.55 * s.tread;                         // Stollen schleudern sich frei
      if (w.wade > 0.08) w.clog -= dt * 0.25 * Math.min(1, w.wade * 4);      // Wasser spült das Profil aus
      w.clog = clamp(w.clog, 0, 1);

      // Raddrehung
      const crr = 0.016 + 0.012 * air;
      let T = pull ? tq / driven.length : 0;
      T -= Fx * s.R + crr * Nf * s.R * Math.tanh(w.om * 2) + 0.4 * w.om;
      w.om += T / this.wheelI * dt;
      if (brake > 0) { const b = brake * s.brake * w.stop / this.wheelI * dt; w.om = Math.abs(w.om) <= b ? 0 : w.om - Math.sign(w.om) * b; }

      w.wx = cx; w.wy = wy; w.wz = cz; w.gy = w.gf; w.fx = hx; w.fz = hz; w.vs = vs;
      if (pull && Nf > 50) slipMax = Math.max(slipMax, clamp(av / Math.max(roll, Math.abs(vlo), 0.8), 0, 1));
      sinkMax = Math.max(sinkMax, w.sink);
    }

    /* --- Verteiler und Sperren: starre Kopplung über die Drehzahlen --- */
    if (N > 4) this.couple(ws, N);
    else if (this.drive === 2) { const o = (ws[0].om + ws[1].om + ws[2].om + ws[3].om) / 4; for (const w of ws) w.om = o; }
    else if (this.drive === 1) { const df = (ws[0].om + ws[1].om - ws[2].om - ws[3].om) / 4; ws[0].om -= df; ws[1].om -= df; ws[2].om += df; ws[3].om += df; }
    for (const w of ws) w.rot += w.om * dt;

    /* --- Bodenfreiheit: Unterboden, Stoßfänger, Dach --- */
    let bellyN = 0, bellyPen = 0;
    for (const b of this.pts) {
      const rx = m[0] * b.x + m[1] * b.y + m[2] * b.z, ry = m[3] * b.x + m[4] * b.y + m[5] * b.z, rz = m[6] * b.x + m[7] * b.y + m[8] * b.z;
      const X = p[0] + rx, Y = p[1] + ry, Z = p[2] + rz, th = mud.thickness(X, Z), h = map.hardHeight(X, Z);
      const pm = h + th - Y; if (pm <= 0) { b.pen = 0; continue; }
      const vx = v[0] + W[1] * rz - W[2] * ry, vy = v[1] + W[2] * rx - W[0] * rz, vz = v[2] + W[0] * ry - W[1] * rx;
      const ph = h - Y, bump = (pm - b.pen) / dt * (ph > 0 ? 1 : 0.35); b.pen = pm;   // im Schlamm dämpft es
      if (bump > this.hit) this.hit = bump;
      let Nn = th > 0.01 ? Math.max(0, TUNE.bellyMud * pm - 900 * vy) : 0, drag = Nn * 0.32 + 1500 * pm * (th > 0.01 ? 1 : 0);
      if (ph > 0) { const n = Math.max(0, 90000 * this.firm * ph - 5000 * this.firm * vy); Nn += n; drag += 0.5 * n; }
      const sp = Math.hypot(vx, vz), f = sp > 1e-5 ? -drag * Math.tanh(sp / 0.05) / sp : 0;
      this.force(vx * f, Nn, vz * f, rx, ry, rz);
      if (ph > 0) this.rub = Math.max(this.rub, sp * Math.min(1, Nn / 3000));
      if (b.belly) { bellyN += Nn; bellyPen = Math.max(bellyPen, pm); }
      if (th > 0.02) {                                                        // Unterboden plättet den Mittelkamm
        const i = Math.round((X - MUD_X0) / CELL), j = Math.round((Z - MUD_Z0) / CELL);
        for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) if (mud.hardAt(i + a, j + c) + mud.get(i + a, j + c) > Y) mud.add(i + a, j + c, -pm * dt * 0.35);
      }
    }
    this.belly = bellyPen; this.bellyLoad += (bellyN / (s.mass * G) - this.bellyLoad) * Math.min(1, dt * 6);

    /* --- Hindernisse und Weltrand --- */
    const hop = s.hoops ? 2 / (s.hoops - 1) : 1, firm = this.firm;
    for (const o of this.obst) {
      if (Math.abs(o.x - p[0]) > 4 + o.r || Math.abs(o.z - p[2]) > 4 + o.r) continue;
      for (let e = -1; e <= 1; e += hop) {
        const l = e * s.size[1] * 0.3, X = p[0] + m[2] * l, Z = p[2] + m[8] * l, dx = X - o.x, dz = Z - o.z, dist = Math.hypot(dx, dz) || 1, pen = o.r + s.size[0] * 0.48 - dist;
        if (pen > 0) { const a = dx / dist, b = dz / dist, vn = v[0] * a + v[2] * b, f = Math.max(0, 60000 * firm * pen - 5000 * firm * vn); this.force(a * f, 0, b * f, X - p[0], 0, Z - p[2]);
          this.hit = Math.max(this.hit, -vn); this.rub = Math.max(this.rub, Math.abs(v[0] * b - v[2] * a) * Math.min(1, f / 3000)); }
      }
    }
    map.border(p[0], p[2], this.out); const ox = this.out[0], oz = this.out[1];
    if (ox) this.F[0] -= (ox * 9000 + v[0] * 2500) * firm;
    if (oz) this.F[2] -= (oz * 9000 + v[2] * 2500) * firm;

    if (map.water.length) wade(this, this.hull, s.size[0], s.mass, s.R, s.W);
    this.winch.step(this, dt);
    if (this.trailer.on) this.trailer.step(this, dt, brake);   // zuletzt: die Kupplung muss alle anderen Kräfte kennen

    /* --- Integration (halb-implizit) --- */
    const im = dt / this.mass, F = this.F, T = this.T, I = this.I;
    v[0] += F[0] * im; v[1] += F[1] * im; v[2] += F[2] * im;
    const a = (m[0] * T[0] + m[3] * T[1] + m[6] * T[2]) / I[0], b = (m[1] * T[0] + m[4] * T[1] + m[7] * T[2]) / I[1], c = (m[2] * T[0] + m[5] * T[1] + m[8] * T[2]) / I[2];
    const damp = 1 - 0.25 * dt;
    W[0] = clamp((W[0] + (m[0] * a + m[1] * b + m[2] * c) * dt) * damp, -6, 6);
    W[1] = clamp((W[1] + (m[3] * a + m[4] * b + m[5] * c) * dt) * damp, -6, 6);
    W[2] = clamp((W[2] + (m[6] * a + m[7] * b + m[8] * c) * dt) * damp, -6, 6);
    for (let k = 0; k < 3; k++) p[k] += v[k] * dt;
    const q = this.q, h = dt / 2, [x, y, z, w] = q;
    q[0] += h * (W[0] * w + W[1] * z - W[2] * y); q[1] += h * (W[1] * w + W[2] * x - W[0] * z);
    q[2] += h * (W[2] * w + W[0] * y - W[1] * x); q[3] += h * (-W[0] * x - W[1] * y - W[2] * z);
    const n = Math.hypot(q[0], q[1], q[2], q[3]); for (let k = 0; k < 4; k++) q[k] /= n;
    this.updateMatrix();

    /* --- Status --- */
    this.slip += (slipMax - this.slip) * Math.min(1, dt * 6);
    this.sink += (sinkMax - this.sink) * Math.min(1, dt * 8);
    const trying = cmd > 0.08, slow = Math.abs(vf) < 0.22;
    this.stuckT = trying && slow && this.bellyLoad > 0.12 ? this.stuckT + dt : slow && this.stuckT > 0.8 && this.bellyLoad > 0.1 ? this.stuckT : Math.max(0, this.stuckT - dt * 2);
    if (this.stuckT > 0.8) { this.state = 2; this.stuckT = Math.min(this.stuckT, 1.6); }
    else this.state = (trying && this.slip > 0.4) || (this.bellyLoad > 0.05) || (trying && slow && this.sink > 0.04) ? 1 : 0;
  }
}
