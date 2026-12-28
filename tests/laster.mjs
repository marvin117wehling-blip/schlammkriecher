/* Prüft den Dreiachser „Taiga 6x6“ ohne Browser: node tests/laster.mjs [Teil …]
   Radlasten, Kupplung und Windenöse am Modell, Wendekreis, Bodenkontakt aller sechs Räder, Schlamm je Rad, Wasser, Wirkung der Teile,
   Reset und App-Wechsel, komplette Fahrten auf beiden Karten. Die Teile laufen gleichzeitig in eigenen Threads. */
import { Worker, isMainThread, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { CARS, CARGO, TRAILER, WINCH, FULL, G } from '../js/config.js';
import { map, useMap } from '../js/maps.js';
import { MudField } from '../js/mudpatch.js';
import { Vehicle } from '../js/physics.js';
import { createAnchors, anchorObstacles } from '../js/world.js';
import * as T from '../js/track.js';
import * as X from '../js/taiga.js';

const STEP = 1 / 240, DEG = 57.3, KEY = 'ural', NEW = { tyre: 0, lift: 0, drive: 0, low: 0, air: 0, winch: 0 };
/* Fahrten: Karte, Ausbau, Ladung, Linie (Taiga: Furt, Moor · Forstweg: Mittelsteg statt Rillen) */
const RUNS = ['none', 'heavy'].flatMap(c => [`fahrt taiga voll ${c} 1 1`, `fahrt taiga voll ${c} 0 0`, `fahrt forst voll ${c} 0`, `fahrt forst voll ${c} 1`, `fahrt forst werk ${c} 0`, `fahrt taiga werk ${c} 0 0`]);
const PARTS = ['stand', 'modell', 'kontakt', 'schlamm', 'wasser', 'teile', 'ablauf', 'fahrt taiga werk heavy 1 1', ...RUNS];
if (isMainThread) {
  const want = process.argv.slice(2), list = PARTS.filter(p => !want.length || want.some(w => p.startsWith(w))), out = new Map(), order = [...list].sort((a, b) => b.includes('werk heavy 1 1') - a.includes('werk heavy 1 1')); let next = 0, bad = 0;
  const one = async () => { while (next < order.length) { const p = order[next++], code = await new Promise(done => { const w = new Worker(new URL(import.meta.url), { workerData: p, stdout: true }); let s = ''; w.stdout.on('data', d => s += d); w.on('error', e => { s += '  FEHL Abbruch: ' + e.stack + '\n'; }); w.on('exit', c => { setImmediate(() => { out.set(p, s); done(c); }); }); }); if (code) bad++; } };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(4, availableParallelism())) }, one));
  for (const p of list) process.stdout.write(out.get(p)); console.log(bad ? `\n${bad} Teile mit Fehlern` : '\nAlles in Ordnung'); process.exit(bad ? 1 : 0);
}

/* Ersatz für die drei Formen, die geo.js aus Three.js braucht: Umriss vorn und hinten mit den richtigen Maßen, das Innere als einfacher Fächer */
class Outline { constructor(p) { this.p = p; this.holes = []; } }
const FORMS = { Vector2: class { constructor(x, y) { this.x = x; this.y = y; } }, Shape: Outline, Path: Outline, ExtrudeGeometry: class {
  constructor({ p }, { depth, bevelThickness: b }) { const a = [], n = p.length; for (let k = 0; k < n; k++) { const q = p[k], r = p[(k + 1) % n]; a.push(q.x, q.y, -b, r.x, r.y, -b, r.x, r.y, depth + b, q.x, q.y, -b, r.x, r.y, depth + b, q.x, q.y, depth + b); for (const z of [-b, depth + b]) a.push(p[0].x, p[0].y, z, q.x, q.y, z, r.x, r.y, z); } this.attributes = { position: { array: a } }; }
  dispose() {}
} };

