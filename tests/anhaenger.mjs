/* Prüfung des Holzanhängers ohne Browser:  node tests/anhaenger.mjs
   Leerfahrt bitgleich, ruhige Kupplung in jeder Lage, Reset, Abkuppeln, Winde, Schlamm, Hindernisse, spürbarer Unterschied der Ladungen. */
import { MudField, CELL, MUD_X0, MUD_Z0 } from '../js/mudpatch.js';
import { Vehicle } from '../js/physics.js';
import { CARGO, TRAILER, G } from '../js/config.js';
import { createAnchors, anchorObstacles } from '../js/world.js';
import * as T from '../js/track.js';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { availableParallelism } from 'node:os';

// Ohne Argument laufen alle Abschnitte verteilt auf die Prozessorkerne, mit Argument (z. B. "winde") nur einer
const PARTS = ['leer', 'stand', 'fahrt1', 'fahrt2', 'fahrt3', 'fahrt4', 'fahrt5', 'rueckwaerts', 'reset', 'hindernis', 'schlamm', 'hang', 'winde', 'speicher'], part = process.argv[2];
if (!part) {
  const queue = [...PARTS]; let bad = 0;
  const work = async () => {
    for (let p; (p = queue.shift());) await new Promise(done => {
      const c = spawn(process.execPath, ['--expose-gc', '--max-semi-space-size=128', fileURLToPath(import.meta.url), p]); let out = '';
      c.stdout.on('data', d => out += d); c.stderr.on('data', d => out += d); c.on('close', code => { process.stdout.write(out); if (code) bad++; done(); });
    });
  };
  await Promise.all(Array.from({ length: availableParallelism() }, work));
  console.log(bad ? `\n${bad} Abschnitt(e) mit Fehlern` : '\nAlles in Ordnung'); process.exit(bad ? 1 : 0);
}

const STEP = 1 / 240, LOADS = ['light', 'heavy'], DEG = 180 / Math.PI;
let failed = 0;
const check = (ok, name, info = '') => { if (!ok) failed++; console.log(`${ok ? '  ok  ' : 'FEHLER'} ${name}${info ? '  – ' + info : ''}`); };
const anchors = createAnchors(T.ANCHORS), obstacles = [...T.trackObstacles(), ...anchorObstacles(anchors)];
const bypass = z => z > 60 && z < 123 ? T.bypassX(z) : T.pathX(z), crest = z => z > 230 ? T.at(z, T.crestU(z)) : bypass(z);
const angle = d => Math.atan2(Math.sin(d), Math.cos(d));

