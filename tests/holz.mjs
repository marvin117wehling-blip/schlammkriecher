/* Prüfung des Holzeinschlags ohne Browser:  node tests/holz.mjs   (einzelne Teile: node tests/holz.mjs plaetze zyklus)
   Werte und Verkauf, Plätze der markierten Bäume (getrennt von den Ankern), Gehen, der ganze Ablauf vom Fällen bis zum Verkauf,
   Gewicht auf Anhänger und Pritsche, alte Spielstände, Fahrt mit leerem und vollem Anhänger. */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { availableParallelism } from 'node:os';
import { map, useMap, MAPS } from '../js/maps.js';
import { MudField } from '../js/mudpatch.js';
import { Vehicle, blocker } from '../js/physics.js';
import { Progress, normalize } from '../js/progress.js';
import { Harvest, cutObstacles, onBoard, unload, LOG } from '../js/harvest.js';
import { Player, WALK } from '../js/player.js';
import { createAnchors, anchorObstacles } from '../js/world.js';
import { LUMBER, CARGO, BASE, PAYS, G, woodSale, cargoOf, cargoBonus } from '../js/config.js';
import * as T from '../js/track.js';

const PARTS = ['werte', 'stand', 'plaetze', 'gehen', 'zyklus', 'gewicht', 'weg1', 'weg2', 'weg3', 'speicher'], args = process.argv.slice(2);
if (args.length !== 1) {
  const queue = args.length ? [...args] : [...PARTS]; let bad = 0;
  const work = async () => { for (let p; (p = queue.shift());) await new Promise(done => {
    const c = spawn(process.execPath, ['--expose-gc', '--max-semi-space-size=64', fileURLToPath(import.meta.url), p]); let out = '';
    c.stdout.on('data', d => out += d); c.stderr.on('data', d => out += d); c.on('close', code => { process.stdout.write(out); if (code) bad++; done(); });
  }); };
  await Promise.all(Array.from({ length: availableParallelism() }, work));
  console.log(bad ? `\n${bad} Abschnitt(e) mit Fehlern` : '\nAlles in Ordnung'); process.exit(bad ? 1 : 0);
}

const STEP = 1 / 240, part = args[0]; let failed = 0;
const check = (ok, name, info = '') => { if (!ok) failed++; console.log(`${ok ? '  ok  ' : 'FEHLER'} ${name}${info ? '  – ' + info : ''}`); };
const angle = d => Math.atan2(Math.sin(d), Math.cos(d)), memory = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
/* Karte samt Hindernissen wie in world.js, Auto am Start */
function scene(key, carKey, cargo) {
  useMap(key); const anchors = createAnchors(map.anchors), obst = [...map.obstacles(), ...anchorObstacles(anchors), ...cutObstacles()], mud = new MudField(map.tiles), car = new Vehicle(mud, obst, anchors), log = [];
  car.setCar(carKey); if (carKey !== 'starter') { car.low = true; car.drive = 2; } car.place(map.START.x, map.START.z, map.START.yaw); car.hitch(cargo); return { anchors, obst, mud, car, log, h: new Harvest(obst, (name, ...a) => log.push(name)), man: new Player() };
}
const settle = (s, sec) => { for (let t = 0; t < sec; t += STEP) s.car.step(STEP); };
/* Stellt das Auto neben den Platz: vom ersten Baum aus auf den Weg zu */
function park(s, plot) {
  const t = plot.trees[2]; let best = 1e9, x = 0, z = 0, yaw = 0;
  for (let a = 0; a < 48; a++) for (const r of [5, 6, 7, 8]) { const px = t.x + Math.sin(a / 48 * 6.283) * r, pz = t.z + Math.cos(a / 48 * 6.283) * r, d = map.trailDist(px, pz) + 6 * Math.abs(map.hardHeight(px, pz) - map.hardHeight(px + 1, pz)) + (s.obst.some(o => Math.hypot(o.x - px, o.z - pz) < o.r + 2.4) ? 50 : 0); if (d < best) { best = d; x = px; z = pz; } }
  s.car.place(x, z, yaw); s.car.trailer.on && s.car.trailer.align(s.car, yaw); settle(s, 1.5); return { x, z };
}
/* Geht ruhig zum Ziel und weicht seitlich aus, wenn etwas im Weg steht */
function walk(s, x, z, there, max = 45) {
  const { man, car, mud, h } = s; let t = 0, slow = 0, dodge = 0, dir = 1, tries = 0;
  for (; t < max && !there(); t += 1 / 30) { slow = man.pace < 0.4 ? slow + 1 / 30 : 0; if (slow > 0.5 && dodge <= 0) { dodge = 1.8 + 0.9 * tries++; dir = -dir; slow = 0; } dodge -= 1 / 30; man.step(1 / 30, 0, 1, Math.atan2(x - man.p[0], z - man.p[2]) + (dodge > 0 ? dir * 1.45 : 0), car, mud, h.under(man.p[0], man.p[2]), false); }
  return there();
}
const offer = s => s.h.offer(s.man.p[0], s.man.p[2], s.car);

