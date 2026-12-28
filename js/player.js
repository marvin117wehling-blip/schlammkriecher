/* =====================================================================
   Waldarbeiter zu Fuß – ohne Three.js und ohne DOM: ruhiges Gehen über dasselbe Gelände wie das Auto,
   langsamer in Schlamm und Wasser, sanftes Anstoßen an Bäume, Felsen und Fahrzeuge, Ende am Weltrand.
   p = Füße, yaw = Blickrichtung des Körpers (0 = +z), pace = Tempo in m/s. step() legt nichts an.
   ===================================================================== */
import { TRAILER, clamp, smooth } from './config.js';
import { map } from './maps.js';

export const WALK = { speed: 1.75, back: 0.75, turn: 7, r: 0.27, step: 0.38, ford: 0.95, reach: 2.3 };   // m/s, Anteil rückwärts, rad/s, Radius, Stufe, Wattiefe, Abstand zum Einsteigen
const off = [0, 0], spot = [0, 0], turn = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
/* Kasten eines Fahrzeugs von oben: [Breite, z vorn, z hinten]. Beim Anhänger ohne die schmale Deichsel, dort darf man durch */
const carBox = car => [car.spec.size[0] / 2, car.wheels[0].az + car.spec.R + 0.4, car.rearZ - car.spec.R - 0.35], TBOX = [TRAILER.track / 2 + 0.12, TRAILER.com - 1.0, TRAILER.com - 3.15];

const within = (x, z, P, m, hw, front, rear, pad) => { const dx = x - P[0], dz = z - P[2], l = Math.hypot(m[2], m[8]) || 1, s = m[2] / l, c = m[8] / l, u = dx * c - dz * s, v = dx * s + dz * c; return Math.abs(u) < hw + pad && v < front + pad && v > rear - pad; };

export class Player {
  constructor() { this.p = [0, 0, 0]; this.yaw = 0; this.pace = 0; this.vx = 0; this.vz = 0; this.way = 0; this.mud = 0; this.wade = 0; this.box = [1, 2, -2]; this.on = false; }
  /* Neben die Fahrertür (links), sonst rechts, sonst schräg dahinter: immer auf den festesten freien Platz. false = nirgends Platz */
  leave(car, mud) {
    const [hw, front, rear] = carBox(car), yaw = car.yaw(), s = Math.sin(yaw), c = Math.cos(yaw), side = hw + 0.62; let best = 1e9, bx = 0, bz = 0;
    for (const [n, x, z] of [[0, side, 0.25], [0.25, side, front - 0.9], [0.3, side, rear + 0.9], [0.4, -side, 0.25], [0.6, -side, front - 0.9], [0.6, -side, rear + 0.9], [1, side + 0.9, 0.25], [1.2, -side - 0.9, 0.25], [1.6, 0, front + 0.7]]) {
      const wx = car.p[0] + c * x + s * z, wz = car.p[2] - s * x + c * z, y = map.hardHeight(wx, wz), deep = map.waterLevel(wx, wz) - y; map.border(wx, wz, off); if (deep > WALK.ford || off[0] || off[1] || Math.abs(y - car.p[1]) > 1.9 || this.blocked(wx, wz, car.obst)) continue;
      const cost = n + mud.thickness(wx, wz) * 5 + Math.max(0, deep) * 3; if (cost < best) { best = cost; bx = wx; bz = wz; }
    }
    if (best > 1e8) return false;
    this.p[0] = bx; this.p[2] = bz; this.p[1] = map.hardHeight(bx, bz) + mud.thickness(bx, bz) * 0.4; this.yaw = yaw; this.pace = this.vx = this.vz = this.way = 0; this.box = carBox(car); this.on = true; return true;
  }
  /* Anderes Auto oder Fahrwerk nach einem Besuch in der Garage */
  refit(car) { this.box = carBox(car); }
  /* Liegt der Punkt im Fahrzeug oder Anhänger (pad = Rand)? Für die Kamera */
  inside(x, z, car, pad) { return within(x, z, car.p, car.m, this.box[0], this.box[1], this.box[2], pad) || car.trailer.on && within(x, z, car.trailer.p, car.trailer.m, TBOX[0], TBOX[1], TBOX[2], pad); }
  blocked(x, z, obst) { const y = map.hardHeight(x, z); for (const o of obst) if (o.top > y + WALK.step && Math.hypot(o.x - x, o.z - z) < o.r + WALK.r) return true; return false; }
  /* Abstand zur Außenhaut des Autos */
  toCar(car) { const [hw, front, rear] = carBox(car), m = car.m, dx = this.p[0] - car.p[0], dz = this.p[2] - car.p[2], yaw = Math.atan2(m[2], m[8]), s = Math.sin(yaw), c = Math.cos(yaw), x = Math.abs(dx * c - dz * s), z = dx * s + dz * c; return Math.hypot(Math.max(0, x - hw), Math.max(0, z - front, rear - z)); }

