/* Klangprüfung ohne Browser:  node tests/klang.mjs   (mit --expose-gc zusätzlich Speicher)
   Rechnet die echte Klangkette aus js/audio.js während einer echten Fahrt Abtastwert für Abtastwert durch
   und prüft das Ergebnis: Kappen, NaN, Nähte, Klicks, Höhenanteil, Glättung, neue Knoten. */
import { Sound, sounds } from '../js/audio.js';
import { MudField } from '../js/mudpatch.js';
import { Vehicle } from '../js/physics.js';
import * as T from '../js/track.js';
import { map, useMap } from '../js/maps.js';

let failed = 0;
const check = (ok, name, info = '') => { if (!ok) failed++; console.log(`${ok ? '  ok  ' : 'FEHLER'} ${name}${info ? '  – ' + info : ''}`); };
const wait = ms => new Promise(r => setTimeout(r, ms));
const SR = 44100, FPS = 60, FRAME = SR / FPS, BLOCK = 105, dB = x => 10 * Math.log10(x + 1e-12);
console.warn = m => { failed++; console.log('FEHLER Warnung:', m); };

/* ---------- Kleiner Web-Audio-Rechner: nur was audio.js benutzt, Regler je Block (2,4 ms) ---------- */
class Param {
  constructor(c, v, live = true) { this.c = c; this.v = v; this.live = live; this.ev = []; this.goal = v; this.tau = 0; }
  get value() { return this.v; }
  set value(x) { if (this.live && this.c.driving) this.c.hard++; this.v = this.goal = x; this.tau = 0; }   // harter Sprung während der Fahrt
  setTargetAtTime(v, t, tau) { if (![v, t, tau].every(Number.isFinite) || tau < 0.01) this.c.bad++; this.c.sets++; this.ev.push([t, v, tau]); this.ev.sort((a, b) => a[0] - b[0]); }
  setValueAtTime(v, t) { if (!Number.isFinite(v)) this.c.bad++; if (this.owner && this.owner.loud > 1e-5) this.c.hard++; this.ev.push([t, v, 0]); }
  cancelScheduledValues(t) { this.ev = this.ev.filter(e => e[0] < t); }
  step(t, dt) {                                              // Wert am Blockende
    while (this.ev.length && this.ev[0][0] <= t + 1e-9) { const e = this.ev.shift(); this.goal = e[1]; this.tau = e[2]; if (!e[2]) this.v = e[1]; }
    if (this.tau) this.v = this.goal + (this.v - this.goal) * Math.exp(-dt / this.tau); return this.v;
  }
}
class Node {
  constructor(c) { this.c = c; this.ins = []; this.outs = new Set(); this.buf = new Float32Array(BLOCK); this.at = -1; c.nodes++; }
  connect(n) { n.ins.push(this); this.outs.add(n); }
  disconnect() { for (const n of this.outs) n.ins.splice(n.ins.indexOf(this), 1); this.outs.clear(); }
  pull(at) { if (this.at === at) return this.buf; this.at = at; const x = this.buf; x.fill(0); for (const s of this.ins) { const y = s.pull(at); for (let n = 0; n < BLOCK; n++) x[n] += y[n]; } this.run(x, this.c.currentTime, BLOCK / SR); return x; }
  run() {}
}
class Gain extends Node {
  constructor(c) { super(c); this.gain = new Param(c, 1); this.gain.owner = this; this.loud = 0; }
  run(x, t, dt) { const a = this.gain.v, b = this.gain.step(t, dt); let m = 0; for (let n = 0; n < BLOCK; n++) { x[n] *= a + (b - a) * (n + 1) / BLOCK; m = Math.max(m, Math.abs(x[n])); } this.loud = m; }
}
class Filter extends Node {
  constructor(c) { super(c); this.type = 'lowpass'; this.frequency = new Param(c, 350); this.Q = new Param(c, 1); this.gain = new Param(c, 0); this.z1 = this.z2 = 0; }
  run(x, t, dt) {
    const w = 2 * Math.PI * this.frequency.step(t, dt) / SR, cs = Math.cos(w), edge = this.type.endsWith('pass') && this.type !== 'bandpass';
    const al = Math.sin(w) / 2 / (edge ? 10 ** (this.Q.v / 20) : this.Q.v), A = 10 ** (this.gain.v / 40); let b0, b1, b2, a0 = 1 + al, a1 = -2 * cs, a2 = 1 - al;
    if (this.type === 'lowpass') { b1 = 1 - cs; b0 = b2 = b1 / 2; } else if (this.type === 'highpass') { b1 = -(1 + cs); b0 = b2 = -b1 / 2; } else if (this.type === 'bandpass') { b0 = al; b1 = 0; b2 = -al; }
    else { b0 = 1 + al * A; b1 = a1; b2 = 1 - al * A; a0 = 1 + al / A; a2 = 1 - al / A; }
    let { z1, z2 } = this; for (let n = 0; n < BLOCK; n++) { const i = x[n], y = b0 / a0 * i + z1; z1 = b1 / a0 * i - a1 / a0 * y + z2; z2 = b2 / a0 * i - a2 / a0 * y; x[n] = y; } this.z1 = z1; this.z2 = z2;
  }
}
class Shaper extends Node {
  run(x) { const c = this.curve, N = c.length - 1; for (let n = 0; n < BLOCK; n++) { const a = Math.abs(x[n]); if (a > this.c.drive) this.c.drive = a; const p = (Math.min(1, Math.max(-1, x[n])) + 1) / 2 * N, k = Math.min(N - 1, Math.floor(p)); x[n] = c[k] + (c[k + 1] - c[k]) * (p - k); } }
}
class Comp extends Node {                                    // weiches Knie von 30 dB und Pegelausgleich wie im Browser
  constructor(c) { super(c); this.threshold = new Param(c, -24); this.ratio = new Param(c, 12); this.attack = new Param(c, 0.003); this.release = new Param(c, 0.25); this.g = 0; }
  cut(l) { const o = l - this.threshold.v, s = 1 - 1 / this.ratio.v; return o <= 0 ? 0 : o < 30 ? s * o * o / 60 : s * (o - 15); }
  run(x) { const up = 1 - Math.exp(-1 / SR / this.attack.v), dn = 1 - Math.exp(-1 / SR / this.release.v), make = 0.6 * this.cut(0); for (let n = 0; n < BLOCK; n++) { const w = this.cut(20 * Math.log10(Math.abs(x[n]) + 1e-6)); this.g += (w - this.g) * (w > this.g ? up : dn); x[n] *= 10 ** ((make - this.g) / 20); } }
}
class Source extends Node {
  constructor(c) { super(c); this.playbackRate = new Param(c, 1, false); this.pos = 0; this.on = false; c.sources++; }
  start(t, off = 0) { this.on = true; this.pos = off * 22050; this.playbackRate.live = true; if (!this.loop) this.c.shots.push(this); }
  run(x, t, dt) {
    if (!this.on) return; const d = this.buffer.data, r = this.playbackRate.step(t, dt) * 22050 / SR;
    for (let n = 0; n < BLOCK; n++) { let k = Math.floor(this.pos); if (k >= d.length) { if (!this.loop) { this.on = false; this.c.ended.push(this); return; } this.pos -= d.length; k -= d.length; } const f = this.pos - k; x[n] = d[k] + ((k + 1 < d.length ? d[k + 1] : this.loop ? d[0] : 0) - d[k]) * f; this.pos += r; }
  }
}
class RenderAudio {
  constructor() { Object.assign(this, { nodes: 0, sources: 0, hard: 0, bad: 0, sets: 0, drive: 0, driving: false, currentTime: 0, state: 'suspended', shots: [], ended: [] }); this.destination = new Node(this); this.block = 0; }
  resume() { this.state = 'running'; this.onstatechange?.(); return Promise.resolve(); } suspend() { this.state = 'suspended'; return Promise.resolve(); } close() { return Promise.resolve(); }
  createGain() { return new Gain(this); } createBiquadFilter() { return new Filter(this); } createWaveShaper() { return new Shaper(this); } createDynamicsCompressor() { return new Comp(this); } createBufferSource() { return new Source(this); }
  createBuffer(_, n, rate) { const data = new Float32Array(n); return { data, duration: n / rate, getChannelData: () => data }; }
  render(out, at) { for (let n = 0; n < FRAME; n += BLOCK) { out.set(this.destination.pull(this.block++), at + n); this.currentTime += BLOCK / SR; } while (this.ended.length) { const s = this.ended.pop(); s.onended?.(); } }
}