if (part === 'werte') {
  console.log('Werte und Verkauf');
  check(LUMBER.price > CARGO.heavy.bonus * PAYS.taiga.haul / CARGO.heavy.logs * 1.2, 'eigenes Holz lohnt mehr als vorbeladenes', `${LUMBER.price} Cr je Stamm gegen ${(CARGO.heavy.bonus / CARGO.heavy.logs).toFixed(1)} und ${(CARGO.heavy.bonus * PAYS.taiga.haul / CARGO.heavy.logs).toFixed(1)} Cr`);
  const e = LUMBER.empty; check(e.mass + e.maxLogs * LUMBER.mass === CARGO.heavy.mass && e.full.comH === CARGO.heavy.comH && e.full.sag === CARGO.heavy.sag, 'voller eigener Anhänger wiegt genau so viel wie Holz schwer', `${e.mass} kg leer, ${e.mass + e.maxLogs * LUMBER.mass} kg voll`);
  check(!Object.hasOwn(CARGO, 'empty') && Object.keys(CARGO).join() === 'none,light,heavy' && CARGO.light.bonus === 80 && CARGO.heavy.bonus === 180, 'CARGO unverändert, leerer Anhänger steht in LUMBER');
  check(cargoOf('empty') === e && cargoOf('heavy') === CARGO.heavy && cargoOf('quatsch') === CARGO.none && cargoBonus(PAYS.forst, 'empty', 2) === 0, 'leerer Anhänger bringt für sich keinen Bonus');
  for (const [n, st] of BASE.saw.stages.entries()) { const s = woodSale(12, n); check(s.wood === 12 * LUMBER.price && s.extra === Math.round(s.wood * st.bonus) && s.sum === s.wood + s.extra, `Sägewerk Stufe ${n}`, `12 × ${LUMBER.price} + ${s.extra} = ${s.sum} Cr`); }
  const p = new Progress(memory()); let c = p.credits; const s = p.sell(5); check(p.credits === c + 5 * LUMBER.price && p.earned === s.sum && s.sum === 120 && p.wood.logs === 5 && p.wood.loads === 1, 'Verkauf schreibt genau die Abrechnung gut', `${s.sum} Cr`);
  p.data.credits = 5000; for (const l of [1, 2]) p.build('saw', l); c = p.credits; p.sell(12); check(p.credits === c + Math.round(12 * LUMBER.price * 1.35), 'mit Blockbandsäge 35 % mehr', `${p.credits - c} Cr`);
  c = p.credits; p.stock(7); check(p.credits === c && p.wood.stock === 7, 'Holz auf dem Hof bringt erst beim Verkauf Geld'); const t = p.sellStock(); check(t.logs === 7 && p.credits === c + t.sum && p.wood.stock === 0 && p.sellStock() === null && p.credits === c + t.sum, 'und zwar genau einmal');
  c = p.credits; check(p.sell(0).sum === 0 && p.credits === c && p.wood.loads === 3, 'null Stämme sind keine Fuhre');
  const real = JSON.stringify(p.data); p.setSandbox(true); p.felled(); p.stock(4); p.sellStock(); p.sell(12); p.setSandbox(false); check(JSON.stringify(p.data) === real, 'Sandbox: kein Verdienst, echter Stand unberührt');
}

