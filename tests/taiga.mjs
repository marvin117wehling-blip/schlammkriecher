/* Prüft die Karte „Taiga & Furt“ ohne Browser: node tests/taiga.mjs [Teil …]
   Wegenetz, Kacheln, freie Bahn, Blick der Kamera, komplette Fahrten auf allen vier Kombinationen der Gabelungen (4x4 leer und mit
   schwerem Holz), Wasserwiderstand, Bohlen, Winde im Moor und über den Fluss, Checkpoints, Reset, Kartenwechsel.
   Die Teile laufen gleichzeitig in eigenen Threads. */
import { Worker, isMainThread, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { readFileSync } from 'node:fs';
import { CARS, CARGO, PAYS, FULL, FLOOR, G, buildWinch } from '../js/config.js';
import { MAPS, map, useMap } from '../js/maps.js';
import { MudField, N, CELL } from '../js/mudpatch.js';
import { Vehicle, blocker } from '../js/physics.js';
import { createAnchors, anchorObstacles } from '../js/world.js';

const STEP = 1 / 240, PARTS = ['netz', 'blick', 'wasser', 'bohlen', 'moor', 'winde', 'ablauf', 'fahrt none 1 1', 'fahrt heavy 1 1', 'fahrt none 0 0', 'fahrt heavy 0 0', 'fahrt heavy 1 0', 'fahrt heavy 0 1', 'starter'];
if (isMainThread) {
  const want = process.argv.slice(2), list = PARTS.filter(p => !want.length || want.some(w => p.startsWith(w))), out = new Map(); let next = 0, bad = 0;
  const one = async () => { while (next < list.length) { const p = list[next++], code = await new Promise(done => { const w = new Worker(new URL(import.meta.url), { workerData: p, stdout: true }); let s = ''; w.stdout.on('data', d => s += d); w.on('error', e => { s += '  FEHL Abbruch: ' + e.stack + '\n'; }); w.on('exit', c => { out.set(p, s); done(c); }); }); if (code) bad++; } };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(4, availableParallelism())) }, one));
  for (const p of list) process.stdout.write(out.get(p)); console.log(bad ? `\n${bad} Teile mit Fehlern` : '\nAlles in Ordnung'); process.exit(bad ? 1 : 0);
}