let bad = 0; const check = (ok, text, info = '') => { if (!ok) bad++; console.log(`  ${ok ? 'ok  ' : 'FEHL'} ${text}${info ? '  – ' + info : ''}`); };
let anchors = [], obst = [];
const load = key => { useMap(key); anchors = createAnchors(map.anchors); obst = [...map.obstacles(), ...anchorObstacles(anchors)]; };
function setup(key, cargo, fit, at = map.START) {
  const mud = new MudField(map.tiles), car = new Vehicle(mud, obst, anchors); car.setCar(key, fit); car.low = car.spec.canLow; car.drive = car.spec.driveMax; car.aired = car.spec.air > 0 ? 1 : 0; car.place(at.x, at.z, at.yaw); car.hitch(cargo); return { mud, car, n: 0 };
}
const tick = s => { s.car.step(STEP); if (++s.n % 4 === 0) { s.mud.relax(1 / 60); for (const p of s.mud.tiles) p.dirty = false; } };
/* Ebener, trockener Prüfplatz ohne Grenzen */
function flat(key, fit) {
  map.hardHeight = map.groundHeight = () => 0; map.border = (x, z, o) => { o[0] = o[1] = 0; };
  const car = new Vehicle(new MudField([[0, -60]]), [], []); car.setCar(key, fit); car.drive = Math.min(1, car.spec.driveMax); car.place(0, 0, 0); for (let n = 0; n < 960; n++) car.step(STEP); return car;
}
const local = (car, w) => { const d = [w[0] - car.p[0], w[1] - car.p[1], w[2] - car.p[2]], m = car.m; return [0, 1, 2].map(k => m[k] * d[0] + m[k + 3] * d[1] + m[k + 6] * d[2]); };
const line = (a, b, c) => { let L = map.paths.main; for (const [take, S] of [[!a, map.paths.side1], [!b, map.paths.side2]]) if (take) L = [...L.filter(p => p.m < S[0].m), ...S, ...L.filter(p => p.m > S.at(-1).m)]; return L; };
const forst = crest => { const L = []; for (let z = 0; z < T.GOAL.z + 12; z += 0.5) L.push({ x: crest && z > 230 ? T.at(z, T.crestU(z)) : crest && z > 60 && z < 123 ? T.bypassX(z) : T.pathX(z), z, m: z }); return L; };
function reach(car) {
  const w = car.winch; w.tried.fill(0); let near = null;
  for (let k = 0; k < 8; k++) { w.scan(car); const n = w.next; if (!n) break; const d = (n.x - car.p[0]) * car.m[2] + (n.z - car.p[2]) * car.m[8]; if (d > 5) { w.tried.fill(0); return n; } if (d > 2 && !near) near = n; w.tried[w.anchors.indexOf(n)] = 1; }
  w.tried.fill(0); return near;
}
/* Fahrer wie in taiga.mjs. Beim langen Auto zählt die Vorderachse: Wer von der Mitte aus lenkt, schneidet jede Kurve */
function drive(s, L, { from = 0, to, v = 2.4, max = 900, winch = true, each = null } = {}) {
  const { car } = s, r = { t: 0, pull: 0, hooks: 0, wade: 0, tilt: 0, jolt: 0, side: 0, m: 0 }, ahead = map.key === 'taiga' ? 6 : 10; let i = L.findIndex(p => p.m >= from), best = 0, still = 0, on = 0;
  for (; r.t < max; r.t += STEP) {
    let d = 1e9; for (let k = Math.max(0, i - 3); k < Math.min(L.length, i + 12); k++) { const q = Math.hypot(L[k].x - car.p[0], L[k].z - car.p[2]); if (q < d) { d = q; i = k; } } r.m = L[i].m; r.side = Math.max(r.side, d); if (r.m >= to) break;
    const a = L[Math.min(L.length - 1, i + ahead)], F = car.wheels[0].az * 0.6, e = Math.atan2(a.x - car.p[0] - car.m[2] * F, a.z - car.p[2] - car.m[8] * F) - car.yaw();
    car.input.steer = Math.max(-1, Math.min(1, Math.atan2(Math.sin(e), Math.cos(e)) * 3)); car.input.gas = Math.max(0.06, Math.min(0.8, 0.28 + (v - car.speed) * 0.5)); car.input.brake = car.speed > v + 1 ? 1 : 0;
    if (winch && still > 3 && !car.winch.anchor) { const n = reach(car); if (n) { car.winch.attach(car, n); r.hooks++; on = 0; } }
    car.input.winch = car.winch.anchor ? 1 : 0; if (car.winch.anchor) { r.pull += STEP; on += STEP; if (car.winch.dist < 3.2 || on > 25 || on > 2 && car.speed > 1.2 || car.winch.blocked && on > 3) { car.winch.detach(); still = 0; } }
    const [vx, vy, vz] = car.v; tick(s); r.jolt = Math.max(r.jolt, Math.hypot(car.v[0] - vx, car.v[1] - vy, car.v[2] - vz)); r.wade = Math.max(r.wade, car.wade); r.tilt = Math.max(r.tilt, Math.acos(Math.min(1, car.m[4])) * DEG); if (each) each(r.m);
    if (!Number.isFinite(car.p[0])) { r.t = Infinity; break; } if (r.m > best + 0.25) { best = r.m; still = 0; } else still += STEP; if (still > 60) break;
  }
  car.input.gas = car.input.steer = car.input.winch = car.input.brake = 0; r.ok = r.m >= to; return r;
}
const say = r => `${r.ok ? 'am Ziel nach' : `STECKT bei m ${r.m.toFixed(0)}, nach`} ${(r.t / 60).toFixed(1)} min, Winde ${r.pull.toFixed(0)} s bei ${r.hooks} Zügen, Wattiefe bis ${r.wade.toFixed(2)} m, Neigung bis ${r.tilt.toFixed(0)}°, größter Ruck je Schritt ${r.jolt.toFixed(3)} m/s`;