if (part === 'stand') {
  console.log('Spielstand');
  const old = '{"v":1,"credits":3120,"car":"fourby","cars":{"starter":{"own":{"tyre":2,"lift":1,"drive":1,"low":0},"fit":{"tyre":1,"lift":1,"drive":1,"low":0}},"fourby":{"own":{"tyre":1,"lift":1,"drive":1,"low":0},"fit":{"tyre":1,"lift":0,"drive":1,"low":0}}},"shared":{"own":{"air":1,"winch":1},"fit":{"air":1,"winch":0}},"cargo":"heavy","paid":[1,1,0,0,0,0,0],"best":5,"goals":4,"map":"taiga","maps":{"taiga":{"paid":[1,0,0,0,0,0],"best":3,"goals":2}},"base":{"place":1,"shop":0,"saw":2,"wash":0}}';
  check(JSON.stringify(normalize(JSON.parse(old))) === old, 'alter Stand bleibt Zeichen für Zeichen gleich');
  const st = memory(); st.setItem('schlammkriecher.stand', old); const p = new Progress(st); check(p.credits === 3120 && p.cargo === 'heavy' && p.base.saw === 2 && p.wood.logs === 0 && p.wood.stock === 0, 'alter Stand lädt mit leerem Holz-Konto'); p.save(); check(st.getItem('schlammkriecher.stand') === old, 'Speichern ändert ihn nicht');
  p.felled(); p.stock(3); p.setCargo('empty'); const q = new Progress(st); check(q.cargo === 'empty' && q.wood.trees === 1 && q.wood.stock === 3 && q.credits === 3120 && q.car === 'fourby', 'Holz-Konto und leerer Anhänger überstehen das Neuladen');
  const r = new Progress(memory()); check(r.importText(q.exportText()) && r.wood.stock === 3 && r.cargo === 'empty', 'auch über das Text-Backup');
  const bad = normalize({ ...JSON.parse(old), cargo: 'toString', wood: { trees: -4, logs: 'x', loads: 2.7, stock: 1e12, mehr: 5 } }); check(bad.cargo === 'none' && bad.wood.trees === 0 && bad.wood.logs === 0 && bad.wood.loads === 2 && bad.wood.stock === 999999 && !('mehr' in bad.wood), 'Unsinn wird aussortiert');
  check(!('wood' in normalize({})) && !q.setCargo('voll') && q.setCargo('none'), 'neues Spiel ohne Holzfeld, unbekannte Ladung abgelehnt');
}