/* ---------- Auswertung ---------- */
function highpass(d, f) { let o = d; for (const q of [0.541, 1.307]) { const w = 2 * Math.PI * f / SR, a = Math.sin(w) / 2 / q, c = Math.cos(w), a0 = 1 + a, r = new Float32Array(o.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let n = 0; n < o.length; n++) { const x = o[n], y = ((1 + c) / 2 * (x - 2 * x1 + x2) + 2 * c * y1 - (1 - a) * y2) / a0; x2 = x1; x1 = x; y2 = y1; y1 = y; r[n] = y; } o = r; } return o; }
const power = d => { let e = 0; for (const x of d) e += x * x; return e / d.length; };
function measure(d) {
  let peak = 0, nan = 0; for (const x of d) { if (!Number.isFinite(x)) nan++; peak = Math.max(peak, Math.abs(x)); }
  const h = highpass(d, 1000), from = SR / 2, e = power(d.subarray(from)); let spike = 0; for (let n = from; n < h.length; n++) spike = Math.max(spike, Math.abs(h[n]));
  return { peak, nan, rms: dB(e), high: dB(power(h.subarray(from)) / e), high3: dB(power(highpass(d, 3000).subarray(from)) / e), spike };
}

/* ---------- Fahrt mit Ton ---------- */
/* x: gerade Fahrt entlang z auf der gerade gewählten Karte, sonst Hauptlinie des Forstwegs */
async function studio(key, z, { x = null, off = 0, low = false, drive = key === 'starter' ? 0 : 1, solo = null, anchors = [], cargo = 'none' } = {}) {
  const s = new Sound(null, RenderAudio), on = {}; s.listen({ addEventListener: (n, f) => { on[n] = f; } }); on.pointerup(); await wait(1);
  const lineX = x === null ? T.pathX : () => x, car = new Vehicle(new MudField(map.tiles), map.obstacles(), anchors); car.setCar(key); car.place(lineX(z) + off, z, x === null ? T.pathYaw(z) : 0); car.low = low; car.drive = drive; car.hitch(cargo); s.note(car);
  if (solo) for (const k in s.k) if (['eng', 'air', 'gear', 'grind', 'squelch', 'suck', 'roll', 'pebble', 'rub', 'motor', 'click', 'timber', 'water', 'planks', 'saw'].includes(k) && !solo.includes(k)) s.k[k].set = () => {};
  const names = new Map(Object.entries(s.buf).map(([k, b]) => [b, k])), c = s.ctx;
  const run = (sec, gas = 0, each) => {
    const N = Math.round(sec * FPS), out = new Float32Array(N * FRAME); c.driving = true;
    for (let n = 0; n < N; n++) {
      const turn = Math.atan2(lineX(car.p[2] + 4) + off - car.p[0], 4) - car.yaw(); car.input.steer = turn > 0.05 ? 1 : turn < -0.05 ? -1 : 0; car.input.gas = gas; each?.(n / FPS);
      for (let k = 0; k < 4; k++) car.step(1 / 240); car.mud.relax(1 / 60); for (const p of car.mud.tiles) p.dirty = false;
      const { hit, rub, bump } = car; car.hit = car.rub = car.bump = 0; s.update(car, 1 / 60, hit, rub, bump); c.render(out, n * FRAME);
    }
    c.driving = false; return out;
  };
  const base = c.sources, heard = () => { const h = {}; for (const q of c.shots) { const k = names.get(q.buffer); h[k] = (h[k] || 0) + 1; } c.shots.length = 0; return h; };
  return { s, c, car, base, run, heard, v: k => s.k[k].v };
}
const list = h => Object.entries(h).map(([k, n]) => `${n}× ${k}`).join(', ') || 'nichts';

