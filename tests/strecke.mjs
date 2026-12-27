/* Automatische Streckenprüfung ohne Browser:  node tests/strecke.mjs
   Prüft Kachelübergänge, freie Wege, Fahrbarkeit, Steilpassagen, Winde, Seil-Hindernisse und Kamera. */
import { MudField, CELL, N } from '../js/mudpatch.js';
import { Vehicle, blocker, groundBlock } from '../js/physics.js';
import { WINCH, SHARED } from '../js/config.js';
import { createAnchors, anchorObstacles } from '../js/world.js';
import * as T from '../js/track.js';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { availableParallelism } from 'node:os';

// Ohne Argument laufen alle Abschnitte verteilt auf die Prozessorkerne, mit Argument (z. B. "seil") nur einer
const PARTS = ['kacheln', 'wege', 'fahrt1', 'fahrt2', 'fahrt3', 'fahrt4', 'senke', 'steil1', 'steil2', 'steil3', 'steil4', 'steil5', 'steil6', 'winde1', 'winde2', 'start1', 'start2', 'start3', 'serie1', 'serie2', 'seil', 'kamera', 'checkpoints'], part = process.argv[2];
if (!part) {
  const queue = [...PARTS]; let bad = 0;
  const work = async () => {
    for (let p; (p = queue.shift());) await new Promise(done => {
      const c = spawn(process.execPath, [fileURLToPath(import.meta.url), p]); let out = '';
      c.stdout.on('data', d => out += d); c.stderr.on('data', d => out += d); c.on('close', code => { process.stdout.write(out); if (code) bad++; done(); });
    });
  };
  await Promise.all(Array.from({ length: availableParallelism() }, work));
  console.log(bad ? `\n${bad} Abschnitt(e) mit Fehlern` : '\nAlles in Ordnung'); process.exit(bad ? 1 : 0);
}