const RUN = {
  stand() {
    console.log('Ebener Platz'); const out = {};
    for (const key in CARS) {
      const car = flat(key), s = car.spec, m = car.m, N = car.wheels.map(w => w.N), [y, back] = TRAILER.hitch[key]; car.winch.locate(car);
      const o = out[key] = { car, N, ball: car.p[1] + m[4] * y + m[5] * (car.rearZ - back), eye: car.winch.y, pitch: Math.asin(m[5]) * DEG };
      const xs = [], zs = []; let lock = 0; for (let n = 0; n < 240 * 50; n++) { car.input.steer = 1; car.input.gas = Math.max(0, 0.3 + (2 - car.speed) * 0.5); car.step(STEP); if (!lock && car.steer > s.steer * 0.8) lock = n * STEP; if (n > 240 * 25) { xs.push(car.p[0]); zs.push(car.p[2]); } }
      o.circle = Math.max(...xs) - Math.min(...xs) + s.size[0]; o.lock = lock; car.place(0, 0, 0); car.input.steer = 0; car.low = false; car.input.gas = 1; o.t = 0; for (; o.t < 30 && car.speed < 5; o.t += STEP) car.step(STEP);
    }
    const u = out.ural, f = out.fourby, w = CARS.ural.mass * G, sum = u.N.reduce((a, b) => a + b);
    check(u.N.length === 6 && f.N.length === 4 && out.starter.N.length === 4, 'sechs Räder am Dreiachser, vier an den anderen');
    check(Math.abs(sum / w - 1) < 0.01 && Math.max(...u.N.slice(2)) - Math.min(...u.N.slice(2)) < 0.03 * u.N[2] && Math.abs(u.pitch) < 0.5, 'Räder tragen zusammen genau das Gewicht, das Tandem teilt sich die Last gleich', u.N.map(v => Math.round(v)).join(' / ') + ' N');
    check(Math.abs(u.ball - TRAILER.coupler) < 0.045 && Math.abs(u.ball - f.ball) < 0.04, 'Kugelkopf sitzt auf Höhe der Deichsel', `${(u.ball * 100).toFixed(1)} cm, 4x4 ${(f.ball * 100).toFixed(1)} cm, Deichsel ${TRAILER.coupler * 100} cm`);
    check(u.circle > f.circle * 1.4 && u.circle < 24 && u.lock > f.lock * 1.3, 'deutlich weiterer Wendekreis, trägere Lenkung', `${u.circle.toFixed(1)} m gegen ${f.circle.toFixed(1)} m, Einschlag in ${u.lock.toFixed(2)} s gegen ${f.lock.toFixed(2)} s`);
    check(u.t > f.t * 1.15 && u.t < 6, 'beschleunigt behäbiger', `0 bis 18 km/h in ${u.t.toFixed(1)} s gegen ${f.t.toFixed(1)} s`);
  },
  async modell() {
    console.log('Modell und Physik');
    const { Build, setThree } = await import('../js/geo.js'), { buildUral, buildUralKit, STACK } = await import('../js/ural.js'), { buildFrame, buildLogs } = await import('../js/vehicles.js'), s = CARS.ural, half = s.size.map(v => v / 2); setThree(FORMS);
    const mk = () => Object.fromEntries(['paint', 'trim', 'metal', 'lamp', 'glass'].map(k => [k, new Build()])), P = mk(), B = buildUral(s, P), each = (b, f) => { for (let n = 0; n < b.pos.length; n += 3) f(b.pos[n], b.pos[n + 1], b.pos[n + 2]); };
    const box = [9, -9, 9, -9, 9, -9]; for (const k in P) each(P[k], (x, y, z) => { [x, y, z].forEach((v, a) => { box[a * 2] = Math.min(box[a * 2], v); box[a * 2 + 1] = Math.max(box[a * 2 + 1], v); }); });
    check(Object.values(P).every(b => b.pos.length && [...b.pos].every(Number.isFinite)), 'alle Teile haben gültige Ecken', `${Object.values(P).reduce((n, b) => n + b.pos.length / 9, 0)} Dreiecke ohne Räder`);
    check(Math.abs(box[5] - box[4] - s.size[1]) < 0.15 && box[1] < half[0] + 0.2 && box[3] + s.comH > s.size[2] - 0.15, 'Maße passen zur Physik', `${(box[5] - box[4]).toFixed(2)} m lang, mit Spiegeln ${(box[1] * 2).toFixed(2)} m breit, ${(box[3] + s.comH).toFixed(2)} m hoch`);
    let belly = 9; for (const k of ['trim', 'metal', 'paint']) each(P[k], (x, y, z) => { if (Math.abs(x) < 0.3 && z < 2.5 && z > -2.2) belly = Math.min(belly, y); }); check(Math.abs(belly + s.comH - s.clear) < 0.06, 'Unterboden im Modell liegt auf der Bodenfreiheit der Physik', `${((belly + s.comH) * 100).toFixed(0)} cm gegen ${s.clear * 100} cm`);
    const [ty, tz] = WINCH.mount.ural, eyeZ = B.zf + tz; for (const strong of [false, true]) { const K = mk(); buildUralKit(s, B, K, [ty, tz], strong, true); let front = -9; for (const b of [P.trim, P.metal, K.trim, K.metal]) each(b, (x, y, z) => { if (Math.abs(x) < 0.2) front = Math.max(front, z); }); check(front - eyeZ < 0.07 && front - eyeZ > -0.02 && Math.abs(eyeZ - 2.76) < 0.08, `Windenöse sitzt vorn an der Stoßstange, Winde ${strong ? 'verstärkt' : 'ab Werk'}`, `Öse bei ${eyeZ.toFixed(2)} m, vorderstes Teil ${front.toFixed(2)} m`); }
    let stack = 9; each(P.metal, (x, y, z) => { stack = Math.min(stack, Math.hypot(x - STACK[0], y - STACK[1], z - STACK[2])); }); check(stack < 0.06, 'Rauch kommt aus dem Auspuffrohr');
    // Anhänger bis zum Anschlag geknickt, verdreht und genickt: kein Teil berührt Pritsche, Leuchten, Lappen oder Hinterräder
    const [hy, back] = TRAILER.hitch.ural, zr = -s.wheelBase * s.frontShare - s.tandem / 2, bz = zr - back;
    /* Heck des LKW als Raster: hinterster Punkt je 5-cm-Feld. fill tastet jede Fläche ab, nicht nur die Ecken */
    const rear = new Map(), cell = (x, y) => Math.round(x / 0.05) * 1000 + Math.round(y / 0.05), fill = (b, f) => { const p = b.pos; for (let n = 0; n < p.length; n += 9) { const m = Math.min(12, 1 + Math.ceil(Math.max(Math.hypot(p[n] - p[n + 3], p[n + 1] - p[n + 4], p[n + 2] - p[n + 5]), Math.hypot(p[n] - p[n + 6], p[n + 1] - p[n + 7], p[n + 2] - p[n + 8])) / 0.07)); for (let i = 0; i <= m; i++) for (let j = 0; j <= m - i; j++) { const u = i / m, v = j / m, w = 1 - u - v; f(p[n] * w + p[n + 3] * u + p[n + 6] * v, p[n + 1] * w + p[n + 4] * u + p[n + 7] * v, p[n + 2] * w + p[n + 5] * u + p[n + 8] * v); } } };
    for (const k in P) fill(P[k], (x, y, z) => { if (z > -2.3 || Math.abs(x) < 0.16 && y < -0.05) return; const q = cell(x, y); rear.set(q, Math.min(rear.get(q) ?? 9, z)); });
    for (const cargo of ['light', 'heavy']) {
      const F = { steel: new Build(), bright: new Build(), lamp: new Build() }, L = buildLogs(cargo); buildFrame(F, cargo); let air = 9, at = '';
      for (const [over, nicks] of [[0, [-0.3, 0, 0.3]], [0.12, [-0.15, 0, 0.15]]]) for (const yaw of [-1, -0.7, -0.35, 0, 0.35, 0.7, 1].map(k => k * (TRAILER.bend + over))) for (const roll of [-1, 0, 1]) for (const nick of nicks) {
        const r = roll * TRAILER.twist, cr = Math.cos(r), sr = Math.sin(r), cn = Math.cos(nick), sn = Math.sin(nick), cy = Math.cos(yaw), sy = Math.sin(yaw);
        for (const b of [...Object.values(F), ...Object.values(L)]) fill(b, (x, y, z) => {
          if (z < -1.6 || z > -0.3 && Math.abs(x) < 0.14) return;   // hinten zu weit weg, vorn die Deichsel selbst
          const x1 = x * cr - (y - TRAILER.coupler) * sr, y1 = x * sr + (y - TRAILER.coupler) * cr, z2 = y1 * sn + z * cn, back = rear.get(cell(x1 * cy + z2 * sy, hy + y1 * cn - z * sn)); if (back === undefined) return;
          const d = back - (bz - x1 * sy + z2 * cy); if (d < air) { air = d; at = `Knick ${(yaw * DEG).toFixed(0)}°, Verdrehung ${(r * DEG).toFixed(0)}°, Nicken ${(nick * DEG).toFixed(0)}°`; }
        });
      }
      check(air > 0, `${CARGO[cargo].label}: nichts schlägt ins Heck, auch voll geknickt`, `engste Stelle ${(air * 100).toFixed(0)} cm (${at})`);
    }
  },
  kontakt() {
    console.log('Bodenkontakt aller sechs Räder');
    load('taiga'); const L = line(1, 1);
    for (const v of [2, 4.5]) for (const [name, z0, z1, x] of [['Knüppeldamm', 418, 455, X.DAM_X], ['Bohlenspur im Fluss', 103, 134, X.SHALLOW_X]]) {
      const s = setup(KEY, 'none', undefined, { x, z: z0 - 6, yaw: 0 }), { car } = s, up = new Float64Array(6), P = []; const lose = new Float64Array(6); let n = 0, gap = 0; for (let z = z0 - 8; z < z1 + 12; z += 0.5) P.push({ x, z, m: z }); s.car.low = v < 3;
      const r = drive(s, P, { from: z0 - 6, to: z1 - 1, v, max: 60, winch: false, each: () => { if (car.p[2] < z0 + 3 || car.p[2] > z1 - 3) return; n++; car.wheels.forEach((w, k) => { if (w.N < 50) up[k]++; const m = car.m; const g = car.p[1] + m[3] * w.ax + m[4] * (w.ay - w.len) + m[5] * w.az - car.spec.R - w.gf; gap = Math.max(gap, g); if (g > 0.02) lose[k]++; }); } });
      check(r.ok && n > 500 && gap < 0.035 && Math.max(...lose) / n < 0.05 && up.every(k => k / n < (v > 3 ? 0.24 : 0.12)), `${name}, ${v} m/s: kein Rad schwebt, auch die Mittelachse nicht`, `größter Spalt ${(gap * 100).toFixed(1)} cm, mehr als 2 cm in ${(Math.max(...lose) / n * 100).toFixed(1)} % der Zeit, kurz ohne Last ${[...up].map(k => (k / n * 100).toFixed(0) + ' %').join(' / ')}`);
    }
    // Einzelne Welle quer, stehend: das Tandem wippt, alle Räder bleiben am Boden
    load('forst'); const base = flat(KEY), at = base.wheels[2].az; let worst = 1e9, lean = 0, where = '';
    for (const h of [0.08, 0.15]) for (const o of [-1.2, -0.6, 0, 0.6, 1.2]) for (const half of [false, true]) { map.hardHeight = map.groundHeight = (x, z) => half && x < 0 ? 0 : h * Math.max(0, Math.cos(Math.min(1, Math.abs(z - at - o) / 0.7) * Math.PI / 2)) ** 2; const car = new Vehicle(new MudField([[0, -60]]), [], []); car.setCar(KEY); car.place(0, 0, 0); for (let n = 0; n < 1200; n++) car.step(STEP); const l = Math.min(...car.wheels.map(w => w.N)); if (l < worst) { worst = l; where = `${h * 100} cm bei ${o}${half ? ' einseitig' : ''}: ${car.wheels.map(w => w.N.toFixed(0)).join(' ')}`; } lean = Math.max(lean, ...car.wheels.map(w => Math.abs(w.lean))); }
    check(worst > 400 && lean > 0.02, 'Bodenwelle bis 15 cm unter dem Tandem, auch einseitig: alle sechs tragen', `kleinste Radlast ${worst.toFixed(0)} N (${where}), Balancier pendelt ${(lean * 100).toFixed(1)} cm`);
  },
  schlamm() {
    console.log('Schlamm je Rad');
    const mud = new MudField(T.MUD_TILES), car = new Vehicle(mud, [], []), z = 96; car.setCar(KEY); car.drive = 1; car.aired = 0; car.place(T.pathX(z), z, T.pathYaw(z));
    const real = mud.press, seen = new Set(), spots = []; let who = null; mud.press = function (x, y, ...r) { const k = car.wheels.reduce((a, w, n) => { const d = Math.hypot(w.wx - x, w.wz - y); return d < a[0] ? [d, n] : a; }, [9, -1]); if (k[0] < 0.6) seen.add(k[1]); return real.call(this, x, y, ...r); };
    const before = mud.tiles.map(t => t.t.slice()); for (let n = 0; n < 480; n++) { car.input.gas = 0.4; car.step(STEP); if (n % 4 === 0) mud.relax(1 / 60); }
    const wet = car.wheels.filter(w => mud.inside(w.wx, w.wz) && w.mud > 0.05).length; let moved = 0; mud.tiles.forEach((t, k) => t.t.forEach((v, n) => { if (Math.abs(v - before[k][n]) > 0.005) moved++; }));
    check(seen.size === 6 && wet >= 5, 'alle sechs Räder drücken den Schlamm einzeln', `Räder ${[...seen].sort().join(' ')}, ${wet} gerade im Schlamm, ${moved} Punkte verformt`); check(car.wheels.every(w => w.clog >= 0 && Number.isFinite(w.clog)) && new Set(car.wheels.map(w => w.clog.toFixed(6))).size >= 5, 'jedes Rad setzt sich eigenständig zu', car.wheels.map(w => (w.clog * 100).toFixed(1) + ' %').join(' / '));
    let tracks = 0; for (const w of car.wheels) if (mud.thickness(w.wx, w.wz) < mud.fresh(w.wx, w.wz) + 1e-3) tracks++; check(tracks === 6, 'unter jedem Rad ist die Schicht dünner als ringsum gewesen');
    if (globalThis.gc) { const go = n => { for (let k = 0; k < n; k++) { car.step(STEP); if (k % 4 === 0) mud.relax(1 / 60); } }; go(2400); globalThis.gc(); const h = process.memoryUsage().heapUsed; go(4800); globalThis.gc(); check(process.memoryUsage().heapUsed - h < 1e5, 'Speicher wächst nicht'); }
  },
  async wasser() {
    console.log('Furt'); load('taiga'); const { wade } = await import('../js/water.js');
    const steady = (key, cargo, wet) => { const keep = map.waterLevel; map.waterLevel = wet ? keep : () => -Infinity; const s = setup(key, cargo, undefined, { x: X.FORD_X, z: 106, yaw: 0 }); let v = 0, n = 0, d = 0, all = 0; for (let k = 0; k < 3600 && s.car.p[2] < 122; k++) { s.car.input.gas = 0.55; s.car.input.steer = Math.max(-1, Math.min(1, (X.FORD_X - s.car.p[0]) * 0.4 - s.car.yaw() * 2)); tick(s); if (s.car.p[2] > 114) { v += s.car.speed; n++; d = Math.max(d, s.car.wade); all = Math.max(all, s.car.wheels.filter(w => w.wade > 0.1).length); } } map.waterLevel = keep; return { v: v / n, d, all, clog: s.car.wheels.map(w => w.clog) }; };
    for (const cargo of ['none', 'heavy']) { const a = steady(KEY, cargo, false), b = steady(KEY, cargo, true); const aim = 0.55 * CARS.ural.vmax / 2.5; check(b.v < a.v * 0.85 && b.v > aim * 0.7 && b.d > 0.55 && b.all === 6, `${CARGO[cargo].label}: das Wasser bremst spürbar, alle sechs Räder stehen darin`, `${(a.v * 3.6).toFixed(1)} → ${(b.v * 3.6).toFixed(1)} km/h (Pedal will ${(aim * 3.6).toFixed(1)}) bei ${b.d.toFixed(2)} m Wattiefe`); }
    const need = (key, d) => { const s = setup(key, 'none', undefined, { x: X.DAM_X, z: 402, yaw: 0 }), { car } = s, keep = map.waterLevel; for (let k = 0; k < 240; k++) tick(s); const g = map.hardHeight(car.p[0], car.p[2]); map.waterLevel = () => g + d; car.v[2] = 1.5; const real = car.force; let sum = 0, lift = 0; car.force = (x, y, z) => { sum -= z; lift += y; }; wade(car, car.hull, car.spec.size[0], car.spec.mass, car.spec.R, car.spec.W); car.force = real; map.waterLevel = keep; return [sum, lift / car.spec.mass / G]; };
    const list = [0.1, 0.3, 0.5, 0.7, 0.9].map(d => need(KEY, d)), f = need('fourby', 0.7); check(list.every((v, i) => !i || v[0] > list[i - 1][0]) && list.every(v => v[1] < 0.3 && v[1] >= -0.01), 'Widerstand wächst mit der Tiefe, Auftrieb bleibt klein', list.map(v => v[0].toFixed(0) + ' N').join(' → ')); check(list[3][0] / CARS.ural.mass < f[0] / CARS.fourby.mass, 'je Kilogramm bremst dieselbe Tiefe den LKW weniger als den 4x4', `${(list[3][0] / CARS.ural.mass).toFixed(2)} gegen ${(f[0] / CARS.fourby.mass).toFixed(2)} m/s²`);
    const s = setup(KEY, 'heavy', undefined, { x: X.FORD_X, z: 118, yaw: 0 }); for (let k = 0; k < 1200; k++) tick(s); const a = [...s.car.p]; let v = 0; for (let k = 0; k < 1200; k++) { tick(s); v = Math.max(v, Math.hypot(...s.car.v)); } check(v < 0.06 && Math.hypot(s.car.p[0] - a[0], s.car.p[2] - a[2]) < 0.1, 'steht mit Anhänger ruhig in der Strömung', `höchstens ${(v * 100).toFixed(1)} cm/s`);
  },
  teile() {
    console.log('Wirkung der Ausbaustufen'); load('taiga'); const L = line(1, 1), i0 = L.findIndex(p => p.z > 316 && p.x > 20), to = L.find(p => p.m > L[i0].m && p.z > 374).m;
    const moor = fit => { const a = L[i0], b = L[i0 + 2], r = drive(setup(KEY, 'none', { ...NEW, ...fit }, { x: a.x, z: a.z, yaw: Math.atan2(b.x - a.x, b.z - a.z) }), L, { from: a.m, to, winch: false, max: 90 }); return { ...r, way: r.m - a.m }; }, base = moor({}), tell = o => o.ok ? `durch in ${o.t.toFixed(0)} s` : `steckt nach ${o.way.toFixed(0)} m`;
    check(!base.ok && base.way > 8, 'ab Werk ist im tiefen Torf Schluss, dann hilft die Winde', tell(base));
    for (const [name, fit] of [['Moor-Stollen', { tyre: 1 }], ['Kompressor', { air: 1 }]]) { const o = moor(fit); check(o.ok || o.way > base.way * 1.25, `${name}: spürbar weiter im Torf`, `${tell(base)} → ${tell(o)}`); }
    load('forst'); const steep = [0, 1, 2].map(d => { const z = 306, s = setup(KEY, 'none', { ...NEW, drive: d }, { x: T.pathX(z), z, yaw: T.pathYaw(z) }); return drive(s, forst(0), { from: z, to: 339, winch: false, max: 60 }); }); check(!steep[0].ok && steep[2].ok && steep[1].m >= steep[0].m, 'Sperren: der LKW schafft damit das Steilstück auf der Hauptlinie', steep.map(o => o.ok ? `oben in ${o.t.toFixed(0)} s` : 'steckt bei z=' + o.m.toFixed(1)).join(' → '));
    const h = [0, 1].map(l => { const car = flat(KEY, { ...FULL.ural, lift: l }); return [car.p[1] + car.pts[0].y, car.spec.travel, car.spec.swing]; }); check(Math.abs(h[1][0] - h[0][0] - 0.06) < 0.006 && h[1][1] > h[0][1] && h[1][2] > h[0][2], 'Blattfeder-Paket: 6 cm höher, mehr Federweg', h.map(v => (v[0] * 100).toFixed(1) + ' cm').join(' → '));
    // Zahl der Sperrenstufen: 6x6 fällt nie unter Allrad, offen dreht das entlastete Rad allein
    const spin = drive => { const car = flat(KEY, FULL.ural); car.drive = drive; map.hardHeight = map.groundHeight = () => 0; map.grip = null; let d = 0; for (let n = 0; n < 480; n++) { car.wheels[3].ay = car.wheels[5].ay = 0.4; car.input.gas = 0.6; car.step(STEP); d = Math.max(d, Math.abs(car.wheels[3].om - car.wheels[2].om), Math.abs(car.wheels[5].om - car.wheels[4].om)); } return d; }, sp = [1, 2].map(spin); check(sp[0] > 1 && sp[1] < 0.05, 'offen dreht ein Rad in der Luft durch, gesperrt drehen beide Seiten gleich', sp.map(v => v.toFixed(2) + ' rad/s').join(' → '));
  },
  ablauf() {
    console.log('Reset, Abkuppeln, App-Wechsel, Umsteigen'); load('taiga'); let worst = 0, push = 0, bend = 0;
    for (const c of [map.START, ...map.CHECKPOINTS]) { const s = setup(KEY, 'heavy', undefined, map.CHECKPOINTS[2]), { car } = s; for (let k = 0; k < 700; k++) { car.input.gas = 0.9; car.input.steer = Math.sin(k / 90); tick(s); } car.input.gas = car.input.steer = 0; car.place(c.x, c.z, c.yaw); push = Math.max(push, Math.hypot(...car.v), Math.hypot(...car.trailer.v)); bend = Math.max(bend, Math.abs(car.trailer.bend)); const a = [...car.p]; for (let k = 0; k < 720; k++) tick(s); worst = Math.max(worst, Math.hypot(car.p[0] - a[0], car.p[2] - a[2])); }
    check(push === 0 && bend < 0.02 && worst < 0.25, 'Reset an jedem Checkpoint: Gespann gerade und ruhig', `größter Versatz ${(worst * 100).toFixed(0)} cm`);
    { const s = setup(KEY, 'heavy', undefined, { x: X.DAM_X, z: 432, yaw: 0 }); for (let k = 0; k < 240; k++) tick(s); s.car.hitch('none'); let v = 0; for (let k = 0; k < 480; k++) { tick(s); v = Math.max(v, Math.abs(s.car.v[1])); } check(!s.car.trailer.on && v < 0.3, 'Abkuppeln auf dem Knüppeldamm: bleibt ruhig'); }
    { const s = setup(KEY, 'heavy', undefined, { x: X.FORD_X, z: 112, yaw: 0 }); for (let k = 0; k < 480; k++) { s.car.input.gas = 0.6; tick(s); } s.car.winch.detach(); s.car.halt(); s.car.input.gas = 0; const a = [...s.car.p]; for (let k = 0; k < 480; k++) tick(s); check(Math.hypot(s.car.p[0] - a[0], s.car.p[2] - a[2]) < 0.4, 'App-Wechsel im Wasser: bleibt stehen'); }
    { // Umsteigen zwischen vier und sechs Rädern, danach fährt der 4x4 wie ein frischer
      const lap = car => { car.setCar('fourby'); car.low = true; car.drive = 2; car.aired = 0; car.place(map.START.x, map.START.z, map.START.yaw); let n = 0; for (; n < 2400; n++) { car.input.gas = 0.5; car.input.steer = 0; car.step(STEP); } return [...car.p, ...car.v].join(); }, s = setup(KEY, 'none'); s.car.input.gas = 0.6; for (let k = 0; k < 600; k++) tick(s); s.car.refit('starter'); check(s.car.wheels.length === 4, 'vom LKW in den Starter: vier Räder'); s.car.refit(KEY); check(s.car.wheels.length === 6 && s.car.wheels.every(w => w.clog === 0), 'zurück in den LKW: sechs Räder'); check(lap(s.car) === lap(setup('fourby', 'none').car), 'danach fährt der 4x4 bitgleich wie ein frischer'); }
  },
  fahrt(key, fit, cargo, a, b) {
    load(key); const forest = key === 'forst', L = forest ? forst(+a) : line(+a, +b), s = setup(KEY, cargo, fit === 'werk' ? NEW : undefined), r = drive(s, L, { to: forest ? T.GOAL.z : map.GOAL.m });
    console.log(`Durchfahrt ${map.name}, ${fit === 'werk' ? 'ab Werk' : 'voller Ausbau'}, ${CARGO[cargo].label}, ${forest ? +a ? 'neben den Rillen' : 'Hauptlinie mit Rillen' : `${+a ? 'Furt' : 'Bohlenspur'} und ${+b ? 'Moor' : 'Hangweg'}`}`);
    check(r.ok && r.jolt < 0.3 && r.tilt < 32 && s.car.trailer.key === cargo, 'kommt an', say(r)); if (fit === 'voll') check(r.pull === 0, 'voll ausgebaut ganz ohne Winde');
  }
};
const [part, ...arg] = workerData.split(' '); await RUN[part](...arg); process.exitCode = bad ? 1 : 0;
