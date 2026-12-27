/* Prüfung von Ton, Partikeln und Vibration ohne Browser:  node tests/rueckmeldung.mjs
   Der AudioContext ist nachgebaut und kann fehlen, blocken oder abstürzen. */
import { Sound } from '../js/audio.js';
import { Haptics } from '../js/haptics.js';
import { createEffects, MUD_MAX, SMOKE_MAX, SPRAY_MAX } from '../js/effects.js';
import { MudField } from '../js/mudpatch.js';
import { Vehicle } from '../js/physics.js';
import * as T from '../js/track.js';
import { map, useMap } from '../js/maps.js';

let failed = 0;
const check = (ok, name, info = '') => { if (!ok) failed++; console.log(`${ok ? '  ok  ' : 'FEHLER'} ${name}${info ? '  – ' + info : ''}`); };
const wait = ms => new Promise(r => setTimeout(r, ms));
class Store { constructor(o = {}) { this.o = o; } getItem(k) { return this.o[k] ?? null; } setItem(k, v) { this.o[k] = String(v); } }
const BAD_STORE = { getItem() { throw new Error('gesperrt'); }, setItem() { throw new Error('gesperrt'); } };
console.warn = () => {};

/* ---------- Nachbau der Web Audio API: zählt Knoten, prüft Werte ---------- */
let nodes = 0, sources = 0, badValue = 0, contexts = 0;
class Param {
  constructor(v = 0) { this.value = v; this.goal = v; }
  setTargetAtTime(v, t, tau) { if (![v, t, tau].every(Number.isFinite) || tau <= 0) badValue++; this.goal = v; return this; }
  setValueAtTime(v, t) { if (![v, t].every(Number.isFinite)) badValue++; this.value = this.goal = v; return this; }
  cancelScheduledValues() { return this; }
}
const node = extra => { nodes++; return { connect() {}, disconnect() {}, gain: new Param(1), frequency: new Param(350), Q: new Param(1), ...extra }; };
class FakeAudio {
  constructor() { contexts++; this.state = 'suspended'; this.currentTime = 0; this.destination = {}; this.onstatechange = null; this.blocked = FakeAudio.blocked; }
  go(s) { return new Promise((ok, no) => setTimeout(() => { if (s === 'running' && this.blocked) return no(new Error('NotAllowedError')); if (this.state !== s) { this.state = s; this.onstatechange?.(); } ok(); }, 5)); }
  resume() { return this.go('running'); } suspend() { return this.go('suspended'); } close() { return this.go('closed'); }
  createGain() { return node(); } createBiquadFilter() { return node(); } createWaveShaper() { return node(); }
  createDynamicsCompressor() { return node({ threshold: new Param(), ratio: new Param(), attack: new Param(), release: new Param() }); }
  createOscillator() { return node({ start() {} }); }
  createBufferSource() { sources++; return node({ playbackRate: new Param(1), start() {} }); }
  createBuffer(c, n, rate) { const d = new Float32Array(n); return { duration: n / rate, getChannelData: () => d }; }
}
FakeAudio.blocked = false;
const page = () => { const on = {}; return { addEventListener: (n, f, o) => { if (!o.passive) failed++; on[n] = f; }, touch: () => on.pointerup() }; };
const newCar = (key = 'starter', x = T.pathX(52), z = 50) => { const car = new Vehicle(new MudField(T.MUD_TILES), []); car.setCar(key); car.place(x, z, 0); return car; };
const audible = s => s.playing && s.master.gain.goal > 0;