const STEP = 1 / 240;
let failed = 0;
const check = (ok, name, info = '') => { if (!ok) failed++; console.log(`${ok ? '  ok  ' : 'FEHLER'} ${name}${info ? '  – ' + info : ''}`); };
const anchors = createAnchors(T.ANCHORS), obstacles = [...T.trackObstacles(), ...anchorObstacles(anchors)];
/* fit = Ausbaustufen aus der Garage, ohne Angabe gelten genau CARS und WINCH */
function setup(key, x, z, yaw = 0, over = {}, fit) {
  const mud = new MudField(T.MUD_TILES), car = new Vehicle(mud, obstacles, anchors);
  car.setCar(key, fit); if (key === 'fourby' && !fit) { car.drive = 2; car.low = true; } Object.assign(car, over);
  car.place(x, z, yaw); return { mud, car };
}
function step({ mud, car }, n) { car.step(STEP); if (n % 4 === 0) { mud.relax(STEP * 4); for (const p of mud.tiles) p.dirty = false; } }   // dirty löscht im Spiel refreshPatch()
/* Einfacher Fahrer: hält die Linie line(z) und ein ruhiges Tempo */
function drive(sim, line, zEnd, { v = 2.2, gas = 0.6, max = 330, hold = 0 } = {}) {
  const { car } = sim; let air = 0, t = 0, stuck = 0, tilt = 0, belly = 0, hit = 0, n = 0, zMax = car.p[2];
  for (; t < max && car.p[2] < zEnd && stuck < 8; t += STEP, n++) {
    const want = typeof v === 'function' ? v(car.p[2]) : v, look = car.p[2] + 3.2, a = Math.atan2(line(look) - car.p[0], 3.2); let d = a - car.yaw(); d = Math.atan2(Math.sin(d), Math.cos(d));
    car.input.steer = Math.max(-1, Math.min(1, d * 3));
    car.input.gas = hold || Math.max(0.06, Math.min(gas, 0.25 + (want - car.speed) * 0.5)); car.input.brake = !hold && car.speed > want + 1.2 ? 1 : 0;
    step(sim, n);
    if (car.p[2] > zMax + 0.05) { zMax = car.p[2]; stuck = 0; } else stuck += STEP;
    tilt = Math.max(tilt, 1 - car.m[4]); belly = Math.max(belly, car.bellyLoad); if (car.wheels.some(w => w.N < 100)) air += STEP;
    for (const o of obstacles) if (Math.hypot(o.x - car.p[0], o.z - car.p[2]) < o.r + 0.75) hit++;
  }
  return { ok: car.p[2] >= zEnd, z: +car.p[2].toFixed(1), t: Math.round(t), tilt: Math.round(Math.acos(1 - tilt) * 57.3), belly: +belly.toFixed(2), air: +air.toFixed(1), hit };
}
const info = r => `z=${r.z} nach ${r.t} s, größte Neigung ${r.tilt}°`;
const way = z => z > 60 && z < 123 ? T.bypassX(z) : T.pathX(z);          // Hauptlinie, an der Senke vorbei
const crest = z => z > 230 ? T.at(z, T.crestU(z)) : way(z);               // dazu Mittelsteg und Kammlinie
const D = [237, 278], E = [308, 338.5];                                  // Hohlweg und Steilstück von Checkpoint zu Checkpoint
const at = (key, z, line = T.pathX, over, fit) => setup(key, line(z), z, T.pathYaw(z), over, fit);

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
  for (let n = 0; n < 6000; n++) { const s = n % 2 ? 1 : -1, p = mud.tiles[n % mud.tiles.length]; mud.press(p.x0 + 5.12 + s * (3.4 + (n % 7) * 0.2), p.z0 + (n * 0.037) % 10.2, 0, 1, 0.16, 0.13, 0.9, 0.02, 1, -1, 1 / 60); mud.press(p.x0 + 5, p.z0 + (n * 0.037) % 10.2, 0, 1, 0.16, 0.13, 0.9, 0.02, 1, -1, 1 / 60); if (n % 5 === 0) mud.relax(1 / 60); }
  edge = gap = 0; rims(); scan(); check(edge === 0 && gap < 0.001, 'zerwühlt: Rand bleibt stufenlos', `Stufe ${(gap * 1000).toFixed(2)} mm`);
  for (const p of mud.tiles) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) if (!Number.isFinite(p.t[j * N + i]) || p.t[j * N + i] < 0) inner++;
  check(inner === 0, 'keine ungültigen Schlammdicken');
  // Sichtbares Gelände (0,64-m-Raster, unter den Kacheln abgesenkt) gegen das feine Kachel-Mesh
  let cut = 0, crack = 0, lane = 0, poke = -9; const S = 0.64, g = T.groundHeight, mix = (a, b, f) => a + (b - a) * f;
  for (const p of mud.tiles) {
    for (let k = 0; k <= 640; k++) for (const [x, z, side] of [[p.x0, p.z0 + k * 0.016, 0], [p.x0 + 10.24, p.z0 + k * 0.016, 1], [p.x0 + k * 0.016, p.z0, 2], [p.x0 + k * 0.016, p.z0 + 10.24, 3]]) if (p.open[side]) {
      cut = Math.max(cut, T.pitDepth(x, z), T.mudDepth(x, z));
      const f = k * 0.016 / S % 1, d = f * S, off = Math.abs(g(x, z) - (side < 2 ? mix(g(x, z - d), g(x, z - d + S), f) : mix(g(x - d, z), g(x - d + S, z), f)));
      if (x < T.edgeL(z) - 0.2 && x > T.edgeR(z) + 0.2) lane = Math.max(lane, off); else crack = Math.max(crack, off);
    }
    const low = (x, z) => g(x, z) - (['1,1', '1,-1', '-1,1', '-1,-1'].every(s => { const [a, b] = s.split(','); return mud.inside(x + a * 0.1, z + b * 0.1); }) ? 1.2 : 0);
    for (let j = 1; j < 64; j++) for (let i = 1; i < 64; i++) {
      const a = Math.floor(i / 4), b = Math.floor(j / 4), x = p.x0 + a * S, z = p.z0 + b * S, u = i / 4 - a, v = j / 4 - b;
      poke = Math.max(poke, mix(mix(low(x, z), low(x + S, z), u), mix(low(x, z + S), low(x + S, z + S), u), v) - g(p.x0 + i * CELL, p.z0 + j * CELL));
    }
  }
  check(cut < 1e-9, 'Rillen und Auswaschungen enden vor dem Kachelrand', `Resttiefe ${(cut * 1000).toFixed(2)} mm`);
  check(lane < 0.03 && crack < 0.08, 'Kachelrand folgt dem groben Gelände', `größte Abweichung ${(lane * 100).toFixed(1)} cm in der Spur, ${(crack * 100).toFixed(1)} cm an der Böschung`);
  check(poke < -0.02, 'grobes Gelände sticht nirgends durch das Kachel-Mesh', `Abstand ${(-poke * 100).toFixed(0)} cm`);
  let bar = 0; for (const o of T.ROOTS) if (o.z > 300) for (let l = -Math.min(1.4, o.len / 2 - 0.5); l < Math.min(1.4, o.len / 2 - 0.5); l += 0.05) {
    const e = o.len / 2, mid = g(o.x, o.z), slope = (g(o.x + o.c * e, o.z + o.s * e) - g(o.x - o.c * e, o.z - o.s * e)) / o.len;
    bar = Math.max(bar, Math.abs(mid + slope * l - g(o.x + o.c * l, o.z + o.s * l)));
  }
  check(bar < 0.07, 'dicke Wurzeln liegen auf dem Boden auf', `größte Abweichung zur Physik ${(bar * 100).toFixed(1)} cm`);
  mud.reset(); check(mud.tiles.every(p => p.t.every((v, k) => v === p.t0[k])), 'Reset glättet alle Kacheln');
}

