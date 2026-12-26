/* Automatische Streckenprüfung ohne Browser:  node tests/strecke.mjs
   Prüft Kachelübergänge, freie Wege, Fahrbarkeit, Winde und Seil-Hindernisse. */
import { MudField, CELL, N } from '../js/mudpatch.js';
import { Vehicle, blocker } from '../js/physics.js';
import { WINCH } from '../js/config.js';
import { createAnchors, anchorObstacles } from '../js/world.js';
import * as T from '../js/track.js';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Ohne Argument laufen alle Abschnitte gleichzeitig, mit Argument (z. B. "seil") nur einer
const PARTS = ['kacheln', 'wege', 'fahrt1', 'fahrt2', 'fahrt3', 'fahrt4', 'senke', 'seil', 'checkpoints'], part = process.argv[2];
if (!part) {
  const codes = await Promise.all(PARTS.map(p => new Promise(done => {
    const c = spawn(process.execPath, [fileURLToPath(import.meta.url), p]); let out = '';
    c.stdout.on('data', d => out += d); c.stderr.on('data', d => out += d); c.on('close', code => { process.stdout.write(out); done(code); });
  })));
  const bad = codes.filter(Boolean).length; console.log(bad ? `\n${bad} Abschnitt(e) mit Fehlern` : '\nAlles in Ordnung'); process.exit(bad ? 1 : 0);
}

const STEP = 1 / 240;
let failed = 0;
const check = (ok, name, info = '') => { if (!ok) failed++; console.log(`${ok ? '  ok  ' : 'FEHLER'} ${name}${info ? '  – ' + info : ''}`); };
const anchors = createAnchors(T.ANCHORS), obstacles = [...T.trackObstacles(), ...anchorObstacles(anchors)];
function setup(key, x, z, yaw = 0, over = {}) {
  const mud = new MudField(T.MUD_TILES), car = new Vehicle(mud, obstacles, anchors);
  car.setCar(key); if (key === 'fourby') { car.drive = 2; car.low = true; } Object.assign(car, over);
  car.place(x, z, yaw); return { mud, car };
}
function step({ mud, car }, n) { car.step(STEP); if (n % 4 === 0) mud.relax(STEP * 4); }
/* Einfacher Fahrer: hält die Linie line(z) und ein ruhiges Tempo */
function drive(sim, line, zEnd, { v = 2.2, gas = 0.6, max = 240, hold = 0 } = {}) {
  const { car } = sim; let t = 0, stuck = 0, tilt = 0, belly = 0, hit = 0, n = 0, zMax = car.p[2];
  for (; t < max && car.p[2] < zEnd && stuck < 8; t += STEP, n++) {
    const look = car.p[2] + 3.2, a = Math.atan2(line(look) - car.p[0], 3.2); let d = a - car.yaw(); d = Math.atan2(Math.sin(d), Math.cos(d));
    car.input.steer = Math.max(-1, Math.min(1, d * 3));
    car.input.gas = hold || Math.max(0.06, Math.min(gas, 0.25 + (v - car.speed) * 0.5)); car.input.brake = !hold && car.speed > v + 1.2 ? 1 : 0;
    step(sim, n);
    if (car.p[2] > zMax + 0.05) { zMax = car.p[2]; stuck = 0; } else stuck += STEP;
    tilt = Math.max(tilt, 1 - car.m[4]); belly = Math.max(belly, car.bellyLoad);
    for (const o of obstacles) if (Math.hypot(o.x - car.p[0], o.z - car.p[2]) < o.r + 0.75) hit++;
  }
  return { ok: car.p[2] >= zEnd, z: +car.p[2].toFixed(1), t: Math.round(t), tilt: Math.round(Math.acos(1 - tilt) * 57.3), belly: +belly.toFixed(2), hit };
}
const info = r => `z=${r.z} nach ${r.t} s, größte Neigung ${r.tilt}°`;
const way = z => z > 60 && z < 123 ? T.bypassX(z) : T.pathX(z);