if (part === 'plaetze') for (const key of Object.keys(MAPS)) {
  const s = scene(key, 'starter', 'none'), { cuts } = map, trees = cuts.flatMap(p => p.trees), other = [...map.obstacles(), ...anchorObstacles(s.anchors)], gap = (l, t, r) => Math.min(...l.map(o => Math.hypot(o.x - t.x, o.z - t.z) - (r ? o.r : 0)));
  console.log(`Plätze: ${map.name}`); check(cuts.length >= 2 && cuts.length <= 3 && cuts.every(p => p.trees.length >= 4 && p.trees.length <= 6), 'zwei bis drei Plätze mit vier bis sechs Bäumen', cuts.map(p => `${p.name} ${p.trees.length}`).join(', '));
  check(trees.some(t => t.kind === 'birch') === (key === 'taiga'), key === 'taiga' ? 'auch Birken' : 'Fichten und Kiefern');
  const a = Math.min(...trees.map(t => gap(s.anchors, t))); check(a > 6, 'weit weg von jedem Winden-Anker', `mindestens ${a.toFixed(1)} m`);
  check(s.h.trees.every(t => !t.ob.anchor) && s.obst.filter(o => o.anchor).length === s.anchors.length && s.obst.filter(o => o.cut).length === trees.length, 'kein Anker ist fällbar, jeder Baum hat ein eigenes Hindernis');
  const d = Math.min(...trees.map(t => map.trailDist(t.x, t.z))), e = Math.min(...trees.map(t => gap(other, t, true))), c = Math.min(...trees.map(t => gap([...map.CHECKPOINTS, map.GOAL], t))); check(d > 4.2 && e > 1.1 && c > 8, 'außerhalb der Spur, frei von Stämmen und Checkpoints', `Spur ${d.toFixed(1)} m, Hindernis ${e.toFixed(1)} m, Checkpoint ${c.toFixed(0)} m`);
  const b = [0, 0]; check(trees.every(t => { map.border(t.x, t.z, b); return !b[0] && !b[1] && map.mudDepth(t.x, t.z) < 0.01 && !(map.waterLevel(t.x, t.z) > map.hardHeight(t.x, t.z)); }), 'innerhalb der Karte, trocken und fest');
  // Kein markierter Baum steht zwischen Verfolgerkamera und Auto
  let block = 0, n = 0; const cut = s.obst.filter(o => o.cut), P = key === 'forst' ? Array.from({ length: 360 }, (_, z) => [T.pathX(z), z, T.pathYaw(z)]) : map.paths.main.map((p, i, l) => { const q = l[Math.min(i + 1, l.length - 1)], r = l[Math.max(0, i - 1)]; return [p.x, p.z, Math.atan2(q.x - r.x, q.z - r.z)]; });
  for (const [x, z, yaw] of P) for (const side of [2.9, -1.5]) for (const far of [5, 7.7, 10]) { n++; const y = map.hardHeight(x, z); if (blocker(cut, x - Math.sin(yaw) * far + Math.cos(yaw) * side, y + 1.8, z - Math.cos(yaw) * far - Math.sin(yaw) * side, x, y + 0.9, z, 0.3, null)) block++; }
  check(block === 0, 'nicht in der Sichtlinie der Kamera', `${n} Blicke`);
  for (const p of cuts) { const q = scene(key, 'starter', 'empty'), pos = park(q, p), h = q.h, far = Math.max(...h.trees.filter(t => t.plot === p).map(t => Math.hypot(t.x - pos.x, t.z - pos.z))); check(h.trees.filter(t => t.plot === p).every(t => map.trailDist(t.x, t.z) < 15), `${p.name}: vom Weg aus erreichbar`, `Fahrzeug ${map.trailDist(pos.x, pos.z).toFixed(1)} m neben der Spur, entferntester Baum ${far.toFixed(0)} m`); }
}