console.log('Klangdaten: gültige Zahlen, Pegel, Nähte');
for (let round = 0; round < 3; round++) {
  const bad = [], all = sounds();
  for (const k in all) {
    const { data: d, loop } = all[k], jumps = new Float32Array(d.length - 1); let peak = 0, sum = 0; for (let n = 0; n < d.length; n++) { peak = Math.max(peak, Math.abs(d[n])); sum += d[n]; if (n) jumps[n - 1] = Math.abs(d[n] - d[n - 1]); }
    const usual = jumps.sort()[Math.floor(jumps.length * 0.999)];
    if (!(peak > 0.85 && peak <= 0.901)) bad.push(k + ' Pegel ' + peak); if (Math.abs(sum / d.length) > 0.01) bad.push(k + ' Gleichanteil');
    if (loop ? Math.abs(d[0] - d.at(-1)) > usual * 1.3 + 0.002 : Math.abs(d[0]) + Math.abs(d.at(-1)) > 0.001) bad.push(k + ' Naht');
  }
  if (round === 2 || bad.length) check(!bad.length, `${Object.keys(all).length} Klänge, je dreimal neu gewürfelt`, bad.join(', '));
}

console.log('Fahrszenen: Summe am Ausgang');
const seen = {};
{
  const SCENES = [['Standgas', 'starter', 20, 4, 0, {}], ['Fester Weg', 'starter', 22, 6, 0.6, {}], ['Wiese', 'starter', 0, 5, 0.6, { off: 5 }], ['Wurzelhang', 'fourby', 135, 8, 0.5, { low: true }],
    ['Durchdrehen im Matsch', 'starter', 51, 6, 1, {}], ['Hohlweg', 'fourby', 244, 8, 0.6, { low: true }], ['Verschränkung', 'fourby', 312, 12, 0.6, { low: true, drive: 2 }],
    ['Anhänger, fester Weg', 'starter', 22, 6, 0.6, { cargo: 'heavy' }], ['Anhänger, Wurzelhang', 'fourby', 135, 8, 0.5, { low: true, cargo: 'light' }], ['Anhänger, Verschränkung', 'fourby', 308, 12, 0.6, { low: true, drive: 2, cargo: 'heavy' }]];
  for (const [name, key, z, sec, gas, opt] of SCENES) {
    const q = await studio(key, z, opt); q.run(0.5); q.heard(); const n0 = q.c.nodes, s0 = q.c.sources; let mud = 0, wood = 0; const m = measure(q.run(sec, gas, () => { mud = Math.max(mud, Math.min(q.v('grind'), q.v('squelch'))); wood = Math.max(wood, q.v('timber')); })), h = q.heard(), n = Object.values(h).reduce((a, b) => a + b, 0); seen[name] = { ...m, h, mud, wood };
    check(m.nan === 0 && m.peak < 0.8 && q.c.drive < 1, name + ': sauber, nichts kappt', `Spitze ${m.peak.toFixed(2)}, Begrenzer-Eingang ${q.c.drive.toFixed(2)} von 1, ${m.rms.toFixed(1)} dB, über 1 kHz ${m.high.toFixed(1)} dB, über 3 kHz ${m.high3.toFixed(1)} dB, ${list(h)}`);
    check(q.c.hard === 0 && q.c.bad === 0, name + ': jeder Regler geglättet', `${q.c.sets} weiche Schritte, ${q.c.hard} harte`);
    check(q.c.nodes - n0 === n && q.c.sources - s0 === n && n <= sec * 2.5, name + ': neue Knoten nur für Einzelgeräusche', `${n} in ${sec} s`);
  }
}