console.log('Ton: Entsperren, Stummschalten, Pausen');
{
  const store = new Store(), p = page(), s = new Sound(store, FakeAudio); s.listen(p);
  const car = newCar(); s.update(car, 1 / 60, 0, 0); s.pause('hidden', true); s.pause('hidden', false);
  check(contexts === 0, 'vor der ersten Berührung entsteht kein AudioContext');
  p.touch(); await wait(20); check(audible(s) && contexts === 1, 'erste Berührung entsperrt');
  p.touch(); p.touch(); check(contexts === 1, 'weitere Berührungen legen nichts Neues an');
  s.pause('garage', true); check(s.master.gain.goal === 0, 'Garage: sofort ausgeblendet'); await wait(120); check(s.ctx.state === 'suspended', 'Garage: Context angehalten');
  s.pause('hidden', true); s.pause('hidden', false); await wait(30); check(!audible(s) && s.ctx.state === 'suspended', 'App-Wechsel in der Garage: bleibt danach still');
  s.pause('garage', false); await wait(20); check(audible(s), 'Garage zu: Ton ist wieder da');
  for (let n = 0; n < 40; n++) s.pause('hidden', n % 2 === 0); await wait(140); check(audible(s), '20 schnelle App-Wechsel: kein Hänger, Ton läuft');
  for (let n = 0; n < 41; n++) s.pause('hidden', n % 2 === 0); await wait(140); check(!audible(s) && s.ctx.state === 'suspended', 'endet der Wechsel im Hintergrund, bleibt es still'); s.pause('hidden', false); await wait(20);
  s.ctx.state = 'interrupted'; s.ctx.blocked = true; s.ctx.onstatechange(); await wait(20); s.update(car, 1 / 60, 0, 0); check(!s.playing && s.available, 'Anruf auf iOS: still, aber nicht kaputt');
  s.ctx.blocked = false; p.touch(); await wait(20); check(audible(s), 'nächste Berührung holt den Ton zurück');
  check(s.toggle() === false && store.o['schlammkriecher.ton'] === 'aus', 'Stummschalten wird gespeichert'); await wait(120); check(s.ctx.state === 'suspended', 'stumm: Context angehalten');
  p.touch(); await wait(20); check(!s.playing, 'Berührung hebt Stumm nicht auf');
  const n0 = contexts, q = page(), s2 = new Sound(store, FakeAudio); s2.listen(q); q.touch(); check(s2.muted && contexts === n0, 'nach dem Neuladen weiter stumm, ohne AudioContext');
  check(s2.toggle() === true && contexts === n0 + 1, 'Ton-Taste entsperrt selbst');
}

console.log('Ton: fehlende oder kaputte Audio-Unterstützung');
{
  const car = newCar(), run = async (name, store, Ctx, avail) => {
    let err = ''; const p = page(); let s;
    try { s = new Sound(store, Ctx); s.listen(p); p.touch(); await wait(20); s.update(car, 1 / 60, 1, 1); s.pause('garage', true); s.pause('garage', false); s.toggle(); s.toggle(); p.touch(); await wait(20); s.update(car, 1 / 60, 1, 1); } catch (e) { err = e.message; }
    check(!err && s.available === avail, name, err);
  };
  await run('Browser ohne AudioContext', null, null, false);
  await run('AudioContext wirft beim Anlegen', null, class { constructor() { throw new Error('NotSupported'); } }, false);
  await run('Klangkette lässt sich nicht aufbauen', null, class extends FakeAudio { createWaveShaper() { throw new Error('fehlt'); } }, false);
  await run('localStorage gesperrt', BAD_STORE, FakeAudio, true);
  FakeAudio.blocked = true; await run('AudioContext dauerhaft geblockt', null, FakeAudio, true); FakeAudio.blocked = false;
}