let bad = 0; const check = (ok, text, info = '') => { if (!ok) bad++; console.log(`  ${ok ? 'ok  ' : 'FEHL'} ${text}${info ? '  – ' + info : ''}`); };
useMap('taiga'); const X = await import('../js/taiga.js'), { main, side1, side2 } = map.paths, anchors = createAnchors(map.anchors), obst = [...map.obstacles(), ...anchorObstacles(anchors)];
/* Hauptlinie, auf Wunsch mit einer der beiden Nebenlinien */
const route = (ford, moor) => { let L = main; for (const [take, S] of [[!ford, side1], [!moor, side2]]) if (take) L = [...L.filter(p => p.m < S[0].m), ...S, ...L.filter(p => p.m > S.at(-1).m)]; return L; };
function setup(key, cargo, fit, at = map.START) {
  const mud = new MudField(map.tiles), car = new Vehicle(mud, obst, anchors); car.setCar(key, fit); car.low = car.spec.canLow; car.drive = car.spec.driveMax; car.aired = car.spec.air > 0 ? 1 : 0; car.place(at.x, at.z, at.yaw); car.hitch(cargo); return { mud, car, n: 0 };
}
const tick = s => { s.car.step(STEP); if (++s.n % 4 === 0) { s.mud.relax(1 / 60); for (const p of s.mud.tiles) p.dirty = false; } };
/* Wie ein Mensch am Knopf „Nächster“: der erste freie Anker, der noch mindestens 5 m voraus liegt, sonst der erste vor dem Auto */
function reach(car) {
  const w = car.winch; w.tried.fill(0); let near = null;
  for (let k = 0; k < 8; k++) { w.scan(car); const n = w.next; if (!n) break; const d = (n.x - car.p[0]) * car.m[2] + (n.z - car.p[2]) * car.m[8]; if (d > 5) { w.tried.fill(0); return n; } if (d > 2 && !near) near = n; w.tried[w.anchors.indexOf(n)] = 1; }
  w.tried.fill(0); return near;
}
/* Fahrer: folgt der Linie, hängt nach 3 s Stillstand die Winde ein. each(m) nach jedem Schritt */
function drive(s, L, { from = 0, to = map.GOAL.m, v = 2.4, max = 700, off = null, winch = true, each = null } = {}) {
  const { car } = s, r = { t: 0, pull: 0, hooks: 0, wade: 0, tilt: 0, jolt: 0, top: 0, m: 0 }; let i = L.findIndex(p => p.m >= from), best = 0, still = 0, on = 0;
  for (; r.t < max; r.t += STEP) {
    let d = 1e9; for (let k = Math.max(0, i - 3); k < Math.min(L.length, i + 12); k++) { const q = Math.hypot(L[k].x - car.p[0], L[k].z - car.p[2]); if (q < d) { d = q; i = k; } } r.m = L[i].m; if (r.m >= to) break;
    const a = L[Math.min(L.length - 1, i + 4)], b = L[Math.min(L.length - 1, i + 5)], l = Math.hypot(b.x - a.x, b.z - a.z) || 1, o = off ? off(r.m) : 0, e = Math.atan2(a.x + (b.z - a.z) / l * o - car.p[0], a.z - (b.x - a.x) / l * o - car.p[2]) - car.yaw();
    car.input.steer = Math.max(-1, Math.min(1, Math.atan2(Math.sin(e), Math.cos(e)) * 3)); car.input.gas = Math.max(0.06, Math.min(0.8, 0.28 + (v - car.speed) * 0.5)); car.input.brake = car.speed > v + 1 ? 1 : 0;
    if (winch && still > 3 && !car.winch.anchor) { const n = reach(car); if (n) { car.winch.attach(car, n); r.hooks++; on = 0; } }
    car.input.winch = car.winch.anchor ? 1 : 0; if (car.winch.anchor) { r.pull += STEP; on += STEP; if (car.winch.dist < 3.2 || on > 25 || on > 2 && car.speed > 1.2 || car.winch.blocked && on > 3) { car.winch.detach(); still = 0; } }
    const [vx, vy, vz] = car.v; tick(s); r.jolt = Math.max(r.jolt, Math.hypot(car.v[0] - vx, car.v[1] - vy, car.v[2] - vz)); r.wade = Math.max(r.wade, car.wade); r.tilt = Math.max(r.tilt, Math.acos(Math.min(1, car.m[4])) * 57.3); r.top = Math.max(r.top, car.speed); if (each) each(r.m);
    if (!Number.isFinite(car.p[0])) { r.t = Infinity; break; } if (r.m > best + 0.25) { best = r.m; still = 0; } else still += STEP; if (still > 60) break;
  }
  car.input.gas = car.input.steer = car.input.winch = car.input.brake = 0; r.ok = r.m >= to; return r;
}
const say = r => `${r.ok ? 'am Ziel nach' : `STECKT bei m ${r.m.toFixed(0)}, nach`} ${(r.t / 60).toFixed(1)} min, Winde ${r.pull.toFixed(0)} s bei ${r.hooks} Zügen, Wattiefe bis ${r.wade.toFixed(2)} m, Neigung bis ${r.tilt.toFixed(0)}°, größter Ruck je Schritt ${r.jolt.toFixed(3)} m/s`;