function setup(key, cargo, z, { line = T.pathX, x = line(z), yaw = T.pathYaw(z), obst = obstacles } = {}) {
  const mud = new MudField(T.MUD_TILES), car = new Vehicle(mud, obst, anchors); car.setCar(key); if (key === 'fourby') { car.low = true; car.drive = 2; }
  car.place(x, z, yaw); car.hitch(cargo); return { mud, car, n: 0 };
}
/* Abstand zwischen Kugel am Auto und Kupplung am Anhänger, aus beiden Lagen neu gerechnet */
function gap(car) {
  const t = car.trailer, a = car.m, b = t.m, [y, back] = TRAILER.hitch[car.key], z = car.wheels[2].az - back, h = TRAILER.coupler - t.comH; let s = 0;
  for (let i = 0; i < 3; i++) s += (t.p[i] + b[i * 3 + 1] * h + b[i * 3 + 2] * TRAILER.com - car.p[i] - a[i * 3 + 1] * y - a[i * 3 + 2] * z) ** 2; return Math.sqrt(s);
}
/* Ein Schritt mit Messwerten: Spalt, Knick, Verdrehung, Ruck (Änderung des Tempos beider Körper je Schritt) */
const fresh = () => ({ gap: 0, bend: 0, twist: 0, jerk: 0, tilt: 0, pull: 0, sink: 0, snag: 0, bad: 0 });
function step(sim, r) {
  const { car, mud } = sim, t = car.trailer, a = [...car.v, ...t.v]; car.step(STEP); if (sim.n++ % 4 === 0) { mud.relax(1 / 60); for (const p of mud.tiles) p.dirty = false; }
  if (!r || !t.on) return; const b = [...car.v, ...t.v]; if (![...b, ...t.p, ...t.q, ...car.p].every(Number.isFinite)) r.bad++;
  r.jerk = Math.max(r.jerk, Math.hypot(b[3] - a[3], b[4] - a[4], b[5] - a[5])); r.gap = Math.max(r.gap, gap(car)); r.bend = Math.max(r.bend, Math.abs(t.bend) * DEG); r.twist = Math.max(r.twist, Math.abs(t.twist) * DEG);
  r.tilt = Math.max(r.tilt, Math.acos(Math.min(1, t.m[4])) * DEG); r.pull = Math.max(r.pull, Math.abs(t.pull)); r.sink = Math.max(r.sink, t.wheels[0].sink, t.wheels[1].sink); if (t.snag) r.snag += STEP;
}
function drive(sim, line, zEnd, { v = 2.2, gas = 0.7, max = 330 } = {}) {
  const { car } = sim, r = fresh(); let time = 0, stuck = 0, top = car.p[2];
  for (; time < max && car.p[2] < zEnd && stuck < 8; time += STEP) {
    const d = angle(Math.atan2(line(car.p[2] + 3.2) - car.p[0], 3.2) - car.yaw()); car.input.steer = Math.max(-1, Math.min(1, d * 3)); car.input.gas = Math.max(0.06, Math.min(gas, 0.25 + (v - car.speed) * 0.5)); car.input.brake = car.speed > v + 1.2 ? 1 : 0;
    step(sim, r); if (car.p[2] > top + 0.05) { top = car.p[2]; stuck = 0; } else stuck += STEP;
  }
  return { ok: car.p[2] >= zEnd, time, z: car.p[2], ...r };
}
const info = r => `${r.ok ? r.time.toFixed(0) + ' s' : 'steckt bei z=' + r.z.toFixed(1)}, Spalt ${(r.gap * 1000).toFixed(1)} mm, Knick ${r.bend.toFixed(0)}°, Verdrehung ${r.twist.toFixed(0)}°, Kippen ${r.tilt.toFixed(0)}°, größter Zug ${(r.pull / 1000).toFixed(1)} kN`;
const calm = r => !r.bad && r.gap < 0.012 && r.bend < TRAILER.bend * DEG + 12 && r.twist < TRAILER.twist * DEG + 8 && r.tilt < 45 && r.jerk < 0.6;