if (part === 'wege') for (const [name, line, a, b] of [['Hauptweg', T.pathX, 0, T.GOAL.z + 16], ['Ausweichspur', way, 60, 123], ['Hohlweg Hauptlinie', T.pathX, ...D], ['Hohlweg Mittelsteg', crest, ...D], ['Steilstück Hauptlinie', T.pathX, ...E], ['Steilstück Kammlinie', crest, ...E]]) {
  let free = 9, where = 0;
  for (let z = a; z < b; z += 0.2) for (const o of obstacles) { const d = Math.hypot(o.x - line(z), o.z - z) - o.r; if (d < free) { free = d; where = z; } }
  check(free > 1.35, name, `engste Stelle ${free.toFixed(2)} m neben der Mitte bei z=${where.toFixed(0)}`);
}

/* Zieht ein festgefahrenes Auto mit sanftem Gas von Anker zu Anker bis zEnd */
function winchOut(sim, line, zEnd, max = 150) {
  const { car } = sim, from = car.p[2], used = []; let t = 0, n = 0;
  for (; t < max && car.p[2] < zEnd; t += STEP, n++) {
    const w = car.winch;
    if (n % 24 === 0 && (!w.anchor || w.dist < WINCH.minDist + 0.3 || w.blocked)) {
      w.detach(); w.scan(car); const a = w.next;
      if (a && a.z > car.p[2] + 1) { car.input.winch = 0; w.attach(car, a); if (used.at(-1) !== a.name) used.push(a.name); }
    }
    if (n % 24 === 2) car.input.winch = 1;                  // nach dem Einhängen neu drücken, sonst bleibt die Winde gesperrt
    const d = Math.atan2(line(car.p[2] + 4) - car.p[0], 4) - car.yaw();
    car.input.steer = Math.max(-1, Math.min(1, d * 3)); car.input.brake = 0; car.input.gas = 0.25;
    step(sim, n);
  }
  return { ok: car.p[2] >= zEnd, info: `z ${from.toFixed(1)} → ${car.p[2].toFixed(1)} in ${Math.round(t)} s über ${used.join(', ')}` };
}