  /* sx = Stick nach rechts, sy = nach vorn (−1 bis 1), look = Richtung der Kamera. lift = Höhe über dem Boden, weil ein Stamm im Weg liegt. still = steht beim Sägen */
  step(dt, sx, sy, look, car, mud, lift, still) {
    const p = this.p, l = Math.hypot(sx, sy), k = l > 1 ? 1 / l : 1, s = Math.sin(look), c = Math.cos(look); let wx = 0, wz = 0;
    if (!still && l > 0.12) { wx = (s * sy - c * sx) * k; wz = (c * sy + s * sx) * k; }
    const thick = this.mud = mud.thickness(p[0], p[2]), deep = this.wade = Math.max(0, map.waterLevel(p[0], p[2]) - map.hardHeight(p[0], p[2]));
    const heavy = (1 - 0.55 * smooth(0.04, 0.4, thick)) * (1 - 0.5 * smooth(0.1, 0.8, deep)) * (1 - 0.35 * smooth(0.02, 0.25, lift)) * (sy < -0.4 ? WALK.back : 1);
    // Bergauf kostet Tempo, ab rund 50° geht es nicht weiter
    const h0 = map.hardHeight(p[0], p[2]), w = Math.hypot(wx, wz) || 1, rise = (map.hardHeight(p[0] + wx / w * 0.4, p[2] + wz / w * 0.4) - h0) / 0.4, slope = rise > 0 ? 1 - 0.6 * smooth(0.25, 0.9, rise) - 0.4 * smooth(0.95, 1.25, rise) : 1, v = WALK.speed * heavy * slope, ease = 1 - Math.exp(-dt * 8);
    this.vx += (wx * v - this.vx) * ease; this.vz += (wz * v - this.vz) * ease; let x = p[0] + this.vx * dt, z = p[2] + this.vz * dt;
    // Zu tiefes Wasser hält auf wie eine weiche Wand
    if (map.water.length && map.waterLevel(x, z) - map.hardHeight(x, z) > WALK.ford && map.hardHeight(x, z) < h0) { x = p[0]; z = p[2]; }
    for (const o of car.obst) { const dx = x - o.x, dz = z - o.z, R = o.r + WALK.r, d2 = dx * dx + dz * dz; if (d2 < R * R && o.top > p[1] + WALK.step) { const d = Math.sqrt(d2) || 1e-3; x = o.x + dx / d * R; z = o.z + dz / d * R; } }
    spot[0] = x; spot[1] = z; const [hw, front, rear] = this.box; this.push(car.p, car.m, hw, front, rear); if (car.trailer.on) this.push(car.trailer.p, car.trailer.m, TBOX[0], TBOX[1], TBOX[2]);
    map.border(spot[0], spot[1], off); x = spot[0] - off[0]; z = spot[1] - off[1];
    const gone = Math.hypot(x - p[0], z - p[2]); this.pace = dt > 0 ? gone / dt : 0; this.way += gone; p[0] = x; p[2] = z;
    const y = map.hardHeight(x, z) + mud.thickness(x, z) * 0.4 + lift; p[1] += (y - p[1]) * (1 - Math.exp(-dt * 14));
    if (l > 0.12 && !still) { const want = Math.atan2(wx, wz), d = turn(sy < -0.4 && Math.abs(sx) < 0.75 ? look : want, this.yaw); this.yaw += clamp(d, -WALK.turn * dt, WALK.turn * dt); }
  }
  /* Schiebt den Punkt spot aus einem gedrehten Kasten zur nächsten Seite hinaus */
  push(P, m, hw, front, rear) {
    const dx = spot[0] - P[0], dz = spot[1] - P[2], l = Math.hypot(m[2], m[8]) || 1, s = m[2] / l, c = m[8] / l, x = dx * c - dz * s, z = dx * s + dz * c, r = WALK.r, a = hw + r - Math.abs(x), b = front + r - z, d = z - rear + r;
    if (a <= 0 || b <= 0 || d <= 0) return; let ox = 0, oz = 0; if (a <= b && a <= d) ox = x < 0 ? -a : a; else if (b <= d) oz = b; else oz = -d;
    spot[0] += ox * c + oz * s; spot[1] += oz * c - ox * s;
  }
  /* Dreht sich zum Arbeitsplatz hin */
  face(x, z, dt) { const d = turn(Math.atan2(x - this.p[0], z - this.p[2]), this.yaw); this.yaw += clamp(d, -WALK.turn * dt, WALK.turn * dt); }
}