const RUN = {
  netz() {
    console.log('Wegenetz');
    const len = P => P.at(-1).s; check(map.GOAL.m > 650 && map.GOAL.m < 850 && Math.abs(map.GOAL.m - map.length) < 25, 'Länge der Hauptlinie passt', `${map.GOAL.m.toFixed(0)} m bis zum Ziel, Angabe in der Garage ${map.length} m, Nebenlinien ${len(side1).toFixed(0)} und ${len(side2).toFixed(0)} m`);
    let r = 99; for (const P of [main, side1, side2]) for (let i = 3; i + 3 < P.length; i++) { const [a, b, c] = [P[i - 3], P[i], P[i + 3]], A = Math.hypot(b.x - a.x, b.z - a.z), B = Math.hypot(c.x - b.x, c.z - b.z), C = Math.hypot(c.x - a.x, c.z - a.z), s = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)) / 2; if (s > 1e-4) r = Math.min(r, A * B * C / 4 / s); }
    check(r > 14.9, 'Kurven weit genug für einen Dreiachser mit Anhänger', `engster Radius ${r.toFixed(1)} m`);
    let steep = 0; for (const P of [main, side1, side2]) for (let i = 4; i < P.length; i++) steep = Math.max(steep, Math.abs(X.land(P[i].x, P[i].z) - X.land(P[i - 4].x, P[i - 4].z)) / (P[i].s - P[i - 4].s)); check(steep < 0.36 && steep > 0.2, 'Steilhang fordert, bleibt aber fahrbar', `bis ${(steep * 100).toFixed(0)} %`);
    for (const [n, S] of [['Furt', side1], ['Moor', side2]]) { let far = 0; for (const p of S) far = Math.max(far, Math.min(...main.map(q => Math.hypot(q.x - p.x, q.z - p.z)))); const e = [S[0], S.at(-1)].map(p => Math.min(...main.map(q => Math.hypot(q.x - p.x, q.z - p.z)))); check(far > 20 && Math.max(...e) < 1.5, `Gabelung ${n}: eigene Linie, trifft an beiden Enden den Weg`, `bis ${far.toFixed(0)} m auseinander`); }
    const c = map.CHECKPOINTS; check(c.length === PAYS.taiga.cp.length && c.length >= 5 && c.length <= 7 && c.every((p, i) => !i || p.m > c[i - 1].m + 20) && c.at(-1).m < map.GOAL.m, 'Checkpoints der Reihe nach, jeder mit Belohnung', c.map(p => `${p.name} ${p.m.toFixed(0)} m`).join(', '));
    check(c.every(p => map.pitDepth(p.x, p.z) === 0 && !(map.hardHeight(p.x, p.z) < map.waterLevel(p.x, p.z)) && !(p.m > side1[0].m && p.m < side1.at(-1).m) && !(p.m > side2[0].m && p.m < side2.at(-1).m)), 'Checkpoints stehen auf festem Boden und vor oder hinter den Gabelungen, nie auf nur einer Linie');
    for (const [n, P] of [['Hauptlinie', main], ['Bohlenspur', side1], ['Hangweg', side2]]) { let d = 99, what = ''; for (const p of P) for (const o of obst) { const q = Math.hypot(o.x - p.x, o.z - p.z) - o.r; if (q < d && p.m < map.GOAL.m) { d = q; what = `${o.kind} bei ${o.x.toFixed(0)}, ${o.z.toFixed(0)}`; } } check(d > 2.6, `${n}: freie Bahn für breite Fahrzeuge`, `${(2 * d).toFixed(1)} m, engste Stelle ${what}`); }
    check(X.beyond(0, 0) < -10 && X.beyond(...[map.GOAL.x, map.GOAL.z]) < -10 && X.beyond(LEG(0), 505) < -3.5 && X.beyond(LEG(1), 505) < -3.5, 'Lager und Depot weit, Hohlweg breit genug');

    console.log('Schlammkacheln');
    const mud = new MudField(map.tiles); let edge = 0, wet = 0, below = 0, deep = 0; const has = new Set(map.tiles.map(t => t.join()));
    for (const p of mud.tiles) for (let k = 0; k <= N; k++) for (const [i, j, dx, dz] of [[0, k, -1, 0], [N, k, 1, 0], [k, 0, 0, -1], [k, N, 0, 1]]) { if (has.has([p.tx + dx, p.tz + dz].join())) continue; const x = p.x0 + i * CELL, z = p.z0 + j * CELL; edge = Math.max(edge, map.pitDepth(x, z)); wet = Math.max(wet, map.mudDepth(x, z)); }
    for (const p of mud.tiles) for (let j = 0; j < N; j += 2) for (let i = 0; i < N; i += 2) { const x = p.x0 + i * CELL, z = p.z0 + j * CELL, d = map.mudDepth(x, z); deep = Math.max(deep, d); below = Math.max(below, d - map.pitDepth(x, z)); }
    check(new Set(map.tiles.map(String)).size === map.tiles.length && map.tiles.length <= 28, 'Anzahl bleibt überschaubar', `${map.tiles.length} Kacheln, Forstweg ${MAPS.forst.tiles.length}`); check(edge < 1e-9 && wet === 0, 'Gruben laufen vor jedem offenen Rand auf null aus, keine schwebende Kante'); check(below < 0.03 && deep > 0.55, 'Moor ist tief, Schlamm steht nirgends über', `bis ${(deep * 100).toFixed(0)} cm`);
    let loose = 0; for (const P of [main, side1, side2]) for (const p of P) for (const u of [-6, -3, 0, 3, 6]) if (map.mudDepth(p.x + u, p.z) > 0 && !mud.inside(p.x + u, p.z)) loose++; check(!loose, 'kein Schlamm ohne Kachel');
    let gap = 0; for (const [z0, z1, S, U] of [[314, 376, main, X.MOOR_X]]) for (let z = z0; z < z1; z += 1) gap = Math.max(gap, Math.min(...anchors.filter(a => a.z > z + 3 && Math.abs(a.x - U) < 9).map(a => Math.hypot(a.x - U, a.z - z)))); check(gap < buildWinch({ winch: 0 }).range, 'Moor: von jeder Stelle ist ein Anker voraus in Reichweite, auch für die Start-Winde', `weitester ${gap.toFixed(1)} m, Reichweite ${buildWinch({ winch: 0 }).range} m`);
    const again = map.scatter(), twice = map.scatter(); check(again.grass.length > 2000 && twice.grass.length > 2000 && again.grass.every(o => map.pitDepth(o.x, o.z) < 0.4 && map.near(o.x, o.z).d > 2.2), 'Bewuchs lässt die Fahrspuren frei', `${again.grass.length} Büschel, ${map.scenery.bush.length} Sträucher, ${map.scenery.birch.length} Birken, ${map.scenery.pine.length + map.scenery.spruce.length} Nadelbäume, ${map.scenery.log.length} liegende Stämme`);
    let hole = 0; for (const o of map.scenery.log) for (let t = -1; t <= 1; t += 0.05) { const x = o.x + o.dx * t, z = o.z + o.dz * t; if (X.beyond(x, z) < 5 && !obst.some(q => Math.hypot(q.x - x, q.z - z) < q.r + 0.1)) hole++; } check(!hole, 'liegende Stämme sind feste Hindernisse');
  },
  async blick() {
    console.log('Blick der Verfolgerkamera');
    globalThis.innerWidth = 844; globalThis.innerHeight = 390; const { cam, moveCam, snapCam } = await import('../js/ui.js'), { CROWNS } = await import('../js/forest.js'), { Build } = await import('../js/geo.js');
    const eye = { position: { set() {} }, lookAt() {} }, crown = {}; for (const k of ['pine', 'spruce', 'birch', 'anchor']) { const b = new Build(); CROWNS[k](b, true); crown[k] = b.pos; }
    const wood = [...map.trees().filter(o => o.near), ...anchors.filter(a => a.type === 'tree').map(a => ({ x: a.x, z: a.z, s: 1, yaw: a.x * 1.7 + a.z, kind: 'anchor' }))].map(o => { const c = Math.cos(o.yaw) * o.s, s = Math.sin(o.yaw) * o.s, y = map.hardHeight(o.x, o.z) + (o.lift || 0), P = crown[o.kind], W = new Float64Array(P.length); for (let i = 0; i < P.length; i += 3) { W[i] = o.x + P[i] * c + P[i + 2] * s; W[i + 1] = y + P[i + 1] * o.s; W[i + 2] = o.z - P[i] * s + P[i + 2] * c; } return { x: o.x, z: o.z, W }; });
    const cut = (W, a, d) => { for (let i = 0; i < W.length; i += 9) { const e1x = W[i + 3] - W[i], e1y = W[i + 4] - W[i + 1], e1z = W[i + 5] - W[i + 2], e2x = W[i + 6] - W[i], e2y = W[i + 7] - W[i + 1], e2z = W[i + 8] - W[i + 2], px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x, det = e1x * px + e1y * py + e1z * pz; if (Math.abs(det) < 1e-9) continue; const tx = a[0] - W[i], ty = a[1] - W[i + 1], tz = a[2] - W[i + 2], u = (tx * px + ty * py + tz * pz) / det; if (u < 0 || u > 1) continue; const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x, v = (d[0] * qx + d[1] * qy + d[2] * qz) / det; if (v < 0 || u + v > 1) continue; const t = (e2x * qx + e2y * qy + e2z * qz) / det; if (t > 0 && t < 1) return true; } return false; };
    for (const key of ['fourby', 'ural']) { const { car } = setup(key, 'none');
    for (const cargo of ['none', 'heavy']) for (const [name, L] of [['Hauptlinie', main.filter(p => p.m > 2 && p.m < map.GOAL.m)], ['Bohlenspur', side1], ['Hangweg', side2]]) {
      car.hitch(cargo); let rays = 0, leaves = 0, trunk = 0, under = 0, lens = 99; const where = new Set();
      for (let i = 1; i < L.length; i++) {
        const p = L[i], q = L[i - 1]; car.place(p.x, p.z, Math.atan2(p.x - q.x, p.z - q.z)); snapCam(car); moveCam(eye, car, 0); const C = [cam.x, cam.y, cam.z], near = wood.filter(t => Math.hypot(t.x - C[0], t.z - C[2]) < 12), a = L[Math.min(L.length - 1, i + 7)]; if (C[1] < map.hardHeight(C[0], C[2]) + 0.4) under++;
        for (const t of near) if (Math.hypot(t.x - C[0], t.z - C[2]) < 5) for (let k = 0; k < t.W.length; k += 3) lens = Math.min(lens, Math.hypot(t.W[k] - C[0], t.W[k + 1] - C[1], t.W[k + 2] - C[2]));
        for (const g of [[car.p[0], car.p[1] + (key === 'ural' ? 1.2 : 0.9), car.p[2]], [a.x, map.hardHeight(a.x, a.z) + 0.3, a.z], ...(car.trailer.on ? [[car.trailer.p[0], car.trailer.p[1] + 0.4, car.trailer.p[2]]] : [])]) { rays++; const d = g.map((v, k) => v - C[k]); if (near.some(t => cut(t.W, C, d))) { leaves++; where.add(`${p.x.toFixed(0)}/${p.z.toFixed(0)}`); } if (blocker(obst, ...C, ...g, 0, null)) trunk++; }
      }
      check(leaves / rays < 0.01 && trunk / rays < 0.04 && !under && lens > 0.6, (key === 'ural' ? 'Dreiachser, ' : '') + name + (cargo === 'none' ? '' : ' mit Anhänger'), `${rays} Blicke, durch Zweige ${leaves}, hinter Stamm oder Fels ${trunk}, nächstes Blatt ${lens > 90 ? 'über 5' : lens.toFixed(1)} m${where.size ? ', bei ' + [...where].slice(0, 8).join(' ') : ''}`);
    } }
  },
  wasser() {
    console.log('Wasser');
    // gleiches Gas in der Furt und auf trockenem, ebenem Boden: Endtempo vergleichen
    const steady = (cargo, wet) => { const keep = map.waterLevel; map.waterLevel = wet ? keep : () => -Infinity; const s = setup('fourby', cargo, undefined, { x: X.FORD_X, z: 108, yaw: 0 }); let v = 0, n = 0, d = 0, top = 0; for (let k = 0; k < 2400 && s.car.p[2] < 122; k++) { s.car.input.gas = 0.55; s.car.input.steer = Math.max(-1, Math.min(1, (X.FORD_X - s.car.p[0]) * 0.4 - s.car.yaw() * 2)); tick(s); if (s.car.p[2] > 114) { v += s.car.speed; n++; d = Math.max(d, s.car.wade); } top = Math.max(top, Math.abs(s.car.v[1])); } map.waterLevel = keep; return { v: v / n, d, top }; };
    for (const cargo of ['none', 'heavy']) { const a = steady(cargo, false), b = steady(cargo, true); check(b.v < a.v * 0.85 && b.v > a.v * 0.35 && b.d > 0.55 && b.d < 0.85, `${CARGO[cargo].label}: das Wasser bremst spürbar, hält aber nicht fest`, `${(a.v * 3.6).toFixed(1)} → ${(b.v * 3.6).toFixed(1)} km/h bei ${b.d.toFixed(2)} m Wattiefe`); }
    { // Tiefe entscheidet: Schub nötig für 1,5 m/s bei verschiedener Wassertiefe
      const keep = map.waterLevel, need = d => { const s = setup('fourby', 'none', undefined, { x: 20.48, z: 402, yaw: 0 }), { car } = s; for (let k = 0; k < 240; k++) tick(s); const g = map.hardHeight(car.p[0], car.p[2]); map.waterLevel = () => g + d; const f = [0, 0, 0], real = car.force; car.v[2] = 1.5; let sum = 0; car.force = (x, y, z, ...r) => { f[1] += y; sum += z; }; WADE(car); car.force = real; map.waterLevel = keep; return [-sum, f[1]]; };
      const { wade } = WATER_MOD, WADE = car => wade(car, car.hull, car.spec.size[0], car.spec.mass, car.spec.R, car.spec.W), list = [0.1, 0.3, 0.5, 0.7, 0.9].map(need), w = CARS.fourby.mass * G;
      check(list.every((v, i) => !i || v[0] > list[i - 1][0]) && list[0][0] < list[4][0] * 0.3, 'Widerstand wächst mit der Eintauchtiefe', list.map(v => v[0].toFixed(0) + ' N').join(' → ')); check(list.every(v => v[1] >= -1 && v[1] < 0.3 * w), 'Auftrieb bleibt dezent', list.map(v => (v[1] / w * 100).toFixed(0) + ' %').join(' → '));
    }
    { const s = setup('fourby', 'heavy', undefined, { x: X.FORD_X, z: 118, yaw: 0 }); for (let k = 0; k < 1200; k++) tick(s); const a = [...s.car.p]; let v = 0; for (let k = 0; k < 2400; k++) { tick(s); v = Math.max(v, Math.hypot(...s.car.v), Math.hypot(...s.car.trailer.v)); } check(v < 0.06 && Math.hypot(s.car.p[0] - a[0], s.car.p[2] - a[2]) < 0.1, 'Gespann steht ruhig mitten in der Strömung', `höchstens ${(v * 100).toFixed(1)} cm/s`); }
    { const s = setup('fourby', 'none', undefined, { x: X.FORD_X, z: 104, yaw: 0 }); s.car.low = false; let top = 0, air = 0; for (let k = 0; k < 1200; k++) { s.car.input.gas = 1; const y = s.car.v[1]; tick(s); air = Math.max(air, Math.abs(s.car.v[1] - y)); top = Math.max(top, s.car.speed); } check(air < 0.4 && Number.isFinite(top), 'mit Vollgas ins Wasser bleibt alles stabil', `${(top * 3.6).toFixed(0)} km/h, größter Schritt ${air.toFixed(2)} m/s`); }
    check(map.floor(X.FORD_X, 118) === FLOOR.gravel && map.floor(X.SHALLOW_X, 118) === FLOOR.wood && map.floor(0, 20) === FLOOR.earth && map.floor(X.LEG2_X, 510) === FLOOR.rock, 'Untergrund: Kies, Holz, Erde, Fels'); const depth = x => map.waterLevel(x, 118) - map.groundHeight(x, 118); check(depth(X.FORD_X) > 0.55 && depth(X.FORD_X) < 0.8 && depth(X.SHALLOW_X) < 0.45 && map.hardHeight(X.SHALLOW_X, 118.1) > -0.2, 'Furt tief, Ausweichspur flach', `${depth(X.FORD_X).toFixed(2)} m gegen ${depth(X.SHALLOW_X).toFixed(2)} m, dort liegen Bohlen knapp unter dem Wasser`);
  },
  bohlen() {
    console.log('Knüppeldamm');
    for (const [name, L, z0, z1] of [['Knüppeldamm', route(1, 1), 418, 455], ['Bohlenspur im Fluss', route(0, 1), 103, 134]]) for (const cargo of ['none', 'heavy']) for (const v of [2, 5]) {
      const a = L.reduce((p, q) => Math.abs(q.z - z0 + 9) < Math.abs(p.z - z0 + 9) && q.x > 5 ? q : p), b = L.reduce((p, q) => Math.abs(q.z - z1 - 6) < Math.abs(p.z - z1 - 6) && q.x > 5 ? q : p), s = setup('fourby', cargo, undefined, { x: a.x, z: a.z, yaw: 0 }); s.car.low = v < 3; let lo = 9, hi = -9, jump = 0, tj = 0, wood = 0, y = 0, ty = 0;
      const r = drive(s, L, { from: a.m, to: b.m, v, max: 80, winch: false, each: () => { const { car } = s, t = car.trailer; if (car.p[2] > z0 && car.p[2] < z1) { for (const w of car.wheels) { lo = Math.min(lo, w.comp); hi = Math.max(hi, w.comp); if (map.floor(w.wx, w.wz) === FLOOR.wood) wood++; } jump = Math.max(jump, Math.abs(car.v[1] - y)); if (t.on) tj = Math.max(tj, Math.abs(t.v[1] - ty)); } y = car.v[1]; ty = t.v[1]; } });
      check(r.ok && wood > 1000 && hi - lo > 0.06 && jump < 0.15 && tj < 0.2 && r.tilt < 18, `${name}, ${CARGO[cargo].label}, ${v} m/s: Federn arbeiten, kein Sprung`, `Federweg ${((hi - lo) * 100).toFixed(0)} cm, größter Schritt ${jump.toFixed(3)} m/s${tj ? `, Anhänger ${tj.toFixed(3)} m/s` : ''}, Neigung ${r.tilt.toFixed(0)}°`);
    }
    let step = 0; for (const d of map.decks) for (let z = d.z0; z < d.z1; z += 0.01) for (const u of [-1, 0, 1]) step = Math.max(step, Math.abs(map.hardHeight(d.x + u, z + 0.01) - map.hardHeight(d.x + u, z))); check(step < 0.08, 'Oberfläche der Bohlen ist stetig, an den Enden nur eine kleine Kante', `höchstens ${(step * 1000).toFixed(0)} mm je cm`); check(map.decks[1].half >= 2.1 && map.decks[0].half >= 1.7, 'breit genug für den späteren Dreiachser', map.decks.map(d => (d.half * 2).toFixed(1) + ' m').join(' und '));
  },
  moor() {
    console.log('Moorlinie'); const a = main.find(p => p.z > 311 && p.x > 24), b = main.find(p => p.m > a.m && p.z > 378), NEW = { tyre: 0, lift: 0, drive: 0, low: 0, air: 0, winch: 0 };
    const go = (key, cargo, fit, aired) => { const s = setup(key, cargo, fit, { x: a.x, z: a.z, yaw: 0 }); s.car.aired = aired; return drive(s, main, { from: a.m, to: b.m, max: 560 }); };
    const solo = go('fourby', 'none', undefined, 1); check(solo.ok && !solo.hooks, '4x4 im Vollausbau mit wenig Luft wühlt sich allein durch', say(solo));
    for (const [name, ...arg] of [['schweres Holz mit vollem Reifendruck', 'fourby', 'heavy', undefined, 0], ['4x4 ab Werk mit Start-Winde', 'fourby', 'none', NEW, 0], ['Starter mit Allrad', 'starter', 'none', { ...NEW, tyre: 1, drive: 1, lift: 1 }, 0]]) { const r = go(...arg); check(r.ok && r.hooks > 0, `${name}: braucht die Winde und kommt durch`, say(r)); }
  },
  winde() {
    console.log('Winde');
    for (const cargo of ['none', 'heavy']) { // im tiefen Moor ohne Gas, von Anker zu Anker
      const s = setup('fourby', cargo, undefined, { x: X.MOOR_X, z: 330, yaw: 0 }), { car } = s; for (let k = 0; k < 480; k++) tick(s); const z = car.p[2]; let hooks = 0, rough = 0, last = 0;
      for (let k = 0; k < 240 * 90 && car.p[2] < 352; k++) { if (!car.winch.anchor || car.winch.dist < 3.5) { car.winch.detach(); car.input.winch = 0; tick(s); car.winch.scan(car); const n = car.winch.next; if (!n || n.z < car.p[2]) break; car.winch.attach(car, n); hooks++; last = 0; } car.input.winch = 1; car.input.gas = 0; car.input.steer = Math.max(-1, Math.min(1, (X.MOOR_X - car.p[0]) * 0.3 - car.yaw() * 2)); tick(s); rough = Math.max(rough, Math.abs(car.winch.tension - last)); last = car.winch.tension; }
      check(car.p[2] > z + 8 && hooks >= 1 && rough < 1500, `${CARGO[cargo].label}: zieht sich durch das Moor`, `${(car.p[2] - z).toFixed(1)} m mit ${hooks} Ankern, größter Sprung je Schritt ${rough.toFixed(0)} N`);
    }
    { // Seil über den Fluss
      const s = setup('fourby', 'none', undefined, { x: X.FORD_X, z: 119, yaw: 0 }), { car } = s; for (let k = 0; k < 480; k++) tick(s); const a = anchors.find(o => o.name === 'Birke am Ufer'), z = car.p[2]; car.winch.scan(car); check(car.winch.next !== null, 'Anker am anderen Ufer aus der Flussmitte erreichbar', car.winch.next?.name); car.winch.attach(car, a); tick(s); for (let k = 0; k < 240 * 25 && car.winch.anchor; k++) { car.input.winch = 1; tick(s); } check(car.p[2] - z > 6 && !car.winch.blocked, 'zieht ohne Gas aus dem Wasser', `${(car.p[2] - z).toFixed(1)} m`);
    }
    { const o = map.scenery.rock.find(r => X.beyond(r.x, r.z) < 3 && r.z > 480), b = blocker(obst, o.x - 4, map.hardHeight(o.x, o.z) + 0.5, o.z, o.x + 4, map.hardHeight(o.x, o.z) + 0.5, o.z, 0.1, null); check(b?.kind === 'Fels', 'Fels am Anstieg versperrt das Seil', b?.kind); }
    { // quer über die Böschung: Gelände versperrt
      const s = setup('fourby', 'none', undefined, { x: X.LEG1_X, z: 505, yaw: Math.PI / 2 }), { car } = s; for (let k = 0; k < 240; k++) tick(s); const far = createAnchors([{ name: 'hinter dem Hang', x: X.LEG1_X + 17, z: 505, h: 0.2 }])[0]; far.y = map.hardHeight(X.LEG1_X, 505) + 0.6; car.winch.setAnchors([far]); car.winch.scan(car); check(!car.winch.next, 'Böschung zwischen Auto und Anker wird erkannt', car.winch.hiddenBy?.kind || 'außer Reichweite');
    }
  },
  ablauf() {
    console.log('Checkpoints, Reset, Wechsel');
    for (const [f, m] of [[1, 1], [0, 0], [1, 0], [0, 1]]) { const t = new map.Trip(), got = []; for (const p of route(f, m)) { const e = t.update(p.x, p.z); if (e) got.push(e === 'goal' ? 'Ziel' : e.name); } check(got.join() === [...map.CHECKPOINTS.map(c => c.name), 'Ziel'].join() && t.arrived, `${f ? 'Furt' : 'Bohlenspur'} und ${m ? 'Moor' : 'Hangweg'}: alle Checkpoints der Reihe nach`); }
    { const t = new map.Trip(); t.update(0, 0); check(t.cp === -1 && t.spot === map.START, 'am Start ist noch nichts erreicht'); t.update(30, 512); check(t.cp < 5, 'Hang zwischen den Schenkeln zählt nicht als Abkürzung', `cp ${t.cp}`); }
    let worst = 0, bend = 0, push = 0; for (const c of [map.START, ...map.CHECKPOINTS]) { // mitten aus dem Schwung zurück
      const s = setup('fourby', 'heavy', undefined, map.CHECKPOINTS[2]); for (let k = 0; k < 700; k++) { s.car.input.gas = 0.9; s.car.input.steer = Math.sin(k / 90); tick(s); } s.car.input.gas = s.car.input.steer = 0; s.car.place(c.x, c.z, c.yaw); const t = s.car.trailer; bend = Math.max(bend, Math.abs(t.bend)); push = Math.max(push, Math.hypot(...s.car.v), Math.hypot(...t.v), Math.hypot(...t.w)); const a = [...s.car.p]; for (let k = 0; k < 720; k++) tick(s); worst = Math.max(worst, Math.hypot(s.car.p[0] - a[0], s.car.p[2] - a[2])); if (t.key !== 'heavy') worst = 99; }
    check(push === 0 && bend < 0.02 && worst < 0.25, 'Reset: Gespann gerade, ohne Restschwung, bleibt stehen', `größter Versatz ${(worst * 100).toFixed(0)} cm`);
    { const s = setup('fourby', 'none', undefined, { x: X.MOOR_X, z: 320, yaw: 0 }), fresh = new MudField(map.tiles); drive(s, main, { from: main.find(p => p.z > 319 && p.x > 20).m, to: 380, max: 30 }); const same = () => s.mud.tiles.every((p, n) => p.t.every((v, k) => Math.abs(v - fresh.tiles[n].t[k]) < 1e-6)); const a = same(); s.mud.reset(); check(!a && same(), 'langer Reset glättet alle Schlammkacheln'); }
    { const s = setup('fourby', 'heavy', undefined, { x: X.DAM_X, z: 432, yaw: 0 }); for (let k = 0; k < 240; k++) tick(s); s.car.hitch('none'); let v = 0; for (let k = 0; k < 480; k++) { tick(s); v = Math.max(v, Math.abs(s.car.v[1])); } check(!s.car.trailer.on && v < 0.3, 'Abkuppeln auf den Bohlen: Auto bleibt ruhig'); }
    { // App-Wechsel: halt() und Winde lösen mitten im Fluss
      const s = setup('fourby', 'heavy', undefined, { x: X.FORD_X, z: 112, yaw: 0 }); for (let k = 0; k < 480; k++) { s.car.input.gas = 0.6; tick(s); } s.car.winch.detach(); s.car.halt(); s.car.input.gas = 0; const a = [...s.car.p]; for (let k = 0; k < 480; k++) tick(s); check(Math.hypot(s.car.p[0] - a[0], s.car.p[2] - a[2]) < 0.4, 'App-Wechsel im Wasser: Gespann bleibt stehen'); }
    { // Kartenwechsel mit demselben Auto: danach fährt der Forstweg wie mit einem frischen Auto
      const lap = car => { car.setCar('fourby'); car.low = true; car.drive = 2; car.aired = 0; for (const w of car.wheels) w.clog = 0; car.place(map.START.x, map.START.z, map.START.yaw); let n = 0; for (; n < 4800; n++) { car.input.gas = 0.5; car.input.steer = 0; car.step(STEP); if (n % 4 === 3) car.mud.relax(1 / 60); } return [...car.p, ...car.v].join(); };
      const s = setup('fourby', 'heavy'); s.car.input.gas = 0.7; for (let k = 0; k < 900; k++) tick(s); s.car.winch.scan(s.car); useMap('forst'); const A = createAnchors(map.anchors), O = [...map.obstacles(), ...anchorObstacles(A)]; s.car.enter(new MudField(map.tiles), O, A); check(!s.car.trailer.on && !s.car.winch.anchor && Math.hypot(...s.car.v) === 0 && s.car.winch.anchors === A, 'Kartenwechsel: Anhänger ab, Winde los, kein Schwung'); const a = lap(s.car), b = lap(new Vehicle(new MudField(map.tiles), O, A)); check(a === b, 'danach fährt der Forstweg bitgleich wie mit einem frischen Auto'); useMap('taiga');
    }
    const src = readFileSync(new URL('../js/taiga.js', import.meta.url), 'utf8') + readFileSync(new URL('../js/maps.js', import.meta.url), 'utf8') + readFileSync(new URL('../js/water.js', import.meta.url), 'utf8'); check(!/from 'three'|document\.|window\./.test(src), 'Kartendaten und Wasser ohne Three.js und DOM');
  },
  fahrt(cargo, f, m) {
    const s = setup('fourby', cargo), r = drive(s, route(+f, +m)); console.log(`Durchfahrt 4x4, ${CARGO[cargo].label}, ${+f ? 'Furt' : 'Bohlenspur'} und ${+m ? 'Moor' : 'Hangweg'}`); check(r.ok && r.jolt < 0.3 && r.tilt < 38 && s.car.trailer.key === cargo, 'kommt an', say(r));
    if (!+f) check(r.wade < 0.3, 'Bohlenspur bleibt flach');
  },
  starter() {
    console.log('Starter ab Werk'); const NEW = { tyre: 0, lift: 0, drive: 0, low: 0, air: 0, winch: 0 }, lane = m => m > 515 && m < 565 ? X.RUT_U : m > 600 && m < 640 ? -X.RUT_U : 0;
    const r = drive(setup('starter', 'none', NEW), route(0, 0), { off: lane, max: 900 }); check(r.ok, 'schafft die leichte Linie mit Winde und neben den Rillen: keine Sackgasse', say(r));
    const t = drive(setup('starter', 'light', FULL.starter), route(0, 0), { off: lane, max: 900 }); check(t.ok, 'voll ausgebaut auch mit leichtem Holz', say(t));
  }
};
const WATER_MOD = await import('../js/water.js'), LEG = n => n ? X.LEG2_X : X.LEG1_X;
const [part, ...arg] = workerData.split(' '); await RUN[part](...arg); process.exitCode = bad ? 1 : 0;