if (part === 'leer') {
  console.log('Leerfahrt');
  /* Fingerabdruck der Fahrt vor dem Einbau des Anhängers. Wer TUNE, CARS oder die Strecke bewusst ändert, trägt hier den neuen Wert ein. */
  const WAS = '7fd178b228a39b13 bc4a33579fd31e08 803fc307d26ed3b fbd04870afa55d36 a250b1d2ce193734 eb171caf2cc2ac35 e8a6e5e52906dd52 ee83446d4b44ef55';
  const f = new Float64Array(1), bits = new BigUint64Array(f.buffer);
  const run = towed => [['starter', 0, 0, 0, 0], ['starter', 44, 0, 0, 0], ['starter', 86, 0, 0, 1], ['fourby', 88, 1, 2, 0], ['fourby', 136, 1, 1, 0], ['fourby', 237, 1, 2, 0], ['starter', 240, 0, 0, 1], ['fourby', 308, 1, 2, 1]].map(([key, z, low, gear, winch]) => {
    const mud = new MudField(T.MUD_TILES), car = new Vehicle(mud, obstacles, anchors); let h = 0n; const add = x => { f[0] = x; h = BigInt.asUintN(64, (h ^ bits[0]) * 1099511628211n + 7n); };
    if (towed) { car.hitch('heavy'); for (let n = 0; n < 50; n++) car.step(STEP); car.hitch('none'); car.steer = 0; mud.reset(); car.halt(); }
    car.setCar(key); car.low = !!low; car.drive = gear; car.place(T.pathX(z), z, T.pathYaw(z)); if (winch) { car.winch.scan(car); if (car.winch.next) car.winch.attach(car, car.winch.next); }
    for (let n = 0; n < 240 * 18; n++) {
      const d = Math.atan2(T.pathX(car.p[2] + 3.2) - car.p[0], 3.2) - car.yaw(), t = n / 240; car.input.steer = Math.max(-1, Math.min(1, d * 3)); car.input.gas = t < 13 ? 0.55 : 0; car.input.brake = t > 13.5 ? 1 : 0; car.input.winch = winch && t > 3 && t < 12 ? 1 : 0;
      car.step(STEP); if (n % 4 === 0) { mud.relax(1 / 60); for (const p of mud.tiles) p.dirty = false; }
      if (n % 20 === 0) { for (const x of [...car.p, ...car.q, ...car.v, ...car.w]) add(x); for (const w of car.wheels) { add(w.om); add(w.N); add(w.clog); } add(car.winch.tension); add(car.hit); }
    }
    for (const p of mud.tiles) for (const x of p.t) add(x); return h.toString(16);
  }).join(' ');
  const plain = run(false); check(plain === WAS, 'ohne Anhänger bitgleich wie vor dem Einbau (8 Fahrten, beide Autos, Winde, Schlamm)', plain === WAS ? '' : plain);
  check(run(true) === plain, 'nach Ankuppeln und Abkuppeln bleibt kein Rest zurück');
}

if (part === 'stand') {
  console.log('Stand und Checkpoints');
  for (const key of ['starter', 'fourby']) for (const cargo of LOADS) {
    let move = 0, kick = 0, open = 0, hit = '', nose = [1e9, -1e9]; const sim = setup(key, cargo, 0);
    for (const c of [T.START, ...T.CHECKPOINTS]) {
      const { car } = sim, t = car.trailer; car.place(c.x, c.z, c.yaw); const at = [t.p[0], t.p[2]], r = fresh(); if (Math.hypot(...car.v, ...t.v, ...t.w) || Math.abs(t.bend) > 0.02) kick = 9;
      for (let n = 0; n < 720; n++) { step(sim, r); kick = Math.max(kick, Math.hypot(t.v[0], t.v[2])); if (t.snag) hit = c.name || 'Start'; }
      move = Math.max(move, Math.hypot(t.p[0] - at[0], t.p[2] - at[1])); open = Math.max(open, r.gap); nose = [Math.min(nose[0], t.nose), Math.max(nose[1], t.nose)];
    }
    check(move < 0.2 && kick < 0.35 && open < 0.004 && !hit, `${key}, ${CARGO[cargo].label}: steht an Start und jedem Checkpoint gerade, ruhig und frei`, `bewegt sich ${(move * 100).toFixed(0)} cm, höchstens ${kick.toFixed(2)} m/s, Spalt ${(open * 1000).toFixed(1)} mm${hit && ', streift bei ' + hit}`);
    const flat = setup(key, cargo, 20); for (let n = 0; n < 720; n++) step(flat); const t = flat.car.trailer, part = t.nose / (t.mass * G);
    check(part > 0.04 && part < 0.15 && Math.abs(t.wheels[0].N + t.wheels[1].N + t.nose - t.mass * G) < 0.06 * t.mass * G, `${key}, ${CARGO[cargo].label}: Stützlast drückt auf die Hinterachse`, `${t.nose.toFixed(0)} N, ${(part * 100).toFixed(0)} % des Gewichts`);
  }
}