console.log('Fester Boden: kein Knistern');
{
  const road = measure((await studio('starter', 22, { solo: ['roll', 'pebble'] })).run(6, 0.6)), grass = measure((await studio('starter', 0, { off: 5, solo: ['roll', 'pebble'] })).run(5, 0.6));
  check(road.high < -30 && road.spike < 0.03, 'Rollen und Erdklumpen: praktisch nichts über 1 kHz', `${road.high.toFixed(1)} dB, größte Spitze ${road.spike.toFixed(3)}`);
  check(seen['Fester Weg'].high < -27 && seen['Fester Weg'].high3 < -48 && seen['Fester Weg'].spike < 0.08, 'ganzer Klang auf dem Weg bleibt dumpf', `über 1 kHz ${seen['Fester Weg'].high.toFixed(1)} dB, über 3 kHz ${seen['Fester Weg'].high3.toFixed(1)} dB`);
  check(grass.rms < road.rms - 3, 'Wiese leiser als Weg', `${grass.rms.toFixed(1)} gegen ${road.rms.toFixed(1)} dB`);
  const h = seen['Fester Weg'].h; check(!h.creak && !h.thump && (h.boom || 0) <= 2, 'auf ebenem Weg kaum Fahrwerksgeräusche', list(h));
}

console.log('Schlamm, Motor, Antrieb');
{
  const m = seen['Durchdrehen im Matsch']; check(m.mud > 0.2, 'Durchdrehen: Reiben und Schmatzen gemeinsam da', `bis ${m.mud.toFixed(2)}`);
  const b = await studio('fourby', 91, { low: true }); let suck = 0; b.run(9, 0.45, () => { suck = Math.max(suck, b.v('suck')); }); check(suck > 0.1 && b.v('gear') > 0, 'langsam durch die tiefe Senke: Saugen ist da', `bis ${suck.toFixed(2)}`); b.run(3, 0); check(b.v('suck') < 0.02 && b.v('squelch') < 0.05, 'im Stand wieder still');
  const e = await studio('starter', 22); e.run(2); const idle = e.v('engCut'), i0 = e.v('engRate') * 40; e.run(4, 1); const pull = e.v('engCut'), air = e.v('air'); e.run(0.7, 0); const roll = e.v('engCut');
  check(pull > idle * 1.25 && air > 0.1 && roll < idle && i0 > 18 && i0 < 28, 'Motor: tuckert, öffnet unter Last, dunkler beim Gaswegnehmen', `Filter ${idle.toFixed(0)} → ${pull.toFixed(0)} → ${roll.toFixed(0)} Hz, ${i0.toFixed(0)} Zündungen/s`);
  check(e.v('gear') === 0, 'ohne Low-Range kein Getriebesummen'); const l = await studio('fourby', 22, { low: true }); l.run(2, 0.4); const g1 = l.v('gearRate'); l.run(3, 1); check(l.v('gear') > 0 && l.v('gear') < 0.12 && l.v('gearRate') > g1, 'Low-Range summt dezent mit dem Tempo', `${(g1 * 200).toFixed(0)} → ${(l.v('gearRate') * 200).toFixed(0)} Hz`);
}

