/* =====================================================================
   Wasser – reine Rechnung ohne Three.js: Widerstand, Auftrieb und Dämpfung für Auto und Anhänger.
   Die Wasserflächen mit ihrem Spiegel liefert die Karte (map.waterLevel, maps.js). Karten ohne Wasser rufen nichts davon auf.

   Grundlage ist überall die wirkliche Eintauchtiefe des einzelnen Punkts:
     Räder     bremsen mit ihrer eingetauchten Stirnfläche
     Rumpf     schiebt Wasser vor sich her: linear (Verdrängen) und quadratisch (Stau) zum Tempo gegen die Strömung
     Auftrieb  klein und nach oben begrenzt, denn Autos laufen voll. Er macht die Räder leichter, hebt aber nichts vom Grund.
   Alle Kräfte bremsen nur und wachsen stetig mit der Tiefe, deshalb kann sich nichts aufschaukeln.
   ===================================================================== */
import { G, clamp } from './config.js';
import { map } from './maps.js';

export const WATER = { stow: 560, push: 820, side: 1.8, lift: 0.4, liftDepth: 0.6, calm: 1.1, wheel: 620, wheelPush: 420 };   // N/(m²·(m/s)²), N/(m²·m/s), Faktor quer, Anteil am Gewicht je m, m, 1/s, Räder

/* Rumpfpunkte eines Körpers [x, y, z] ab Schwerpunkt: Unterboden an den Ecken und in der Mitte */
export const hullPoints = (hw, y, z0, z1) => [z0, (z0 + z1) / 2, z1].flatMap(z => [[-hw, y, z], [hw, y, z]]);

/* Wirkt auf body (Auto oder Anhänger: p, v, w, m, wheels, force). wide, mass = Breite und Masse, R, W = Rad.
   Setzt body.wade (größte Wassertiefe an den Rädern), body.wet (eingetauchter Anteil des Rumpfs, 0–1) und je Rad w.wade. */
export function wade(body, hull, wide, mass, R, W) {
  const p = body.p, v = body.v, m = body.m, w = body.w; body.wade = 0; body.wet = 0;
  const ws = body.wheels; let near = false;
  for (let n = 0; n < ws.length; n++) {
    const o = ws[n], lv = map.waterLevel(o.wx, o.wz); o.wade = 0; if (lv < -1e6) continue; near = true;
    const deep = lv - map.hardHeight(o.wx, o.wz); if (deep <= 0) continue; o.wade = deep; if (deep > body.wade) body.wade = deep;
    const d = clamp(lv - o.wy + R, 0, 2 * R); if (d <= 0) continue;
    const rx = o.wx - p[0], ry = o.wy - R * 0.5 - p[1], rz = o.wz - p[2], fl = map.flowAt(o.wx, o.wz);
    const vx = v[0] + w[1] * rz - w[2] * ry - fl[0], vz = v[2] + w[0] * ry - w[1] * rx - fl[1], sp = Math.sqrt(vx * vx + vz * vz), f = -W * d * (WATER.wheel * sp + WATER.wheelPush);
    body.force(vx * f, 0, vz * f, rx, ry, rz);
  }
  if (!near) return;
  const share = 1 / hull.length, c = map.flowAt(p[0], p[2]), fx = m[2], fz = m[8], fl = Math.sqrt(fx * fx + fz * fz) || 1, ax = fx / fl, az = fz / fl;
  for (let n = 0; n < hull.length; n++) {
    const h = hull[n], rx = m[0] * h[0] + m[1] * h[1] + m[2] * h[2], ry = m[3] * h[0] + m[4] * h[1] + m[5] * h[2], rz = m[6] * h[0] + m[7] * h[1] + m[8] * h[2], d = clamp(map.waterLevel(p[0] + rx, p[2] + rz) - p[1] - ry, 0, 1); if (d <= 0) continue;
    const vx = v[0] + w[1] * rz - w[2] * ry - c[0], vy = v[1] + w[2] * rx - w[0] * rz, vz = v[2] + w[0] * ry - w[1] * rx - c[1], lo = vx * ax + vz * az, la = vx * az - vz * ax, k = wide * d * share;
    const a = -k * lo * (WATER.stow * Math.abs(lo) + WATER.push), b = -k * WATER.side * la * (WATER.stow * Math.abs(la) + WATER.push), wet = Math.min(d, WATER.liftDepth);
    body.force(ax * a + az * b, share * mass * (G * WATER.lift * wet - WATER.calm * Math.min(1, d * 3) * vy), az * a - ax * b, rx, ry, rz); body.wet += share * Math.min(1, d * 2);
  }
}