if (part === 'fahrt1') { const r = drive(setup('fourby', 'light', 0), crest, T.GOAL.z); check(r.ok && calm(r) && r.snag < 0.5, '4x4 zieht Holz leicht bis zur Hütte', info(r)); }
if (part === 'fahrt2') { const r = drive(setup('fourby', 'heavy', 0), crest, T.GOAL.z); check(r.ok && calm(r) && r.snag < 0.5, '4x4 zieht Holz schwer bis zur Hütte', info(r)); }
if (part === 'fahrt3') for (const cargo of LOADS) { const r = drive(setup('fourby', cargo, 237), T.pathX, 278, { max: 120 }); check(r.ok && calm(r) && r.snag < 0.5, `Hohlweg in den Rillen, ${CARGO[cargo].label}`, info(r)); }
if (part === 'fahrt4') for (const cargo of LOADS) { const r = drive(setup('fourby', cargo, 306), T.pathX, 338, { max: 60, v: 3 }); check(calm(r), `schräge Auswaschungen am Steilstück, ${CARGO[cargo].label}: bleibt ruhig`, info(r)); }
if (part === 'fahrt5') {
  for (const cargo of LOADS) {                               // Vollgas mit ständigem Gegenlenken, dann Vollbremsung
    const sim = setup('fourby', cargo, 2), { car } = sim, r = fresh(); car.low = false;
    for (let n = 0; n < 240 * 14; n++) { const t = n / 240, d = angle(Math.atan2(T.pathX(car.p[2] + 4) - car.p[0], 4) - car.yaw()); car.input.steer = t < 9 ? Math.max(-1, Math.min(1, d * 3 + Math.sin(t * 3.4))) : 0; car.input.gas = t < 9 ? 1 : 0; car.input.brake = t > 9 && t < 11 ? 1 : 0; step(sim, r); }
    check(calm(r) && Math.abs(car.trailer.speed) < 0.3, `Schlangenlinien mit Vollgas und Vollbremsung, ${CARGO[cargo].label}`, info({ ...r, ok: true, time: 14 }));
  }
}

if (part === 'rueckwaerts') {
  console.log('Rückwärts');
  for (const key of ['starter', 'fourby']) for (const cargo of LOADS) for (const steer of [0, 1]) {
    const sim = setup(key, cargo, 30, { obst: [] }), { car } = sim, r = fresh(); let v = 0, straight = 0; const p = [...car.p]; car.input.brake = 1; car.input.steer = steer;
    for (let n = 0; n < 240 * 12; n++) { step(sim, r); v = Math.max(v, Math.abs(car.speed)); if (Math.abs(car.trailer.bend) * DEG < 20) straight = Math.max(straight, Math.hypot(car.p[0] - p[0], car.p[2] - p[2])); }
    check(calm(r) && v < 4.5 && (steer ? r.bend > 20 : straight > 8), `${key}, ${CARGO[cargo].label}, ${steer ? 'voll eingeschlagen: knickt bis zum Anschlag und bleibt dort' : 'geradeaus ohne Gegenlenken bleibt es lange in der Spur'}`, `${steer ? '' : straight.toFixed(0) + ' m bis 20° Knick, '}Knick bis ${r.bend.toFixed(0)}°, ${v.toFixed(1)} m/s, Spalt ${(r.gap * 1000).toFixed(1)} mm, Ruck ${r.jerk.toFixed(2)} m/s`);
    if (!steer) continue;
    const open = car.trailer.bend; car.input.brake = 0; car.input.steer = 0; car.input.gas = 0.6; for (let n = 0; n < 240 * 8; n++) step(sim, r); check(calm(r) && Math.abs(car.trailer.bend) < Math.abs(open) * 0.6, '   vorwärts zieht sich das Gespann wieder gerade', `${Math.abs(open * DEG).toFixed(0)}° → ${Math.abs(car.trailer.bend * DEG).toFixed(0)}°`);
  }
}