console.log('Schwerer Diesel');
{
  const S = {}; for (const [name, key, z, sec, gas, opt] of [['Standgas', 'ural', 20, 4, 0, {}], ['Fester Weg', 'ural', 22, 6, 0.6, {}], ['Vollgas', 'ural', 22, 5, 1, {}], ['Wurzelhang', 'ural', 135, 8, 0.5, { low: true }], ['Tiefe Senke', 'ural', 88, 8, 0.8, { low: true, drive: 2 }], ['Verschränkung', 'ural', 312, 12, 0.6, { low: true, drive: 2, cargo: 'heavy' }]]) {
    const q = await studio(key, z, opt); q.run(1); q.heard(); const n0 = q.c.nodes, m = measure(q.run(sec, gas)), h = q.heard(), n = Object.values(h).reduce((a, b) => a + b, 0); S[name] = { ...m, h };
    check(m.nan === 0 && m.peak < 0.8 && q.c.drive < 1 && q.c.hard === 0 && q.c.bad === 0 && q.c.nodes - n0 === n && n <= sec * 2.5, `${name}: sauber, geglättet, nichts kappt`, `Spitze ${m.peak.toFixed(2)}, Begrenzer-Eingang ${q.c.drive.toFixed(2)} von 1, ${m.rms.toFixed(1)} dB, über 1 kHz ${m.high.toFixed(1)} dB, über 3 kHz ${m.high3.toFixed(1)} dB, ${list(h)}`);
  }
  check(S['Fester Weg'].high < -27 && S['Fester Weg'].high3 < -48 && S['Fester Weg'].spike < 0.08, 'fester Weg bleibt dumpf, kein Knistern', `größte Spitze ${S['Fester Weg'].spike.toFixed(3)}`);
  /* Schwerpunkt der Tonhöhe oberhalb von 65 Hz, darunter gibt kein Handylautsprecher etwas wieder */
  const EDGE = [65, 90, 130, 185, 260, 370, 520, 740, 1500], pitch = d => { const P = EDGE.map(f => power(highpass(d, f))); let c = 0, w = 0; for (let n = 0; n + 1 < P.length; n++) { const e = Math.max(0, P[n] - P[n + 1]); c += e * Math.log2(Math.sqrt(EDGE[n] * EDGE[n + 1])); w += e; } return 2 ** (c / w); };
  const solo = ['eng', 'air'], hz = {}, fires = {}; for (const key of ['fourby', 'ural']) { const q = await studio(key, 22, { solo }); q.run(1.5); fires[key] = [q.v('engRate') * 40]; hz[key] = [pitch(q.run(3))]; q.run(2, 1); hz[key].push(pitch(q.run(3, 1))); fires[key].push(q.v('engRate') * 40); }
  const two = (o, k) => o[k].map(v => v.toFixed(0)).join(' bis ');
  check(fires.ural.every((v, n) => v < fires.fourby[n] * 0.7) && hz.ural.every((v, n) => v < hz.fourby[n] * 0.92), 'dreht langsamer und klingt tiefer als der 4x4, im Standgas und unter Last', `${two(fires, 'ural')} gegen ${two(fires, 'fourby')} Zündungen/s, Schwerpunkt ${two(hz, 'ural')} gegen ${two(hz, 'fourby')} Hz`);
  const g = []; for (const key of ['fourby', 'ural']) { const q = await studio(key, 22, { low: true }); q.run(5, 0.6); g.push(q.v('gear')); } check(g[1] > g[0] * 1.15 && g[1] < 0.18, 'Untersetzung surrt etwas deutlicher', g.map(v => v.toFixed(3)).join(' → '));
  const u = await studio('ural', 22); u.run(2); u.car.refit('fourby'); u.run(1.5); check(u.v('petrol') > 0.99 && u.v('diesel') < 0.01 && u.v('body1') === 92, 'nach dem Umsteigen wieder der alte Motor'); u.car.refit('ural'); u.run(1.5); check(u.v('diesel') > 0.99 && u.c.hard === 0, 'und zurück, weich übergeblendet');
}

console.log('Schalter und Fahrwerk');
{
  const q = await studio('fourby', 22), { car, s } = q; q.run(0.5); q.heard();
  car.drive = 2; q.run(0.4); check(q.heard().clack === 1, 'Sperre: ein Klacken'); car.low = true; q.run(0.4); check(q.heard().clack === 1, 'Low-Range: ein Klacken');
  car.aired = 1; q.run(0.4); check(q.heard().hiss === 1, 'Luft ablassen zischt'); car.aired = 0; q.run(0.4); check(q.heard().pump === 1, 'Aufpumpen: Kompressor');
  s.pause('garage', true); car.low = false; car.drive = 0; s.update(car, 1 / 60, 0, 0, 0); s.pause('garage', false); await wait(1); q.run(0.4); check(!q.heard().clack && s.playing, 'nach der Garage kein Nachklacken');
  car.refit('starter'); q.run(0.6); const h = q.heard(); check(!h.clack && !h.creak, 'Umbau klackt nicht', list(h));
  car.hit = 1.2; car.bump = 0; q.run(0.1); check(q.heard().thump === 1, 'Aufsitzen: harter Schlag'); q.run(0.5); q.heard(); car.hit = car.bump = 0.7; q.run(0.1); const b = q.heard(); check(b.boom === 1 && !b.thump, 'Federdurchschlag: weicher Puffer statt Blech');
  const v = seen['Verschränkung'].h; check(v.creak >= 1 && v.creak <= 8, 'Verschränkung: Karosserie knarzt gelegentlich', list(v));
  const n = q.c.nodes; for (let i = 0; i < 40; i++) s.shot('clack', 0.5, 1, q.c.currentTime); check(q.c.nodes - n <= 5, 'höchstens fünf Einzelgeräusche gleichzeitig', `${q.c.nodes - n}`);
}