if (part === 'gehen') for (const key of ['forst', 'taiga']) {
  console.log(`Zu Fuß: ${MAPS[key].name}`);
  for (const k of ['starter', 'fourby', 'ural']) { const s = scene(key, k, 'heavy'); s.car.place(map.START.x, map.START.z + 4, map.START.yaw); settle(s, 1); const ok = s.man.leave(s.car, s.mud), dx = s.man.p[0] - s.car.p[0], left = dx * Math.cos(s.car.yaw()) - (s.man.p[2] - s.car.p[2]) * Math.sin(s.car.yaw()); check(ok && left > s.car.spec.size[0] / 2 + 0.3 && left < s.car.spec.size[0] / 2 + 1.6 && s.man.toCar(s.car) < WALK.reach, `${k}: steigt an der Fahrertür aus`, `${left.toFixed(2)} m neben der Mitte`); }
  // Zufällige Wege über die ganze Karte: nie im Auto, nie in Stämmen, nie draußen, nie unter dem Boden
  const s = scene(key, 'ural', 'heavy'), { man, car, mud } = s, b = [0, 0]; let out = 0, inside = 0, stuck = 0, low = 0, top = 0, hop = 0, seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, spots = map.CHECKPOINTS.map(c => [c.x, c.z]).concat([[map.START.x, map.START.z], [map.GOAL.x, map.GOAL.z]]);
  for (const [x, z] of spots) { car.place(x, z, 0); settle(s, 0.4); if (!man.leave(car, mud)) { stuck++; continue; }
    for (let n = 0, look = 0, was = 0; n < 1500; n++) { if (n % 90 === 0) look = rnd() * 6.28; man.step(1 / 30, 0, 1, look, car, mud, 0, false); hop = Math.max(hop, man.pace / 30); if (n % 30 === 29) { top = Math.max(top, man.way - was); was = man.way; } map.border(man.p[0], man.p[2], b); if (Math.hypot(...b) > 0.02) out++; if (s.obst.some(o => o.top > man.p[1] + 0.5 && Math.hypot(o.x - man.p[0], o.z - man.p[2]) < o.r + 0.05)) inside++; if (man.toCar(car) < 0.12) inside++; if (map.hardHeight(man.p[0], man.p[2]) - man.p[1] > 0.45 || !Number.isFinite(man.p[1])) low++; } }
  check(!stuck && !out && !low && inside < 5, 'bleibt auf der Karte, außerhalb von Auto und Stämmen', `${spots.length} Orte, je 50 s, draußen ${out}, in etwas ${inside}, unter dem Boden ${low}`); check(top < WALK.speed * 1.1 && hop < 0.12, 'ruhiges Gehtempo, kein Springen', `höchstens ${(top * 3.6).toFixed(1)} km/h je Sekunde, ${(hop * 100).toFixed(0)} cm je Bild`);
  const pace = (x, z, yaw) => { car.place(map.START.x, map.START.z, 0); man.p[0] = x; man.p[2] = z; man.p[1] = map.hardHeight(x, z); man.vx = man.vz = 0; let w = 0; for (let n = 0; n < 45; n++) { man.step(1 / 30, 0, 1, yaw, car, mud, 0, false); if (n > 25) w += man.pace / 19; } return w; };
  let wet = null, thick = 0; for (const p of mud.tiles) for (let i = 0; i < 150; i++) { const x = p.x0 + (i % 15) * 0.2, z = p.z0 + Math.floor(i / 15) * 0.3, t = Math.min(...[0, 0.4, 0.8, 1.2, 1.6].map(d => mud.thickness(x, z + d))); if (t > thick) { thick = t; wet = [x, z]; } }
  if (wet) { const dry = pace(map.START.x + 3, map.START.z + 3, 0), slow = pace(...wet, 0); check(slow < dry * 0.75, 'im tiefen Schlamm deutlich langsamer', `${dry.toFixed(2)} gegen ${slow.toFixed(2)} m/s bei ${(thick * 100).toFixed(0)} cm`); } else check(false, 'Schlammstelle gefunden');
  if (key === 'taiga') { const r = map.water[0]; let deep = 0; for (const x of [-60, -20, 40]) { man.p[0] = x; man.p[2] = r.z0 - 6; man.p[1] = map.hardHeight(x, r.z0 - 6); for (let n = 0; n < 1500; n++) { man.step(1 / 30, 0, 1, 0, car, mud, 0, false); deep = Math.max(deep, map.waterLevel(man.p[0], man.p[2]) - map.hardHeight(man.p[0], man.p[2])); } } check(deep < WALK.ford + 0.05, 'geht nie ins tiefe Wasser', `höchstens ${deep.toFixed(2)} m`); }
}