if (part === 'reset') {
  console.log('Reset, Fahrzeugwechsel, Abkuppeln, App-Wechsel');
  for (const cargo of LOADS) {
    const sim = setup('fourby', cargo, 14), { car } = sim, t = car.trailer, still = () => Math.hypot(...car.v, ...car.w, ...t.v, ...t.w) + Math.abs(t.wheels[0].om) + Math.abs(t.wheels[1].om) === 0;
    const go = sec => { car.input.gas = 1; car.input.steer = 1; for (let n = 0; n < 240 * sec; n++) step(sim); car.input.gas = car.input.steer = 0; }, rest = () => { const r = fresh(); let v = 0; for (let n = 0; n < 240; n++) { step(sim, r); v = Math.max(v, Math.hypot(t.v[0], t.v[2])); } return v < 0.5 && Math.hypot(t.v[0], t.v[2]) < 0.1 && r.gap < 0.004; };
    go(3); const c = T.CHECKPOINTS[1]; car.place(c.x, c.z, c.yaw); check(still() && Math.abs(t.bend) < 0.02 && gap(car) < 0.03 && rest(), `${CARGO[cargo].label}: Checkpoint setzt das Gespann gerade und ohne Restschwung`);
    car.place(T.pathX(14), 14, 0); go(1.5); const bend = t.bend; car.refit('starter'); check(still() && Math.abs(t.bend - bend) < 0.1 && gap(car) < 0.03 && rest(), 'Fahrzeugwechsel: sauber neu angesetzt');
    go(2); const p = [...car.p, ...t.p], knick = t.bend; car.halt(); check(still() && [...car.p, ...t.p].every((x, i) => x === p[i]) && rest() && Math.abs(t.bend - knick) < 0.12, 'App-Wechsel: steht still, Lage und Knick bleiben');
    go(2); const v = [...car.v], q = [...car.p]; car.hitch('none'); check(!t.on && t.key === 'none' && car.v.every((x, i) => x === v[i]) && car.p.every((x, i) => x === q[i]), 'Abkuppeln in Fahrt: Auto rollt ohne Ruck weiter');
    car.hitch(cargo === 'light' ? 'heavy' : 'light'); check(t.on && Math.abs(t.bend) < 0.02 && Math.hypot(...t.v) === 0, 'neue Ladung hängt gerade und ohne Schwung dran');
  }
}

if (part === 'hindernis') {
  console.log('Hindernisse');
  for (const cargo of LOADS) for (const off of [0.9, 1.05, 1.2]) {
    // Stamm neben der Spur, den das Auto verfehlt, der Anhänger aber streift
    const tree = { x: 0, z: 30, r: 0.22, top: 9, kind: 'Baumstamm' }, sim = setup('fourby', cargo, 20, { obst: [tree] }), { car } = sim, r = fresh(); tree.x = T.pathX(30) + off + 0.12; let v = 0;
    for (let n = 0; n < 240 * 14 && car.p[2] < 38; n++) { const d = angle(Math.atan2(T.pathX(car.p[2] + 3.2) - car.p[0], 3.2) - car.yaw()); car.input.steer = Math.max(-1, Math.min(1, d * 3)); car.input.gas = Math.max(0.06, Math.min(0.7, 0.25 + (2 - car.speed) * 0.5)); step(sim, r); v = Math.max(v, Math.hypot(...car.trailer.v)); }
    check(car.p[2] >= 38 && calm(r) && v < 4, `${CARGO[cargo].label}: Stamm ${off} m neben der Spurmitte, gleitet vorbei`, `streift ${r.snag.toFixed(1)} s, höchstens ${v.toFixed(1)} m/s, Ruck ${r.jerk.toFixed(2)} m/s`);
  }
}