/* ---------- Partikel mit nachgebautem Three.js ---------- */
class Attr { constructor(a, n) { this.array = a; this.itemSize = n; } setUsage() { return this; } }
const THREE = {
  InstancedMesh: class { constructor(g, m, n) { this.instanceMatrix = new Attr(new Float32Array(n * 16), 16); this.count = n; } },
  OctahedronGeometry: class {}, MeshLambertMaterial: class {}, InstancedBufferAttribute: Attr, BufferAttribute: Attr, DynamicDrawUsage: 1,
  BufferGeometry: class { setAttribute() {} setDrawRange(a, n) { this.n = n; } }, ShaderMaterial: class { constructor(o) { Object.assign(this, o); } }, Color: class {}, Points: class {}
};
console.log('Gischt in der Furt');
{
  useMap('taiga'); const added = [], fx = createEffects(THREE, { add: o => added.push(o) }, true), car = new Vehicle(new MudField(map.tiles), [], []); car.setCar('fourby'); car.place(-10.24, 95, 0); check(added.length === 3, 'ein eigener Topf, nur auf Karten mit Wasser');
  const go = (sec, gas) => { let top = 0; for (let n = 0; n < sec * 60; n++) { car.input.gas = gas; car.input.steer = 0; for (let k = 0; k < 4; k++) car.step(1 / 240); fx.step(car, 1 / 60); top = Math.max(top, fx.spray); } return top; };
  check(go(1, 0.6) === 0 && car.wade === 0, 'an Land keine Gischt'); car.place(-10.24, 118, 0); go(3, 0); check(fx.spray === 0 && car.wade > 0.4, 'im Stand keine Gischt'); car.place(-10.24, 110, 0); const full = go(4, 0.8); check(full > 8 && full <= SPRAY_MAX && car.wade > 0.3, 'Fahrt durch die Furt spritzt', `bis ${full} Tropfen, Wattiefe ${car.wade.toFixed(2)} m`);
  fx.setLevel(2); go(2, 0); car.place(-10.24, 110, 0); const low = go(4, 0.8); check(low < full * 0.45 && low <= SPRAY_MAX * 0.2, 'niedrige Stufe: stark gedrosselt', `bis ${low}`); go(3, 0); car.place(0, 0, 0); go(3, 0); check(fx.spray === 0, 'alles klingt wieder ab'); useMap('forst');
}
console.log('Partikel und Klang während der Fahrt');
{
  const added = [], fx = createEffects(THREE, { add: o => added.push(o) }), p = page(), s = new Sound(null, FakeAudio); s.listen(p); p.touch(); await wait(20);
  const car = newCar('starter', T.pathX(52), 51), clods = added[0], buffer = clods.instanceMatrix.array; let mud = 0, smoke = 0, bad = 0, thumps = 0, top = {};
  const base = nodes, drive = (sec, gas, each) => {
    car.input.gas = gas;
    for (let n = 0; n < sec * 60; n++) {
      for (let k = 0; k < 4; k++) car.step(1 / 240); car.mud.relax(1 / 60); for (const t of car.mud.tiles) t.dirty = false;
      fx.step(car, 1 / 60); s.ctx.currentTime += 1 / 60; s.update(car, 1 / 60, car.hit, car.rub); if (car.hit > 0.28) thumps++; car.hit = car.rub = 0;
      for (const k of ['grind', 'squelch', 'engRate', 'engCut']) top[k] = Math.max(top[k] || 0, s.k[k].v);
      mud = Math.max(mud, fx.mud); smoke = Math.max(smoke, fx.smoke); for (let i = 0; i < fx.mud * 16; i++) if (!Number.isFinite(buffer[i])) bad++; each?.();
    }
  };
  const g = k => s.k[k].v;
  drive(2, 0); check(fx.mud === 0 && fx.smoke === 0 && g('click') === 0 && g('motor') === 0 && g('grind') < 0.02 && g('eng') > 0.1, 'im Stand: nur Leerlauf, keine Partikel');
  const idle = { rate: g('engRate'), cut: g('engCut') };
  drive(1, 1); check(smoke > 0, 'Anfahren unter Last: Auspuffstoß', `${smoke} Wölkchen`);
  drive(5, 1); check(mud > 5 && top.grind > 0.1 && top.squelch > 0.05, 'Durchdrehen im Schlamm: Brocken, Reiben und Schmatzen', `bis ${mud} Brocken, Reiben ${top.grind.toFixed(2)}, Schmatzen ${top.squelch.toFixed(2)}`);
  check(top.engRate > idle.rate * 1.2 && top.engCut > idle.cut * 1.3, 'Motor dreht hoch und klingt unter Last offener', `${(idle.rate * 40).toFixed(0)} → ${(top.engRate * 40).toFixed(0)} Zündungen/s`);
  check(top.engRate * 40 < 90 && top.engCut < 1100, 'Motor bleibt dumpf');
  drive(3, 0); check(fx.mud === 0 && fx.smoke === 0 && !clods.visible, 'Gas weg: alle Partikel verschwinden');
  // Pool am Anschlag: 60 s mit künstlich extremem Schlupf
  const real = car.step.bind(car); car.step = dt => { real(dt); for (const w of car.wheels) { w.spray = 6; w.mud = 1; w.sink = 0.3; } car.effort = Math.random(); };
  mud = smoke = 0; drive(5, 1); globalThis.gc?.(); const h0 = process.memoryUsage().heapUsed, n0 = nodes; drive(25, 1); globalThis.gc?.();
  check(mud <= MUD_MAX && smoke <= SMOKE_MAX && mud > MUD_MAX * 0.5, 'Pool hält seine Obergrenze', `${mud}/${MUD_MAX} Brocken, ${smoke}/${SMOKE_MAX} Wölkchen`);
  check(added.length === 2 && clods.instanceMatrix.array === buffer && bad === 0, 'dieselben Felder, keine neuen Objekte in der Szene, keine ungültigen Zahlen');
  if (globalThis.gc) check(process.memoryUsage().heapUsed - h0 < 3e5, 'Speicher wächst nicht', `${Math.round((process.memoryUsage().heapUsed - h0) / 1024)} kB nach 25 s Dauerfeuer`);
  check(nodes - n0 <= 2 * (thumps + 1) && nodes > base - 1, 'Ton legt in der Fahrt keine Knoten an, außer je Schlag zwei');
  car.input.gas = 0; mud = 0; fx.setLevel(1); drive(3, 1); mud = 0; drive(3, 1); check(mud > 0 && mud <= MUD_MAX * 0.45 + 1, 'Stufe 1: gedrosselt', `bis ${mud}`);
  fx.setLevel(2); drive(2, 1); check(fx.mud === 0 && fx.smoke === 0, 'Stufe 2: aus');
  check(badValue === 0, 'nur gültige Werte an die Tonregler');
}