let r;
if (part === 'fahrt1') { r = drive(setup('fourby', 0, 0), T.pathX, T.GOAL.z); check(r.ok, '4x4 (Low, Sperre) Start → Ziel durch die Senke', info(r)); }
if (part === 'fahrt2') { r = drive(setup('fourby', 0, 0), way, T.GOAL.z); check(r.ok && !r.hit, '4x4 Start → Ziel über die Ausweichspur', info(r)); }
if (part === 'fahrt3') { r = drive(setup('fourby', 0, 0, 0, { drive: 1, low: false }), way, 236); check(r.ok, '4x4 im normalen Gang, ohne Sperre bis vor den Hohlweg', info(r)); }
if (part === 'fahrt4') { r = drive(setup('starter', 0, 0), crest, T.GOAL.z, { v: z => z > 306 && z < 334 ? 5 : 2.2, gas: 1 }); check(r.ok && !r.hit, 'Starter Start → Ziel über alle Ausweichlinien, mit Schwung auf die Kammlinie', info(r)); }
if (part === 'senke') {
  const pit = setup('starter', T.pathX(84), 84, T.pathYaw(84)); r = drive(pit, T.pathX, 110, { hold: 0.5, max: 40 });
  check(!r.ok && r.z > 90 && r.z < 100, 'Starter bleibt mit halbem Gas in der Senke stecken', info(r));
  const w = winchOut(pit, () => 0, 110); check(w.ok, 'Winde befreit den Starter', w.info);
  const { car } = pit;
  let bare = 0; for (let z = 90; z < 107; z += 0.5) for (const x of [-1.5, 0, 1.5]) { car.place(x, z, 0); car.winch.scan(car); if (!car.winch.next || car.winch.next.z < z + 2) bare++; }
  check(bare === 0, 'überall in der Senke ist ein freier Anker voraus erreichbar', `${bare} Lücken`);
}

/* Steilpassagen: gleiche Stelle mit verschiedener Technik */
const steil = (name, where, key, over, opt, want, line = T.pathX) => {
  r = drive(at(key, where[0], line, over), line, where[1], { v: 1.5, max: 70, ...opt });
  check(want(r), name, `${info(r)}, Aufsetzen ${r.belly}, Rad entlastet ${r.air} s`);
};
const through = q => q.ok && !q.hit, fails = q => !q.ok && q.z > 240;
if (part === 'steil1') {
  steil('Hohlweg: 4x4 mit Low und Sperre, ruhig in den Rillen', D, 'fourby', {}, {}, q => through(q) && q.belly < 0.25);
  steil('Hohlweg: 4x4 nur mit Heckantrieb und Vollgas gräbt sich ein', D, 'fourby', { drive: 0, low: false }, { hold: 1 }, fails);
}
if (part === 'steil2') { steil('Hohlweg: Starter sitzt auf dem Mittelsteg auf', D, 'starter', {}, {}, q => fails(q) && q.belly > 0.3); steil('Hohlweg: Starter sitzt auch mit Vollgas auf', D, 'starter', {}, { hold: 1 }, fails); }
if (part === 'steil3') { steil('Hohlweg: Starter mit einem Rad auf dem Mittelsteg', D, 'starter', {}, { gas: 0.8 }, q => through(q) && q.belly < 0.1, crest); steil('Hohlweg: 4x4 auf dem Mittelsteg', D, 'fourby', {}, {}, through, crest); }
if (part === 'steil4') { steil('Steilstück: 4x4 mit Low und Sperre, ruhig', E, 'fourby', {}, {}, q => through(q) && q.air > 1); steil('Steilstück: 4x4 mit Low, aber ohne Sperre', E, 'fourby', { drive: 1 }, {}, fails); }
if (part === 'steil5') { steil('Steilstück: ohne Sperre hilft auch Vollgas nicht', E, 'fourby', { drive: 1 }, { hold: 1 }, fails); steil('Steilstück: 4x4 über die Kammlinie, ohne Sperre', E, 'fourby', { drive: 1 }, {}, through, crest); }
if (part === 'steil6') { steil('Steilstück: Starter mit Vollgas auf der Hauptlinie', E, 'starter', {}, { hold: 1 }, fails); steil('Steilstück: Starter mit Schwung über die Kammlinie', E, 'starter', {}, { v: 5, gas: 1 }, through, crest); }
for (const [id, name, [a, b]] of [['winde1', 'Hohlweg', D], ['winde2', 'Steilstück', E]]) if (part === id) {
  const sim = at('starter', a); r = drive(sim, T.pathX, b, { hold: 0.5, max: 25 });
  const w = winchOut(sim, T.pathX, b); check(!r.ok && w.ok, `${name}: Winde holt den festgefahrenen Starter bis nach oben`, w.info);
  const bare = [], { car } = sim;
  for (let z = a + 6; z < b - 5; z += 0.5) for (const line of [T.pathX, crest]) { car.place(line(z), z, T.pathYaw(z)); car.winch.scan(car); if (!car.winch.next || car.winch.next.z < z + 2) bare.push(z); }
  check(!bare.length, `${name}: überall ist ein freier Anker voraus erreichbar`, bare.join(' '));
}