if (part === 'schlamm') {
  console.log('Schlamm');
  const res = {};
  for (const cargo of ['none', 'light', 'heavy']) {
    const sim = setup('fourby', cargo, 43), { car, mud } = sim, before = mud.tiles.map(p => p.t.slice()), r = drive(sim, T.pathX, 66, { v: 1.6, max: 60 }); let moved = 0;
    mud.tiles.forEach((p, i) => { for (let n = 0; n < p.t.length; n++) moved += Math.abs(p.t[n] - before[i][n]); }); res[cargo] = { ...r, moved: moved * 0.01 };
  }
  // Nur die Umgebung der Anhängerräder, das Auto ist dort längst vorbei: Form ändert sich, und jede geänderte Kachel meldet sich zum Neuzeichnen
  for (const cargo of LOADS) {
    const { car, mud } = setup('fourby', cargo, 47), t = car.trailer, near = w => { let sum = 0; const i = Math.round((w.wx - MUD_X0) / CELL), j = Math.round((w.wz - MUD_Z0) / CELL); for (let a = -4; a <= 4; a++) for (let c = -4; c <= 4; c++) sum += mud.get(i + a, j + c) * (a * 9 + c + 50); return sum; };
    let own = 0, steps = 0, silent = 0;
    for (let n = 0; n < 240 * 25 && car.p[2] < 66; n++) {
      const d = angle(Math.atan2(T.pathX(car.p[2] + 3.2) - car.p[0], 3.2) - car.yaw()); car.input.steer = Math.max(-1, Math.min(1, d * 3)); car.input.gas = 0.4; for (const p of mud.tiles) p.dirty = false;
      const w = t.wheels[0], was = near(w), x = w.wx, z = w.wz; car.step(STEP); if (w.mud < 0.5) continue; const now = near({ wx: x, wz: z }); steps++; own += Math.abs(now - was); if (now !== was && !mud.tiles.some(p => p.dirty)) silent++;
    }
    res[cargo].own = own / steps; check(steps > 500 && own > 0 && !silent, `${CARGO[cargo].label}: Anhängerräder verformen die Kacheln selbst und melden sie zum Neuzeichnen (Form und Nässe)`, `${steps} Schritte im Matsch`);
  }
  check(res.heavy.moved > res.none.moved * 1.1, 'schwere Ladung drückt mehr Schlamm weg', `Durchfahrt leer / leicht / schwer: ${['none', 'light', 'heavy'].map(k => (res[k].moved * 100).toFixed(0)).join(' / ')}`);
  check(res.light.sink > 0.015 && res.heavy.sink > res.light.sink && calm(res.light) && calm(res.heavy), 'Räder sinken je nach Ladung ein', `${(res.light.sink * 100).toFixed(1)} cm, ${(res.heavy.sink * 100).toFixed(1)} cm`);
  // Schlammwiderstand: Anhänger gleichmäßig über festen Boden und durch die Grube gezogen
  for (const cargo of LOADS) {
    const mean = (a, b) => { const sim = setup('fourby', cargo, a), { car } = sim; let f = 0, k = 0; for (let n = 0; n < 240 * 25 && car.p[2] < b; n++) { const d = angle(Math.atan2(T.pathX(car.p[2] + 3.2) - car.p[0], 3.2) - car.yaw()); car.input.steer = Math.max(-1, Math.min(1, d * 3)); car.input.gas = Math.max(0.06, Math.min(1, 0.25 + (1.5 - car.speed) * 0.5)); step(sim); if (n > 480) { f += -car.trailer.pull * Math.sign(1); k++; } } return Math.abs(f / k); };
    const dry = mean(20, 34), wet = mean(47, 58); res[cargo].dry = dry; res[cargo].wet = wet; check(wet > dry * 1.8, `${CARGO[cargo].label}: im Matsch zieht er spürbar schwerer`, `${dry.toFixed(0)} N auf festem Weg, ${wet.toFixed(0)} N im Schlamm`);
  }
  check(res.heavy.wet > res.light.wet * 1.2, 'schwere Ladung bremst im Matsch mehr als leichte');
}