if (part === 'kacheln') {
  console.log('Kachelübergänge');
  const mud = new MudField(T.MUD_TILES); let gap = 0, edge = 0, inner = 0;
  const rims = () => {
    for (const p of mud.tiles) for (let k = 0; k <= N; k++) for (const [i, j, side] of [[0, k, 0], [N - 1, k, 1], [k, 0, 2], [k, N - 1, 3]]) {
      if (p.open[side] && k < N) edge = Math.max(edge, mud.get(p.tx * N + i, p.tz * N + j));
    }
  };
  const scan = () => {
    for (const p of mud.tiles) for (let k = 0; k < 640; k++) for (const [x, z, dx, dz] of [[p.x0, p.z0 + k * 0.016, 1, 0], [p.x0 + 10.24, p.z0 + k * 0.016, 1, 0], [p.x0 + k * 0.016, p.z0, 0, 1], [p.x0 + k * 0.016, p.z0 + 10.24, 0, 1]]) {
      const h = (a, b) => T.hardHeight(a, b) + mud.thickness(a, b), e = 1e-4;
      gap = Math.max(gap, Math.abs(h(x + dx * e, z + dz * e) - h(x - dx * e, z - dz * e)));
    }
  };
  rims(); scan(); check(edge === 0 && gap < 0.001, 'unberührt: Schlamm läuft am Rand auf null aus', `Stufe ${(gap * 1000).toFixed(2)} mm`);
  // gezielt entlang der Ränder und über die gemeinsame Kante wühlen
  for (let n = 0; n < 6000; n++) { const s = n % 2 ? 1 : -1, p = mud.tiles[n % 3]; mud.press(p.x0 + 5.12 + s * (3.4 + (n % 7) * 0.2), p.z0 + (n * 0.037) % 10.2, 0, 1, 0.16, 0.13, 0.9, 0.02, 1, -1, 1 / 60); mud.press(p.x0 + 5, p.z0 + (n * 0.037) % 10.2, 0, 1, 0.16, 0.13, 0.9, 0.02, 1, -1, 1 / 60); if (n % 5 === 0) mud.relax(1 / 60); }
  edge = gap = 0; rims(); scan(); check(edge === 0 && gap < 0.001, 'zerwühlt: Rand bleibt stufenlos', `Stufe ${(gap * 1000).toFixed(2)} mm`);
  for (const p of mud.tiles) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) if (!Number.isFinite(p.t[j * N + i]) || p.t[j * N + i] < 0) inner++;
  check(inner === 0, 'keine ungültigen Schlammdicken');
  mud.reset(); check(mud.tiles.every(p => p.t.every((v, k) => v === p.t0[k])), 'Reset glättet alle Kacheln');
}

if (part === 'wege') for (const [name, line, a, b] of [['Hauptweg', T.pathX, 0, 262], ['Ausweichspur', way, 60, 123]]) {
  let free = 9, where = 0;
  for (let z = a; z < b; z += 0.2) for (const o of obstacles) { const d = Math.hypot(o.x - line(z), o.z - z) - o.r; if (d < free) { free = d; where = z; } }
  check(free > 1.35, name, `engste Stelle ${free.toFixed(2)} m neben der Mitte bei z=${where.toFixed(0)}`);
}

let r;
if (part === 'fahrt1') { r = drive(setup('fourby', 0, 0), T.pathX, T.GOAL.z); check(r.ok, '4x4 (Low, Sperre) Start → Ziel durch die Senke', info(r)); }
if (part === 'fahrt2') { r = drive(setup('fourby', 0, 0), way, T.GOAL.z); check(r.ok && !r.hit, '4x4 Start → Ziel über die Ausweichspur', info(r)); }
if (part === 'fahrt3') { r = drive(setup('fourby', 0, 0, 0, { drive: 1, low: false }), way, T.GOAL.z); check(r.ok, '4x4 im normalen Gang, ohne Sperre', info(r)); }
if (part === 'fahrt4') { r = drive(setup('starter', 0, 0), way, T.GOAL.z); check(r.ok && !r.hit, 'Starter Start → Ziel über die Ausweichspur', info(r)); }
if (part === 'senke') {
  const pit = setup('starter', T.pathX(84), 84, T.pathYaw(84)); r = drive(pit, T.pathX, 110, { hold: 0.5, max: 40 });
  check(!r.ok && r.z > 90 && r.z < 100, 'Starter bleibt mit halbem Gas in der Senke stecken', info(r));
  const { car } = pit; let t = 0, n = 0, hooks = 0, lastZ = car.p[2]; const used = [], from = car.p[2];
  for (; t < 90 && car.p[2] < 110; t += STEP, n++) {
    if (n % 24 === 0) {
      const w = car.winch;
      if (!w.anchor || w.dist < WINCH.minDist + 0.3 || w.blocked) { w.detach(); w.scan(car); const a = w.next; if (a && a.z > car.p[2] + 1) { car.input.winch = 0; w.attach(car, a); if (used.at(-1) !== a.name) used.push(a.name); hooks++; } }
    }
    const d = Math.atan2(0 - car.p[0], 4) - car.yaw();
    if (n % 24 === 2) car.input.winch = 1;                  // nach dem Einhängen neu drücken, sonst bleibt die Winde gesperrt
    car.input.steer = Math.max(-1, Math.min(1, d * 3)); car.input.brake = 0; car.input.gas = 0.25;
    step(pit, n); lastZ = car.p[2];
  }
  check(lastZ >= 110, 'Winde befreit den Starter', `z ${from.toFixed(1)} → ${lastZ.toFixed(1)} in ${Math.round(t)} s über ${used.join(', ')}`);
  let bare = 0; for (let z = 90; z < 107; z += 0.5) for (const x of [-1.5, 0, 1.5]) { car.place(x, z, 0); car.winch.scan(car); if (!car.winch.next || car.winch.next.z < z + 2) bare++; }
  check(bare === 0, 'überall in der Senke ist ein freier Anker voraus erreichbar', `${bare} Lücken`);
}