/* Neues Spiel: Serien-Starter mit Start-Winde. Er darf sich nirgends endgültig festfahren. */
const NEW = { tyre: 0, lift: 0, drive: 0, low: 0, air: 0, winch: 0 };
for (const [id, name, a, b, pads] of [['start1', 'Senke', 84, 110, [90, 107]], ['start2', 'Hohlweg', ...D, [D[0] + 6, D[1] - 5]], ['start3', 'Steilstück', ...E, [E[0] + 6, E[1] - 5]]]) if (part === id) {
  const sim = at('starter', a, T.pathX, {}, NEW), { car } = sim; r = drive(sim, T.pathX, b, { hold: 0.5, max: 40 });
  const w = winchOut(sim, id === 'start1' ? () => 0 : T.pathX, b, 240); check(!r.ok && w.ok, `Neues Spiel, ${name}: ${SHARED.winch[0].name} holt den Serien-Starter heraus`, w.info);
  const bare = [];
  for (let z = pads[0]; z < pads[1]; z += 0.5) for (const x of id === 'start1' ? [-1.5, 0, 1.5] : [T.pathX(z), crest(z)]) { car.place(x, z, T.pathYaw(z)); car.winch.scan(car); if (!car.winch.next || car.winch.next.z < z + 1.5) bare.push(z); }
  check(!bare.length, `Neues Spiel, ${name}: überall ist mit der ${SHARED.winch[0].name} ein Anker voraus erreichbar`, bare.join(' '));
}
if (part === 'serie1') { r = drive(setup('starter', 0, 0, 0, {}, NEW), crest, T.GOAL.z, { v: z => z > 306 && z < 334 ? 5 : 2.2, gas: 1 }); check(r.ok && !r.hit, 'Neues Spiel: Serien-Starter schafft Start → Ziel über die Ausweichlinien', info(r)); }
if (part === 'serie2') { r = drive(setup('fourby', 0, 0, 0, { drive: 1, low: true }, NEW), crest, T.GOAL.z); check(r.ok && !r.hit, '4x4 ab Werk schafft mit Low Start → Ziel über die Ausweichlinien', info(r)); }