/* Der ganze Ablauf: aussteigen, fällen, ablängen, aufladen, verkaufen */
if (part === 'zyklus') for (const [key, carKey, cargo] of [['forst', 'starter', 'empty'], ['taiga', 'starter', 'empty'], ['forst', 'ural', 'none'], ['taiga', 'ural', 'empty']]) for (const plot of MAPS[key].cuts) {
  const s = scene(key, carKey, cargo), { h, man, car, log } = s, p = map.cuts.find(q => q.name === plot.name), room = Harvest.room(car); park(s, p); const anchors = JSON.stringify(s.anchors.map(a => [a.x, a.y, a.z])), m0 = car.mass + (car.trailer.on ? car.trailer.mass : 0);
  let ok = man.leave(car, s.mud), why = ok ? '' : 'aussteigen', n = 0, fell = 0, near = 9, worst = 1, reach = 0; car.handbrake = true;
  for (const t of h.trees.filter(t => t.plot === p)) {
    if (!walk(s, t.x, t.z, () => offer(s).kind === 'fell' && h.act.tree === t)) { why ||= `kommt nicht an Baum ${t.n}`; continue; }
    let sec = 0; const px = man.p[0], pz = man.p[2]; while (h.saw(1 / 30, px, pz, car) < 1) { sec += 1 / 30; offer(s); } if (Math.abs(sec - LUMBER.fell) > 0.1) why ||= `Fällen dauert ${sec.toFixed(1)} s`;
    worst = Math.min(worst, (t.dx * (t.x - px) + t.dz * (t.z - pz)) / Math.hypot(t.x - px, t.z - pz)); let air = 0; while (t.state === 1 && air < 9) { h.step(1 / 60); air += 1 / 60; } if (t.state !== 2 || air < 1.4 || air > 6) why ||= `Baum ${t.n} fällt ${air.toFixed(1)} s`;
    // Liegt er im Fahrzeug? Abstand des Stamms zur Mitte von Auto und Anhänger
    near = Math.min(near, h.along(t, car.p[0], car.p[2]) - car.spec.size[0] / 2, car.trailer.on ? h.along(t, car.trailer.p[0], car.trailer.p[2]) - 0.8 : 9); if (t.ob.kind !== 'Baumstumpf' || t.ob.top > t.y + 0.7) why ||= 'Stumpf fehlt';
    fell++; if (!walk(s, t.x + t.dx * 3, t.z + t.dz * 3, () => offer(s).kind === 'cut' && h.act.tree === t)) { why ||= `kommt nicht an Stamm ${t.n}`; continue; } while (h.saw(1 / 30, man.p[0], man.p[2], car) < 1) offer(s); if (t.pieces.some(q => q.state !== 1) || t.pieces.length !== LUMBER.pieces) why ||= 'Kurzholz fehlt';
    for (const q of t.pieces) {
      if (Harvest.room(car) < 1) break; const b = [0, 0]; map.border(q.x, q.z, b); reach = Math.max(reach, h.reach(q, car)); if (!walk(s, q.x, q.z, () => offer(s).kind === 'load' && h.act.piece === q)) { why ||= `kommt nicht an Stück ${q.n}`; continue; }
      if (h.act.why) { if (h.act.why === 'Fahr näher ran') continue; why ||= h.act.why; continue; } const was = onBoard(car); if (!h.load(car)) { why ||= 'lädt nicht'; continue; } if (h.load(car)) why ||= 'zwei auf einmal'; for (let t2 = 0; t2 < LUMBER.load + 0.05; t2 += 1 / 60) { h.step(1 / 60); settle(s, 1 / 60); } if (onBoard(car) !== was + 1) why ||= 'Stamm nicht gezählt'; n++;
    }
  }
  settle(s, 1); const m1 = car.mass + (car.trailer.on ? car.trailer.mass : 0), full = Math.min(room, p.trees.length * LUMBER.pieces);
  check(ok && !why && fell === p.trees.length && n >= full * 0.75 && m1 - m0 === n * LUMBER.mass, `${MAPS[key].name}, ${p.name}, ${carKey}${cargo === 'empty' ? ' mit leerem Anhänger' : ''}`, `${why ? why + ', ' : ''}${fell} Bäume, ${n} von ${full} Stämmen vom selben Stellplatz, +${m1 - m0} kg, weitester ${reach.toFixed(1)} m`);
  check(worst > 0.15 && near > -0.05, '  fällt vom Spieler weg und nicht aufs Fahrzeug', `Richtung ${worst.toFixed(2)}, Abstand ${near.toFixed(1)} m`);
  check(anchors === JSON.stringify(s.anchors.map(a => [a.x, a.y, a.z])) && s.obst.filter(o => o.anchor).every(o => o.kind !== 'Baumstumpf') && log.filter(l => l === 'thud').length === fell && log.filter(l => l === 'loaded').length === n, '  Anker unberührt, jeder Schritt meldet sich genau einmal');
  const store = new Progress(memory()), c = store.credits, k = onBoard(car); store.sell(unload(car)); check(store.credits - c === k * LUMBER.price && onBoard(car) === 0 && car.mass === car.spec.mass && unload(car) === 0, '  abgeladen und bezahlt', `${store.credits - c} Cr`);
  h.reset(); check(h.trees.every(t => t.state === 0 && t.ob.kind === 'Baumstamm') && h.pieces.every(q => q.state === 0) && !h.lift && h.moving === 0, '  neue Fahrt: alle Bäume stehen wieder');
}