if (part === 'seil') {
  console.log('Seil und Hindernisse');
  const { car } = setup('fourby', 0, 0), post = createAnchors([{ name: 'Test', x: 0, z: 12 }]), tree = { x: 0.1, z: 7, r: 0.22, top: 9, kind: 'Baumstamm', anchor: null };
  car.obst = [...anchorObstacles(post)]; car.winch.setAnchors(post); car.winch.scan(car);
  check(car.winch.next === post[0], 'freie Sicht: Anker wählbar (eigener Pfosten zählt nicht)');
  car.obst.push(tree); car.winch.scan(car); check(!car.winch.next && car.winch.hidden === post[0] && car.winch.hiddenBy === tree, 'Baum dazwischen: Anker gesperrt und gemeldet');
  check(car.winch.cycle(car) === null, 'Einhängen am verdeckten Anker ist nicht möglich');
  tree.top = T.hardHeight(0, 7) + 0.3; car.winch.scan(car); check(car.winch.next === post[0], 'niedriger Stumpf: Seil geht darüber');
  tree.top = 9; tree.x = 3; car.winch.scan(car); car.winch.attach(car, car.winch.next); car.input.winch = 0; for (let n = 0; n < 60; n++) car.step(STEP); car.input.winch = 1; for (let n = 0; n < 480; n++) car.step(STEP);
  const before = car.winch.tension; tree.x = 0; for (let n = 0; n < 120; n++) car.step(STEP);
  check(before > 500 && car.winch.blocked === tree && car.winch.tension === 0, 'Baum gerät ins Seil: Zug stoppt', `${Math.round(before)} N → ${car.winch.tension} N`);
  tree.x = 3; for (let n = 0; n < 480; n++) car.step(STEP); check(!car.winch.blocked && car.winch.tension > 500, 'Weg wieder frei: Winde zieht weiter');
  car.obst = obstacles; car.winch.setAnchors(anchors); let n = 0, wrong = 0, seen = new Set();
  for (let z = 30; z < 225; z += 0.5) { car.place(way(z), z, T.pathYaw(z)); car.winch.scan(car); const w = car.winch, a = w.next; n++; if (a) { seen.add(a.name); if (blocker(obstacles, w.x, w.y, w.z, a.x, a.y, a.z, 0.02, a)) wrong++; } 
    car.place(T.pathX(z), z, T.pathYaw(z)); car.winch.scan(car); if (car.winch.next) seen.add(car.winch.next.name); }
  check(wrong === 0, 'auf der Strecke nie ein verdeckter Anker angeboten', `${n} Stellen`);
  check(seen.size === anchors.length, 'jeder Anker ist irgendwo nutzbar', anchors.filter(a => !seen.has(a.name)).map(a => a.name).join(', '));
}

if (part === 'checkpoints') {
  console.log('Checkpoints');
  const trip = new T.Trip(), log = [];
  for (let z = 0; z < 250; z += 0.5) { const e = trip.update(way(z), z); if (e) log.push(e === 'goal' ? 'Ziel' : e.name); }
  check(log.join() === 'Gabelung,Hangfuß,Hangabsatz,Ziel', 'Reihenfolge', log.join(' → '));
  for (const c of [T.START, ...T.CHECKPOINTS]) for (const key of ['starter', 'fourby']) {
    const s = setup(key, c.x, c.z, c.yaw); for (let n = 0; n < 720; n++) step(s, n);
    const moved = Math.hypot(s.car.p[0] - c.x, s.car.p[2] - c.z); if (moved > 0.15 || s.car.m[4] < 0.97) check(false, `Auto steht ruhig am Checkpoint ${c.name || 'Start'} (${key})`, moved.toFixed(2) + ' m');
  }
  check(true, 'Checkpoints geprüft');
}
process.exit(failed ? 1 : 0);