console.log('Winde');
{
  const a = { type: 'post', name: 'Test', x: T.pathX(38), y: 0, z: 38, h: 0.75, r: 0.17 }; a.y = T.groundHeight(a.x, a.z) + 0.8;
  const q = await studio('starter', 24, { anchors: [a], solo: ['motor', 'click'] }), { car } = q; q.run(1); car.winch.attach(car, a); q.run(0.3); check(q.v('motor') === 0 && q.v('click') === 0, 'ohne Ziehen still');
  car.input.winch = 1; const d = q.run(3), m = measure(d); const want = q.s.reel / 0.06 / 8; check(m.nan === 0 && q.v('motor') > 0 && Math.abs(q.v('clickRate') - want) < 0.05, 'Ratsche läuft mit dem Seil', `${q.s.reel.toFixed(2)} m/s, ${(q.v('clickRate') * 8).toFixed(1)} Klicks/s`); check(m.high < -13, 'Winde ohne scharfe Höhen', `über 1 kHz ${m.high.toFixed(1)} dB, Pegel ${m.rms.toFixed(1)} dB`);
  const w = { anchor: a, armed: true, blocked: null, reel: 0.3, load: 0 }, fake = { winch: w, input: { winch: 1 }, winchSpec: car.winchSpec }, go = () => { for (let n = 0; n < 60; n++) q.s.reeling(fake, 1 / 60, q.c.currentTime); return q.v('motorRate'); }, free = go(); w.load = 1; const full = go();
  check(full < free * 0.85 && full > free * 0.6, 'E-Motor sackt unter Last ab', `${(free * 100).toFixed(0)} → ${(full * 100).toFixed(0)} Hz`);
}

console.log('Holzanhänger');
{
  const road = seen['Anhänger, fester Weg'], plain = seen['Fester Weg'], bent = seen['Anhänger, Verschränkung'], all = [road, seen['Anhänger, Wurzelhang'], bent];
  check(Object.entries(seen).every(([k, o]) => k.startsWith('Anhänger') || (o.wood === 0 && !o.h.hitch)), 'ohne Anhänger ist davon nichts zu hören');
  check(road.high < -27 && road.high3 < -48 && road.spike < 0.08 && Math.abs(road.rms - plain.rms) < 1.5 && (road.h.hitch || 0) <= 2, 'fester Weg bleibt mit Anhänger genauso dumpf', `über 1 kHz ${road.high.toFixed(1)} dB, über 3 kHz ${road.high3.toFixed(1)} dB, größte Spitze ${road.spike.toFixed(3)}, ${road.wood.toFixed(2)} Knarzen`);
  check(bent.wood > 0.05 && all.every(o => o.wood < 0.32 && (o.h.hitch || 0) <= 8), 'Ladung knarzt bei Verwindung, die Deichsel klopft nur gelegentlich', all.map(o => `${o.wood.toFixed(2)} / ${o.h.hitch || 0}×`).join(', '));
  const solo = await studio('fourby', 308, { low: true, drive: 2, cargo: 'heavy', solo: ['timber'] }); solo.s.shot = () => {}; const m = measure(solo.run(12, 0.6)); check(m.peak > 0.005 && m.high < -22 && m.spike < 0.03, 'Knarzen allein: tief und weich', `${m.rms.toFixed(1)} dB, über 1 kHz ${m.high.toFixed(1)} dB, größte Spitze ${m.spike.toFixed(3)}`);
  const q = await studio('fourby', 22, { cargo: 'heavy' }); q.run(2, 0.5); q.heard(); q.car.place(T.pathX(136), 136, T.pathYaw(136)); q.run(0.2); q.car.hitch('light'); q.run(0.2); q.car.hitch('none'); q.run(0.3); check(!q.heard().hitch && q.v('timber') === 0, 'Reset, Ladungswechsel und Abkuppeln klopfen nicht');
}