if (part === 'gewicht') {
  console.log('Gewicht'); const a = scene('forst', 'fourby', 'empty'), b = scene('forst', 'fourby', 'heavy'); for (const s of [a, b]) s.car.place(0, 10, 0); a.car.trailer.stow(12); settle(a, 3); settle(b, 3); const A = a.car.trailer, B = b.car.trailer;
  check(A.mass === B.mass && A.comH === B.comH && A.I.every((v, n) => v === B.I[n]) && Math.abs(A.p[1] - B.p[1]) < 0.004, '12 eigene Stämme verhalten sich wie Holz schwer', `Höhe ${A.p[1].toFixed(3)} gegen ${B.p[1].toFixed(3)} m`);
  const s = scene('forst', 'starter', 'empty'); s.car.place(0, 10, 0); settle(s, 2); let last = 0, jump = 0, rise = 0, bad = 0; const t = s.car.trailer, load = () => (t.wheels[0].N + t.wheels[1].N) / G;
  const start = t.p[1] - t.comH; for (let n = 1; n <= 12; n++) { const y = t.p[1] - t.comH; t.stow(n); jump = Math.max(jump, Math.abs(t.p[1] - t.comH - y)); settle(s, 0.8); rise = Math.max(rise, Math.abs(t.p[1] - t.comH - start)); const w = load(); if (w < last + 30) bad++; last = w; }
  check(jump < 0.001 && rise < 0.03 && !bad, 'Radlast wächst Stamm für Stamm, der Rahmen springt nicht', `${last.toFixed(0)} kg auf der Achse, Bewegung ${(rise * 100).toFixed(1)} cm`); t.stow(99); check(t.logs === 12, 'nie mehr als 12 auf dem Anhänger');
  const u = scene('forst', 'ural', 'none'), c = u.car; c.place(0, 10, 0); settle(u, 2); const N = () => c.wheels.map(w => w.N / G), p0 = c.p[1], e = N(); check(c.extra === 0 && c.mass === c.spec.mass && c.I === c.dry, 'Pritsche leer: rechnet genau wie immer'); c.stow(20); settle(u, 2.5); const f = N(), sum = l => l.reduce((x, y) => x + y, 0);
  check(c.logs === 14 && Math.abs(sum(f) - sum(e) - 14 * LUMBER.mass) < 25 && c.p[1] < p0 - 0.002, 'Pritsche voll: Federn sacken ein, Achsen tragen das Holz', `+${(sum(f) - sum(e)).toFixed(0)} kg, davon hinten ${(sum(f.slice(2)) - sum(e.slice(2))).toFixed(0)} kg, ${((p0 - c.p[1]) * 100).toFixed(1)} cm tiefer`);
  c.refit('ural'); check(c.logs === 14, 'Umbau am selben Auto behält das Holz'); c.refit('starter'); check(c.logs === 0 && c.mass === c.spec.mass, 'der Starter hat keine Pritsche');
  // Bergauf am Wurzelhang zieht ein voller Zug spürbar schwerer
  const climb = n => { const q = scene('forst', 'fourby', 'empty'); q.car.place(T.pathX(140), 140, T.pathYaw(140)); q.car.trailer.stow(n); let sec = 0; while (q.car.p[2] < 152 && sec < 60) { q.car.input.gas = 0.5; q.car.input.steer = Math.max(-1, Math.min(1, 3 * angle(Math.atan2(T.pathX(q.car.p[2] + 3) - q.car.p[0], 3) - q.car.yaw()))); q.car.step(STEP); sec += STEP; } return sec; }, l = climb(0), h = climb(12); check(h > l * 1.04, 'voll bergauf langsamer als leer', `${l.toFixed(1)} s gegen ${h.toFixed(1)} s`);
  // Handbremse hält am steilsten Stück, auch mit vollem Zug
  const hill = scene('forst', 'starter', 'empty'); hill.car.place(T.pathX(150), 150, T.pathYaw(150)); hill.car.trailer.stow(12); hill.car.handbrake = true; settle(hill, 3); const z0 = hill.car.p[2]; settle(hill, 8); check(Math.abs(hill.car.p[2] - z0) < 0.12, 'Handbremse hält den vollen Zug am Hang', `${(Math.abs(hill.car.p[2] - z0) * 100).toFixed(1)} cm in 8 s`);
}