if (part === 'hang') {
  console.log('Unterschied der Ladungen am Wurzelhang');
  const t = {}; for (const cargo of ['none', 'light', 'heavy']) { const sim = setup('fourby', cargo, 134), { car } = sim; let n = 0, e = 0; for (; car.p[2] < 158 && n < 240 * 60; n++) { const d = angle(Math.atan2(T.pathX(car.p[2] + 3.2) - car.p[0], 3.2) - car.yaw()); car.input.steer = Math.max(-1, Math.min(1, d * 3)); car.input.gas = 0.45; step(sim); e += car.effort * STEP; } t[cargo] = [n / 240, e / (n * STEP), car.p[2] >= 158]; }
  check(t.none[2] && t.light[2] && t.heavy[2] && t.light[0] > t.none[0] * 1.01 && t.heavy[0] > t.light[0] * 1.02, 'gleiches Gas: mit mehr Holz langsamer bergauf', Object.entries(t).map(([k, [s, e]]) => `${CARGO[k].label} ${s.toFixed(1)} s, Last ${(e * 100).toFixed(0)} %`).join('; '));
  // Handbremse gibt es nicht: Das Gespann muss mit der normalen Bremse am Hang stehen bleiben
  for (const cargo of LOADS) { const sim = setup('fourby', cargo, 150), { car } = sim; for (let n = 0; n < 480; n++) step(sim); const z = car.p[2]; for (let n = 0; n < 240 * 4; n++) step(sim); check(z - car.p[2] < 0.25, `${CARGO[cargo].label}: steht am Hang ohne Gas`, `rollt ${((z - car.p[2]) * 100).toFixed(0)} cm in 4 s`); }
}

if (part === 'winde') {
  console.log('Winde');
  const need = {};
  for (const cargo of ['none', 'light', 'heavy']) {
    const sim = setup('fourby', cargo, 148), { car } = sim, w = car.winch, r = fresh(); for (let n = 0; n < 240; n++) step(sim);
    w.scan(car); w.attach(car, w.next); for (let n = 0; n < 60; n++) step(sim); car.input.winch = 1; let sum = 0, k = 0, last = 0, rough = 0, bar = 0, prev = 0; const z0 = car.p[2];
    for (let n = 0; n < 240 * 7 && w.anchor; n++) { step(sim, r); if (n > 480) { sum += w.tension; k++; if (n > 481) { rough = Math.max(rough, Math.abs(w.tension - last)); bar = Math.max(bar, Math.abs(car.trailer.pull - prev)); } last = w.tension; prev = car.trailer.pull; } }
    need[cargo] = sum / k; check(car.p[2] > z0 + 0.5 && (cargo === 'none' || calm(r)) && rough < 700 && bar < 500, `${CARGO[cargo].label}: Winde zieht ruhig den Hang hinauf`, `${(car.p[2] - z0).toFixed(1)} m, im Mittel ${need[cargo].toFixed(0)} N am Seil, größter Sprung je Schritt ${rough.toFixed(0)} N, an der Deichsel ${bar.toFixed(0)} N`);
  }
  check(need.light > need.none * 1.05 && need.heavy > need.light * 1.05, 'jede Ladung kommt ehrlich am Seil an', `${need.none.toFixed(0)} → ${need.light.toFixed(0)} → ${need.heavy.toFixed(0)} N, Mittel über 5 s`);
}

if (part === 'speicher') {
  console.log('Speicher');
  // Median vieler Abschnitte: einzelne schwanken, weil die JS-Engine Zwischenzahlen mal ablegt, mal nicht
  const grow = cargo => { const { car } = setup('fourby', cargo, 20), o = []; for (let k = 0; k < 14; k++) { gc(); const h = process.memoryUsage().heapUsed; for (let n = 0; n < 2400; n++) { car.input.steer = (Math.atan2(T.pathX(car.p[2] + 3.2) - car.p[0], 3.2) - car.yaw()) * 3; car.input.gas = 0.3; car.step(STEP); } if (k > 2) o.push((process.memoryUsage().heapUsed - h) / 2400); } return o.sort((a, b) => a - b)[o.length >> 1]; };
  const none = grow('none'), heavy = grow('heavy'); check(heavy < none + 500, 'der Anhänger legt je Rechenschritt nichts Nennenswertes an', `${none.toFixed(0)} Byte ohne, ${heavy.toFixed(0)} Byte mit`);
}
process.exit(failed ? 1 : 0);