console.log('Taiga: Furt und Knüppeldamm');
{
  const off = await studio('fourby', 22); off.run(2, 0.6); check(off.v('water') === 0 && off.v('planks') === 0, 'auf dem Forstweg ist davon nichts zu hören');
  useMap('taiga');
  for (const [name, x, z, sec, knobs, opt] of [['Furt', -10.24, 104, 9, ['water'], {}], ['Furt mit Anhänger', -10.24, 104, 9, ['water'], { cargo: 'heavy' }], ['Knüppeldamm', 20.48, 412, 10, ['planks'], {}], ['Knüppeldamm mit Anhänger', 20.48, 412, 10, ['planks'], { cargo: 'heavy' }], ['Bohlenspur im Fluss', 18, 100, 9, ['water', 'planks'], {}]]) {
    const q = await studio('fourby', z, { x, low: true, drive: 2, ...opt }); q.run(0.5); q.heard(); const n0 = q.c.nodes, top = {}; const m = measure(q.run(sec, 0.7, () => { for (const k of knobs) top[k] = Math.max(top[k] || 0, q.v(k)); })), n = Object.values(q.heard()).reduce((a, b) => a + b, 0);
    check(m.nan === 0 && m.peak < 0.8 && q.c.drive < 1 && q.c.hard === 0 && q.c.bad === 0 && q.c.nodes - n0 === n, name + ': sauber, geglättet, nichts kappt', `Spitze ${m.peak.toFixed(2)}, über 1 kHz ${m.high.toFixed(1)} dB, über 3 kHz ${m.high3.toFixed(1)} dB`); check(knobs.every(k => top[k] > 0.12) && m.high < -20 && m.high3 < -40, name + ': hörbar und dumpf', knobs.map(k => `${k} ${top[k].toFixed(2)}`).join(', '));
    const s = await studio('fourby', z, { x, low: true, drive: 2, solo: knobs, ...opt }); s.s.shot = () => {}; const o = measure(s.run(sec, 0.7)); check(o.peak > 0.01 && o.high < -24 && o.high3 < -45 && o.spike < 0.05, name + ' allein: kein Zischen, kein Knistern', `${o.rms.toFixed(1)} dB, über 1 kHz ${o.high.toFixed(1)} dB, größte Spitze ${o.spike.toFixed(3)}`);
  }
  for (const cargo of ['none', 'heavy']) { const q = await studio('ural', 104, { x: -10.24, low: true, drive: 2, cargo }); q.run(0.5, 0.7); const dry = q.v('engCut'); let wet = 9e9, top = 0; const m = measure(q.run(12, 0.7, () => { top = Math.max(top, q.v('water')); if (q.car.wade > 0.6) wet = Math.min(wet, q.v('engCut')); })); check(m.nan === 0 && m.peak < 0.8 && q.c.drive < 1 && q.c.hard === 0 && m.high < -20 && m.high3 < -40 && top > 0.12, `Dreiachser in der Furt${cargo === 'none' ? '' : ' mit Anhänger'}: sauber und dumpf`, `Spitze ${m.peak.toFixed(2)}, über 1 kHz ${m.high.toFixed(1)} dB`); check(wet < dry * 0.85, 'Auspuff klingt im tiefen Wasser gedämpfter', `Filter ${dry.toFixed(0)} → ${wet.toFixed(0)} Hz`); }
  const s = await studio('fourby', 118, { x: -10.24 }); s.run(3, 0); const calm = s.v('water'); s.car.input.gas = 0; s.run(4, 0.8); const go = Math.max(s.v('water'), s.s.wash); check(calm > 0.02 && calm < go * 0.95, 'im Stand plätschert es leiser als in Fahrt', `${calm.toFixed(2)} gegen ${go.toFixed(2)}`); s.car.place(0, 10, 0); s.run(3, 0); check(s.v('water') === 0, 'an Land wieder still');
  useMap('forst');
}

console.log('Hof: ruhige Ansicht, Rangieren, Bauen');
{
  useMap('hof'); const q = await studio('fourby', 2, { x: 0 }); q.s.setScene(true, true); q.heard(); const n0 = q.c.nodes, m = measure(q.run(17, 0)); q.heard();
  check(m.peak > 0.002 && m.peak < 0.2 && m.nan === 0 && m.high < -24 && m.high3 < -45 && m.spike < 0.01 && q.c.nodes === n0 && q.v('eng') < 1e-3, 'Ansicht: leises Waldrauschen ohne Motor, ohne Zischen', `Spitze ${m.peak.toFixed(3)}, Pegel ${m.rms.toFixed(1)} dB, über 1 kHz ${m.high.toFixed(1)} dB, über 3 kHz ${m.high3.toFixed(1)} dB`);
  for (const [name, vol] of [['build', 0.75], ['spray', 0.5]]) { const a = q.run(0.2, 0); q.s.event(name, vol, 1); const e = measure(q.run(2, 0)), h = q.heard(); check(h[name] === 1 && e.peak > 0.05 && e.peak < 0.8 && e.high3 < -34 && q.c.drive < 1, `Geräusch „${name}“: einmal, satt, nichts kappt`, `Spitze ${e.peak.toFixed(2)}, über 3 kHz ${e.high3.toFixed(1)} dB`); }
  q.s.setScene(true, false); const go = measure(q.run(3, 0.4)); q.s.setScene(true, true); q.run(1.5, 0); check(go.peak > 0.15 && go.peak < 0.8 && q.v('eng') < 0.02 && q.c.hard === 0 && q.c.bad === 0 && q.c.drive < 1, 'Rangieren: Motor setzt weich ein und wieder aus', `Spitze ${go.peak.toFixed(2)}`);
  useMap('forst'); const f = await studio('fourby', 22); f.run(2, 0.5); check(f.v('yard') === 0, 'auf der Strecke ist vom Hof nichts zu hören');
}