/* Fahrt mit Anhänger: ruhig in der Kupplung, leer wie voll */
if (part.startsWith('weg')) for (const [key, carKey, logs, bed, from, to] of { weg1: [['forst', 'starter', 0, 0, 2, 130], ['forst', 'fourby', 0, 0, 2, 372]], weg2: [['forst', 'fourby', 12, 0, 2, 372], ['taiga', 'fourby', 0, 0, 0, 90]], weg3: [['forst', 'ural', 12, 14, 2, 372]] }[part]) {
  const s = scene(key, carKey, 'empty'), { car, mud } = s, t = car.trailer, X = key === 'forst' ? z => z > 60 && z < 123 ? T.bypassX(z) : z > 230 ? T.at(z, T.crestU(z)) : T.pathX(z) : z => { const p = map.paths.main; let i = 0; while (i < p.length - 1 && p[i].z < z) i++; return p[i].x; };
  car.place(X(from), from, 0); t.stow(logs); car.stow(bed); let sec = 0, jerk = 0, bend = 0, tilt = 0, stuck = 0, top = from, bad = 0, n = 0;
  while (car.p[2] < to && sec < 330 && stuck < 9) { const a = [...t.v], d = angle(Math.atan2(X(car.p[2] + 3.2) - car.p[0], 3.2) - car.yaw()); car.input.steer = Math.max(-1, Math.min(1, d * 3)); car.input.gas = Math.max(0.06, Math.min(0.7, 0.25 + (2.2 - car.speed) * 0.5)); car.input.brake = car.speed > 3.4 ? 1 : 0; car.step(STEP); if (n++ % 4 === 0) { mud.relax(1 / 60); for (const p of mud.tiles) p.dirty = false; } sec += STEP;
    if (![...t.p, ...t.v, ...car.p].every(Number.isFinite)) { bad++; break; } if (sec > 0.5) jerk = Math.max(jerk, Math.hypot(t.v[0] - a[0], t.v[1] - a[1], t.v[2] - a[2])); bend = Math.max(bend, Math.abs(t.bend)); tilt = Math.max(tilt, Math.acos(Math.min(1, t.m[4]))); if (car.p[2] > top + 0.05) { top = car.p[2]; stuck = 0; } else stuck += STEP; }
  check(!bad && car.p[2] >= to && jerk < 1 && bend < 1.1 && tilt < 0.8, `${MAPS[key].name}, ${carKey}, ${logs} Stämme${bed ? ` und ${bed} auf der Pritsche` : ''}`, `${car.p[2] >= to ? sec.toFixed(0) + ' s' : 'steckt bei z=' + car.p[2].toFixed(0)}, größter Ruck ${jerk.toFixed(2)} m/s je Schritt, Knick ${(bend * 57.3).toFixed(0)}°, Kippen ${(tilt * 57.3).toFixed(0)}°`);
}

if (part === 'speicher') {
  console.log('Speicher'); const s = scene('forst', 'fourby', 'empty'), { h, man, car, mud } = s; park(s, map.cuts[0]); man.leave(car, mud); const go = n => { for (let k = 0; k < n; k++) { offer(s); h.settle(1 / 60); man.step(1 / 60, Math.sin(k * 0.01), Math.cos(k * 0.013), k * 0.004, car, mud, h.under(man.p[0], man.p[2]), false); h.step(1 / 60); car.step(STEP); } };
  go(6000); gc(); const a = process.memoryUsage().heapUsed; let used = 0; go(12000); used = process.memoryUsage().heapUsed - a; gc(); const left = process.memoryUsage().heapUsed - a; check(left < 1.5e5, 'zu Fuß: nichts bleibt liegen', `${Math.round(left / 1024)} kB nach 12 000 Bildern, unterwegs ${(used / 12000).toFixed(0)} Byte je Bild`);
}
process.exit(failed ? 1 : 0);