console.log('Winde: Klang nur beim Einziehen');
{
  const p = page(), s = new Sound(null, FakeAudio); s.listen(p); p.touch(); await wait(20);
  const a = { type: 'post', name: 'Test', x: 0, y: 0.8, z: 20, h: 0.75, r: 0.17 }, car = new Vehicle(new MudField(T.MUD_TILES), [], [a]); car.setCar('starter'); car.place(0, 5, 0);
  const run = sec => { for (let n = 0; n < sec * 60; n++) { for (let k = 0; k < 4; k++) car.step(1 / 240); s.ctx.currentTime += 1 / 60; s.update(car, 1 / 60, 0, 0); } };
  run(1); car.winch.attach(car, a); run(1); check(s.k.click.v === 0 && s.k.motor.v === 0, 'eingehängt, nicht gezogen: still');
  car.input.winch = 1; run(2); const free = s.k.click.v; check(free > 0 && s.k.motor.v > 0, 'Ziehen: Surren und Klicken', `Zugkraft ${Math.round(car.winch.load * 100)} %`);
  const f = car.force; car.force = function (...q) { f.apply(this, q); }; const st = car.step.bind(car); car.step = dt => { const z = car.p[2]; st(dt); car.p[2] = lerpTo(z, car.p[2]); car.v[2] *= 0.9; };
  function lerpTo(x, y) { return x + (y - x) * 0.3; }
  run(2); check(s.k.motorCut.v > 400 && s.k.clickF.v > 850, 'hohe Last klingt gespannter', `Zugkraft ${Math.round(car.winch.load * 100)} %`);
  car.input.winch = 0; run(0.5); check(s.k.click.v === 0 && s.k.motor.v === 0, 'losgelassen: still');
}

console.log('Vibration');
{
  const log = [], nav = { vibrate: p => { log.push(p); return true; } }, store = new Store();
  const ios = new Haptics(store, {}); ios.buzz('hook'); ios.buzz('goal'); check(!ios.available, 'iOS ohne navigator.vibrate: kein Fehler');
  const h = new Haptics(store, nav); h.buzz('hook'); h.buzz('hit'); h.buzz('hit'); check(log.length === 1, 'Aufsetzer rütteln nicht direkt hintereinander'); h.buzz('checkpoint'); check(log.length === 2, 'Checkpoint gibt einen Impuls');
  h.toggle(); h.buzz('goal'); check(log.length === 2 && !new Haptics(store, nav).on, 'abschaltbar, Zustand bleibt gespeichert');
  new Haptics(null, { vibrate() { throw new Error('nein'); } }).buzz('hook'); new Haptics(null, { ...nav, userActivation: { hasBeenActive: false } }).buzz('hook'); check(log.length === 2, 'vor der ersten Berührung und bei Fehlern still');
}
console.log(failed ? `\n${failed} Fehler` : '\nAlles in Ordnung'); process.exit(failed ? 1 : 0);