if (part === 'kamera') {
  globalThis.innerWidth = 844; globalThis.innerHeight = 390;
  const { cam, moveCam, snapCam } = await import('../js/ui.js'), eye = { position: { set() {} }, lookAt() {} };
  for (const cargo of ['none', 'heavy']) for (const [name, key, line, a, b] of [['Hohlweg, Rillen', 'fourby', T.pathX, ...D], ['Hohlweg, Mittelsteg', 'starter', crest, ...D], ['Steilstück', 'fourby', T.pathX, ...E], ['Kammlinie', 'fourby', crest, ...E]]) {
    const sim = at(key, a, line), { car } = sim; car.hitch(cargo); snapCam(car); let low = 9, hidden = 0, trunk = 0, jump = 0, n = 0, frames = 0;
    for (; car.p[2] < b && n < 14400; n++) {
      const look = car.p[2] + 3.2, d = Math.atan2(line(look) - car.p[0], 3.2) - car.yaw();
      car.input.steer = Math.max(-1, Math.min(1, d * 3)); car.input.gas = Math.max(0.06, Math.min(0.8, 0.25 + (1.8 - car.speed) * 0.5)); step(sim, n);
      if (n % 4) continue;
      const ox = cam.x, oy = cam.y, oz = cam.z, m = car.m, f = car.wheels[0]; moveCam(eye, car, 1 / 60); frames++;
      if (frames > 1) jump = Math.max(jump, Math.hypot(cam.x - ox, cam.y - oy, cam.z - oz) * 60);
      low = Math.min(low, T.hardHeight(cam.x, cam.z) * -1 + cam.y);
      // linkes Vorderrad: Blick darf nicht durch den Boden oder einen Stamm gehen
      if (groundBlock(cam.x, cam.y, cam.z, f.wx, f.wy + 0.1, f.wz, 0)) hidden++;
      if (blocker(obstacles, cam.x, cam.y, cam.z, f.wx, f.wy, f.wz, 0, null)) trunk++;
    }
    check(low > 0.44 && hidden / frames < 0.02 && trunk / frames < 0.03 && jump < 9, `Kamera ${name}${cargo === 'none' ? '' : ' mit Anhänger'}`, `tiefster Punkt ${low.toFixed(2)} m über Boden, Vorderrad verdeckt: Boden ${(hidden / frames * 100).toFixed(0)} %, Stamm ${(trunk / frames * 100).toFixed(0)} %, schnellste Bewegung ${jump.toFixed(1)} m/s`);
  }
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
  // quer durch die Böschung des Hohlwegs: Punkt hinter der Kante ist verdeckt, einer auf der Kante nicht
  const top = createAnchors([{ name: 'hinten', x: T.at(262, 9), z: 262 }, { name: 'Kante', x: T.at(262, 2.9), z: 262 }]); car.obst = []; car.place(T.pathX(253), 253, T.pathYaw(253));
  car.winch.setAnchors([top[0]]); car.winch.scan(car); check(!car.winch.next && car.winch.hiddenBy?.kind === 'Böschung', 'Böschung dazwischen: Anker gesperrt und gemeldet');
  car.winch.setAnchors([top[1]]); car.winch.scan(car); check(car.winch.next === top[1], 'Baum auf der Böschungskante bleibt nutzbar');
  car.obst = obstacles; car.winch.setAnchors(anchors); let n = 0, wrong = 0, seen = new Set();
  for (let z = 30; z < 342; z += 0.5) { car.place(way(z), z, T.pathYaw(z)); car.winch.scan(car); const w = car.winch, a = w.next; n++; if (a) { seen.add(a.name); if (blocker(obstacles, w.x, w.y, w.z, a.x, a.y, a.z, 0.02, a) || groundBlock(w.x, w.y, w.z, a.x, a.y, a.z, 0.1)) wrong++; } 
    car.place(T.pathX(z), z, T.pathYaw(z)); car.winch.scan(car); if (car.winch.next) seen.add(car.winch.next.name); }
  check(wrong === 0, 'auf der Strecke nie ein verdeckter Anker angeboten', `${n} Stellen`);
  check(seen.size === anchors.length, 'jeder Anker ist irgendwo nutzbar', anchors.filter(a => !seen.has(a.name)).map(a => a.name).join(', '));
}

if (part === 'checkpoints') {
  console.log('Checkpoints');
  const trip = new T.Trip(), log = [];
  for (let z = 0; z < T.GOAL.z + 4; z += 0.5) { const e = trip.update(way(z), z); if (e) log.push(e === 'goal' ? 'Ziel' : e.name); }
  check(log.join() === 'Gabelung,Hangfuß,Hangabsatz,Hohlweg,Hohlweg oben,Steilstück,Oberkante,Ziel', 'Reihenfolge', log.join(' → '));
  for (const c of [T.START, ...T.CHECKPOINTS]) for (const key of ['starter', 'fourby']) {
    const s = setup(key, c.x, c.z, c.yaw); for (let n = 0; n < 720; n++) step(s, n);
    const moved = Math.hypot(s.car.p[0] - c.x, s.car.p[2] - c.z); if (moved > 0.15 || s.car.m[4] < 0.97) check(false, `Auto steht ruhig am Checkpoint ${c.name || 'Start'} (${key})`, moved.toFixed(2) + ' m');
  }
  check(true, 'Checkpoints geprüft');
}
process.exit(failed ? 1 : 0);