console.log('Zu Fuß: Motorsäge und Baumfall');
{
  const plain = await studio('fourby', 22); plain.run(3, 0); const loud = plain.v('eng'); check(plain.v('saw') === 0, 'im Auto ist die Säge aus');
  for (const key of ['fourby', 'ural']) {
    const q = await studio(key, 22); q.run(1, 0); q.heard(); const n0 = q.c.nodes; q.s.setFoot(true); q.s.saw(1); const idle = measure(q.run(4, 0)), quiet = q.v('saw'); if (key === 'fourby') check(q.v('eng') < loud * 0.5 && q.v('eng') > 0.05, 'Auto tuckert leiser weiter', `${loud.toFixed(2)} → ${q.v('eng').toFixed(2)}`);
    const work = measure(q.run(8, 0, t => q.s.saw(t % 2 < 1.4 ? 2 : 1))), n = Object.values(q.heard()).reduce((a, b) => a + b, 0); q.s.saw(2); q.run(1, 0); const full = q.v('saw');
    check([idle, work].every(m => m.nan === 0 && m.peak < 0.8 && m.high < -14 && m.high3 < -34) && q.c.drive < 1 && q.c.hard === 0 && q.c.bad === 0 && q.c.nodes - n0 === n, `${key}: Säge im Standgas und beim Schneiden sauber und geglättet`, `Spitze ${idle.peak.toFixed(2)} / ${work.peak.toFixed(2)}, über 1 kHz ${idle.high.toFixed(1)} / ${work.high.toFixed(1)} dB, über 3 kHz ${idle.high3.toFixed(1)} / ${work.high3.toFixed(1)} dB`);
    check(quiet > 0.05 && full > quiet * 3 && work.rms > idle.rms + 3, `${key}: leise in der Hand, kernig im Holz`, `${idle.rms.toFixed(1)} → ${work.rms.toFixed(1)} dB`);
    q.s.saw(0); q.s.setFoot(false); q.run(3, 0); check(q.v('saw') === 0 && q.v('eng') > 0.2, `${key}: nach dem Einsteigen still, Motor wieder da`);
  }
  const s = await studio('fourby', 22, { solo: ['saw'] }); s.run(0.5, 0); s.s.saw(2); s.run(1, 0); const m = measure(s.run(4, 0)); check(m.high < -11 && m.high3 < -32 && m.spike < 0.1, 'Säge allein: kein Kreischen, kein Knistern', `${m.rms.toFixed(1)} dB, über 1 kHz ${m.high.toFixed(1)} dB, über 3 kHz ${m.high3.toFixed(1)} dB, größte Spitze ${m.spike.toFixed(3)}`);
  const q = await studio('fourby', 22); q.s.setFoot(true); q.s.saw(1); q.run(2, 0); q.heard(); for (const [name, vol, sec] of [['fell', 0.95, 2.8], ['thud', 1, 1.4], ['rustle', 0.8, 1.6], ['log', 0.9, 0.7]]) { q.s.event(name, vol); const e = measure(q.run(sec, 0)), h = q.heard(); check(h[name] === 1 && e.nan === 0 && e.peak > 0.08 && e.peak < 0.85 && e.high3 < -30 && q.c.drive < 1 && q.c.hard === 0, `Geräusch „${name}“: einmal, dumpf, nichts kappt`, `Spitze ${e.peak.toFixed(2)}, ${e.rms.toFixed(1)} dB, über 3 kHz ${e.high3.toFixed(1)} dB, Begrenzer ${q.c.drive.toFixed(2)}`); }
  q.s.saw(2); q.s.event('thud', 1); q.s.event('rustle', 0.8); q.s.event('log', 1); const all = measure(q.run(2, 0)); check(all.peak < 0.85 && all.nan === 0 && q.c.drive < 1, 'alles zugleich: nichts kappt', `Spitze ${all.peak.toFixed(2)}, Begrenzer-Eingang ${q.c.drive.toFixed(2)} von 1`);
}

console.log('Dauerlauf');
{
  const q = await studio('fourby', 22, { low: true }); q.run(1, 0.5); const n0 = q.c.nodes; q.heard(); q.c.sets = 0;
  const real = q.c.render; q.c.render = function () { this.currentTime += 1 / 60; for (const s of [...this.shots]) s.onended?.(); }; q.run(10, 0.5); q.c.shots.length = 0; globalThis.gc?.(); const h0 = process.memoryUsage().heapUsed; let shots = 0; for (let k = 0; k < 6; k++) { q.run(5, 0.5); shots += q.c.shots.length; q.c.shots.length = 0; for (const p of Object.values(q.s.k)) p.p.ev.length = 0; q.s.guard.gain.ev.length = 0; }
  globalThis.gc?.(); if (globalThis.gc) check(process.memoryUsage().heapUsed - h0 < 4e5, '30 s Fahrt: Speicher wächst nicht', `${Math.round((process.memoryUsage().heapUsed - h0) / 1024)} kB`);
  check(q.c.nodes - n0 <= shots + 40 && q.c.hard === 0, 'keine Knoten je Bild', `${q.c.nodes - n0} in 40 s bei 2400 Bildern`); q.c.render = real;
  const live = measure(q.run(1, 0.5)); let last = 0; const d = new Float32Array(SR * 2); for (let n = 0; n < 120; n++) q.c.render(d, n * FRAME); for (let n = SR * 1.6; n < d.length; n++) last = Math.max(last, Math.abs(d[n])); check(live.peak > 0.2 && last < 0.001, 'Spielschleife steht: Ton blendet von selbst aus');
}
console.log(failed ? `\n${failed} Fehler` : '\nAlles in Ordnung'); process.exit(failed ? 1 : 0);
