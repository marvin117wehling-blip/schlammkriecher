/* =====================================================================
   Ton – reine Web Audio API ohne Audiodateien, ohne DOM und Three.js.
   Alle Klänge laufen als kurze, selbst gerechnete Schleifen dauerhaft mit,
   update() dreht nur Lautstärke, Filter und Tempo. Dadurch entstehen in der
   Hauptschleife keine neuen Knoten (Ausnahme: ein einzelner Schlag beim Aufsitzen).

   Der AudioContext entsteht erst nach einer echten Berührung (Autoplay-Regeln).
   Stumm heißt: Ausblenden, dann Context anhalten. Zu hören ist nur etwas, wenn
   entsperrt, nicht stumm geschaltet und kein Pausengrund (App-Wechsel, Garage) vorliegt.
   ===================================================================== */
import { clamp, lerp, smooth } from './config.js';

const KEY = 'schlammkriecher.ton';
const GESTURES = ['pointerup', 'touchend', 'click', 'mousedown', 'keydown'];   // iOS und Android geben Ton erst beim Loslassen frei
const RATE = 22050;                                          // reicht für dumpfe Klänge und rechnet sich schnell
const VOLUME = 0.62;
const IDLE = 23, REV = 50;                                   // Zündungen je Sekunde: Leerlauf und Zuwachs bis Höchstdrehzahl

/* ---------- Klangschleifen (nahtlos: alles läuft am Ende in den Anfang hinein) ---------- */
const rnd = (a, b) => a + Math.random() * (b - a);
function level(d, peak) {                                    // Gleichanteil weg, auf Spitzenwert bringen
  let m = 0, p = 0; for (let n = 0; n < d.length; n++) m += d[n] / d.length;
  for (let n = 0; n < d.length; n++) { d[n] -= m; p = Math.max(p, Math.abs(d[n])); }
  for (let n = 0; n < d.length; n++) d[n] *= peak / p;
}
const LOOPS = {
  /* 32 Auspuffstöße mit 40 je Sekunde, jeder Zylinder etwas anders. Den Klangkörper machen erst die festen Filter,
     deshalb wird der Motor bei Drehzahl schneller, aber nicht piepsig. */
  engine: { sec: 0.8, fill(d) {
    const cyl = [1, 0.8, 0.94, 0.72];
    for (let i = 0; i < 32; i++) {
      const at = Math.floor((i + rnd(0, 0.07)) / 40 * RATE), a = cyl[i % 4] * rnd(0.88, 1.08);
      for (let n = 0; n < 700; n++) { const t = n / RATE; d[(at + n) % d.length] += a * (t / 0.0016 * Math.exp(1 - t / 0.0016) + rnd(-0.3, 0.3) * Math.exp(-t / 0.007)); }
    }
  } },
  /* Weiches Rauschen, unten kräftiger als oben */
  noise: { sec: 2.3, fill(d) {
    let y = 0; const fade = 2000, tail = new Float32Array(fade), next = () => y += 0.12 * (rnd(-1, 1) - y);
    for (let n = 0; n < d.length; n++) d[n] = next();
    for (let n = 0; n < fade; n++) tail[n] = next();
    for (let n = 0; n < fade; n++) d[n] = lerp(tail[n], d[n], n / fade);      // überblenden, sonst knackt die Naht
  } },
  /* Schmatzen: viele kleine Blasen, deren Ton beim Aufreißen nach oben zieht */
  squelch: { sec: 3.1, fill(d) {
    for (let i = 0; i < 46; i++) {
      const at = Math.floor(rnd(0, d.length)), len = rnd(0.05, 0.14), f0 = rnd(110, 240), up = rnd(1.4, 2.6), a = rnd(0.25, 1); let ph = 0, y = 0;
      for (let n = 0, N = len * RATE; n < N; n++) {
        const t = n / N, env = Math.sin(Math.PI * Math.pow(t, 0.6)) ** 2; ph += 2 * Math.PI * f0 * Math.pow(up, t * t) / RATE; y += 0.2 * (rnd(-1, 1) - y);
        d[(at + n) % d.length] += a * env * (Math.sin(ph) * 0.7 + y * 1.3);
      }
    }
  } },
  /* Schotter: vereinzelte kleine Steinchen */
  gravel: { sec: 2.7, fill(d) {
    for (let i = 0; i < 210; i++) {
      const at = Math.floor(rnd(0, d.length)), a = rnd(0.1, 1) ** 2, tau = rnd(0.0015, 0.006); let y = 0;
      for (let n = 0; n < 700; n++) { y += 0.45 * (rnd(-1, 1) - y); d[(at + n) % d.length] += a * y * Math.exp(-n / RATE / tau); }
    }
  } },
  /* Sperrklinke der Winde: 8 Klicks je Sekunde, jeder als Doppelschlag */
  ratchet: { sec: 1, fill(d) {
    for (let i = 0; i < 8; i++) for (const [off, a] of [[0, 1], [0.011, 0.45]]) {
      const at = Math.floor((i / 8 + off) * RATE), g = a * (i % 2 ? 0.8 : 1);
      for (let n = 0; n < 260; n++) d[(at + n) % d.length] += g * rnd(-1, 1) * Math.exp(-n / RATE / 0.0018);
    }
  } },
  /* Einzelner dumpfer Schlag aufs Blech (keine Schleife) */
  thump: { sec: 0.42, fill(d) {
    let ph = 0, ph2 = 0, y = 0;
    for (let n = 0; n < d.length; n++) {
      const t = n / RATE; ph += 2 * Math.PI * (58 + 60 * Math.exp(-t / 0.03)) / RATE; ph2 += 2 * Math.PI * (205 + 90 * Math.exp(-t / 0.02)) / RATE; y += 0.14 * (rnd(-1, 1) - y);
      d[n] = Math.min(1, t / 0.002) * (Math.sin(ph) * Math.exp(-t / 0.09) + 1.1 * Math.sin(ph2) * Math.exp(-t / 0.055) + 3 * y * Math.exp(-t / 0.035)) * Math.min(1, (0.42 - t) / 0.05);
    }
  } }
};

/* Regler: gibt nur spürbare Änderungen an den Tonprozess weiter */
class Knob {
  constructor(param, eps, tau) { this.p = param; this.eps = eps; this.tau = tau; this.v = param.value; }
  set(v, t) { if (v === this.v || (v !== 0 && Math.abs(v - this.v) < this.eps)) return; this.v = v; this.p.setTargetAtTime(v, t, this.tau); }
}

export class Sound {
  /* store: localStorage oder null. Ctx nur für Tests und Messungen austauschbar. */
  constructor(store, Ctx = globalThis.AudioContext || globalThis.webkitAudioContext) {
    this.store = store || null; this.Ctx = Ctx; this.ctx = null; this.broken = !Ctx;
    this.muted = false; try { this.muted = this.store?.getItem(KEY) === 'aus'; } catch (_) { /* dann eben mit Ton */ }
    this.holds = new Set(); this.touched = false; this.timer = 0; this.beat = -9; this.hitT = 0;
    this.rev = 0; this.load = 0; this.squish = 0; this.grind = 0; this.stones = 0; this.rub = 0; this.reel = 0;
  }
  get available() { return !this.broken; }
  get wanted() { return !this.broken && this.touched && !this.muted && this.holds.size === 0; }
  get playing() { return this.wanted && this.ctx !== null && this.ctx.state === 'running'; }

  /* Hört nur mit (passiv, ohne preventDefault), die Steuerung merkt davon nichts.
     Bleibt dauerhaft aktiv: nach einem Anruf braucht iOS manchmal eine neue Berührung. */
  listen(target) {
    const wake = () => { if (this.playing) return; this.touched = true; this.sync(); };
    for (const n of GESTURES) target.addEventListener(n, wake, { capture: true, passive: true });
  }
  toggle() {
    this.muted = !this.muted; try { this.store?.setItem(KEY, this.muted ? 'aus' : 'an'); } catch (_) { /* gilt dann nur für heute */ }
    this.sync(); return !this.muted;
  }
  /* Pausengründe zählen einzeln: Wer in der Garage die App wechselt, hört nach der Rückkehr noch nichts */
  pause(why, on) { if (on === this.holds.has(why)) return; if (on) this.holds.add(why); else this.holds.delete(why); this.sync(); }

  /* Bringt den AudioContext in den gewünschten Zustand. Darf jederzeit und beliebig oft kommen. */
  sync() {
    clearTimeout(this.timer);
    if (this.broken) return;
    try {
      if (this.wanted) {
        if (!this.ctx) {
          if (globalThis.navigator?.userActivation?.isActive === false) return;   // noch keine gültige Berührung
          this.open();
        }
        const c = this.ctx;
        if (c.state !== 'running') c.resume()?.catch?.(() => { /* noch gesperrt: nächste Berührung */ });
        this.fade(1, 0.12);
      } else if (this.ctx) {
        this.fade(0, 0.012);                                 // läuft im Tonprozess ab, auch wenn die Seite gleich einfriert
        this.timer = setTimeout(() => { if (!this.wanted && this.ctx?.state === 'running') this.ctx.suspend()?.catch?.(() => {}); }, 80);
      }
    } catch (e) { this.fail(e); }
  }
  fade(v, tau) { const p = this.master.gain, t = this.ctx.currentTime; p.cancelScheduledValues(t); p.setTargetAtTime(v * VOLUME, t, tau); }
  /* Ton ist nie wichtiger als das Spiel: bei einem Fehler still weiterfahren */
  fail(e) { this.broken = true; clearTimeout(this.timer); const c = this.ctx; this.ctx = null; try { c?.close?.()?.catch?.(() => {}); } catch (_) { /* schon zu */ } console.warn('Ton abgeschaltet:', e?.message || e); }

  open() {
    const c = this.ctx = new this.Ctx();
    this.build(c);
    c.onstatechange = () => { if (c === this.ctx && (c.state === 'running') !== this.wanted) this.sync(); };
  }
  /* Klangkette: Schleifen → Filter → Regler → bus → Begrenzer → master (stumm/an) → guard (Totmann) → Lautsprecher */
  build(c) {
    const buf = {}; for (const k in LOOPS) { const l = LOOPS[k], b = c.createBuffer(1, Math.floor(l.sec * RATE), RATE), d = b.getChannelData(0); l.fill(d); level(d, 0.9); buf[k] = b; }
    this.thumpBuf = buf.thump;
    const gain = (v, to) => { const g = c.createGain(); g.gain.value = v; g.connect(to); return g; };
    const filter = (type, f, q, to, db = 0) => { const n = c.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; n.gain.value = db; n.connect(to); return n; };
    const loop = (k, ...to) => { const s = c.createBufferSource(); s.buffer = buf[k]; s.loop = true; for (const n of to) s.connect(n); s.start(0, Math.random() * buf[k].duration); return s; };
    const knob = (p, eps, tau = 0.06) => new Knob(p, eps, tau);

    this.guard = gain(0, c.destination); this.master = gain(0, this.guard);
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 5; comp.attack.value = 0.005; comp.release.value = 0.2;
    const shape = k => { const n = c.createWaveShaper(), curve = new Float32Array(257); for (let i = 0; i < 257; i++) curve[i] = Math.tanh((i - 128) / 128 * k); n.curve = curve; return n; };
    const limit = shape(1.3); comp.connect(limit); limit.connect(this.master);   // rundet Spitzen ab, kann nie übersteuern
    const bus = this.bus = filter('highpass', 55, 0.7, comp);

    // Handylautsprecher geben unter etwa 200 Hz kaum etwas wieder. Deshalb liegt der Klangkörper überall in den Tiefmitten.
    // Motor: Stöße → Auspuffresonanzen → leichte Sättigung → Tiefpass, der sich unter Last öffnet
    const eg = gain(0, bus), elp = filter('lowpass', 260, 0.6, eg), sat = shape(2.2); sat.connect(elp);
    const drive = gain(0.8, sat), e3 = filter('peaking', 370, 1.3, drive, 9), e2 = filter('peaking', 205, 1.6, e3, 9), e1 = filter('peaking', 92, 1.4, e2, 2), es = loop('engine', e1);
    // Schlamm: reibendes Rauschen und Schmatzen. Fester Boden: Rollen und Steinchen. Unterboden: Schleifen.
    const gg = gain(0, bus), gf = filter('bandpass', 260, 0.8, gg), sg = gain(0, bus), sf = filter('lowpass', 620, 0.7, sg);
    const rg = gain(0, bus), rf = filter('lowpass', 300, 0.5, rg), kg = gain(0, bus), kf = filter('bandpass', 1050, 0.6, kg);
    const bg = gain(0, bus), bf2 = filter('peaking', 610, 3, bg, 9), bf = filter('bandpass', 380, 0.9, bf2);
    loop('noise', gf, rf, bf); const ss = loop('squelch', sf), ks = loop('gravel', kf);
    // Winde: dumpfer Elektromotor und Sperrklinke, das Klicken klingt unter Last straffer
    const wg = gain(0, bus), wf = filter('bandpass', 380, 0.7, wg), wo = c.createOscillator(); wo.type = 'sawtooth'; wo.frequency.value = 90; wo.connect(wf); wo.start();
    const cg = gain(0, bus), cf = filter('bandpass', 850, 2.2, cg), cs = loop('ratchet', cf);

    this.k = {
      engRate: knob(es.playbackRate, 0.004, 0.05), engCut: knob(elp.frequency, 6), engDrive: knob(drive.gain, 0.02), eng: knob(eg.gain, 0.004),
      grind: knob(gg.gain, 0.004), grindF: knob(gf.frequency, 5), squelch: knob(sg.gain, 0.004), squelchRate: knob(ss.playbackRate, 0.01, 0.12),
      roll: knob(rg.gain, 0.003), rollF: knob(rf.frequency, 6), stones: knob(kg.gain, 0.003), stonesRate: knob(ks.playbackRate, 0.01, 0.12),
      rub: knob(bg.gain, 0.004, 0.04), motor: knob(wg.gain, 0.003, 0.05), motorF: knob(wo.frequency, 0.6, 0.12), motorCut: knob(wf.frequency, 6),
      click: knob(cg.gain, 0.004, 0.03), clickRate: knob(cs.playbackRate, 0.01, 0.05), clickF: knob(cf.frequency, 8)
    };
    this.beat = -9; this.hitT = 0;
  }

  /* Einmal je Bild. hit/rub: Aufprall und Schleifen seit dem letzten Bild (siehe Vehicle) */
  update(car, dt, hit, rub) {
    if (!this.playing) return;
    try { this.mix(car, dt, hit, rub, this.ctx.currentTime); } catch (e) { this.fail(e); }
  }
  mix(car, dt, hit, rub, t) {
    // Totmann: bleibt die Spielschleife stehen, blendet der Ton von selbst aus statt zu dröhnen
    if (t - this.beat > 0.25) { this.beat = t; const g = this.guard.gain; g.cancelScheduledValues(t); g.setTargetAtTime(1, t, 0.03); g.setTargetAtTime(0, t + 0.9, 0.08); }
    const k = this.k, ease = tau => 1 - Math.exp(-dt / tau);

    /* --- Motor: Drehzahl folgt Rädern und Gas mit Schwungmasse, Last drückt sie und macht den Klang rauer.
       In der Low-Range dreht der Motor bei gleichem Tempo 2,5-mal so hoch, das steckt schon in car.revs. --- */
    const climb = Math.max(0, car.m[5]) * (car.cmd > 0.02 ? 1 : 0), dig = smooth(0.03, 0.3, car.sink) * car.cmd;
    const load = clamp(0.75 * car.effort + 1.1 * climb + 0.35 * dig + 0.3 * Math.min(1, car.bellyLoad) * car.cmd, 0, 1);
    this.load += (load - this.load) * ease(0.18);
    const want = Math.max(0, Math.max(car.revs, 0.34 * car.cmd) - 0.12 * this.load * (1 - car.revs));
    this.rev += (want - this.rev) * ease(want > this.rev ? 0.32 : 0.5);
    const low = car.low ? 1 : 0;
    k.engRate.set((IDLE + REV * this.rev) / 40, t);
    k.engCut.set(470 + 310 * this.load + 170 * this.rev + 50 * low, t);
    k.engDrive.set(0.7 + 0.9 * this.load + 0.15 * low, t);
    k.eng.set(0.42 + 0.13 * this.load + 0.04 * this.rev, t);

    /* --- Räder: je Rad Schlamm oder fester Boden --- */
    let squish = 0, grind = 0, roll = 0, stones = 0;
    for (let n = 0; n < 4; n++) {
      const w = car.wheels[n]; if (w.N < 50) continue;
      const slip = Math.abs(w.vs || 0), spin = Math.abs(w.om) * car.spec.R, deep = smooth(0.01, 0.24, w.sink), dry = 1 - w.mud;
      squish += w.mud * (0.25 + 0.75 * deep) * Math.min(1, spin / 1.6);
      grind += w.mud * (0.3 + 0.7 * deep) * Math.min(1, slip / 2.5 + spin * 0.06);
      roll += dry * Math.min(1, spin / 7); stones += dry * Math.min(1, spin / 9 + Math.max(0, slip - 0.25) * 0.35);
    }
    const e = ease(0.09), moving = Math.min(1, Math.abs(car.speed) * 2);
    this.squish += (Math.min(1, squish / 3 + 0.4 * Math.min(1, car.bellyLoad) * moving) - this.squish) * e; this.grind += (Math.min(1, grind / 2.5) - this.grind) * e; this.stones += (Math.min(1, stones / 3) - this.stones) * e;
    k.squelch.set(1.1 * this.squish, t); k.squelchRate.set(0.75 + 0.35 * this.squish + 0.25 * this.grind, t);
    k.grind.set(0.95 * this.grind, t); k.grindF.set(210 + 190 * this.grind, t);
    k.roll.set(0.45 * roll / 4, t); k.rollF.set(200 + 260 * roll / 4, t);
    k.stones.set(0.40 * this.stones, t); k.stonesRate.set(0.7 + 0.5 * this.stones, t);

    /* --- Winde: nur solange sie wirklich arbeitet. Ohne Seilweg (Kupplung rutscht) bleibt das Klicken weg --- */
    const w = car.winch, runs = w.anchor !== null && car.input.winch > 0 && w.armed && !w.blocked ? 1 : 0;
    this.reel += ((runs ? Math.min(w.reel, 1.2) : 0) - this.reel) * ease(0.07);
    const turn = Math.min(1, this.reel / car.winchSpec.speed), tight = w.load;
    k.motor.set(runs * (0.24 + 0.24 * tight) * (0.45 + 0.55 * turn), t);
    k.motorF.set(62 + 34 * turn + 16 * Math.min(1, this.reel) - 14 * tight, t); k.motorCut.set(300 + 260 * tight, t);
    k.click.set(runs * smooth(0.02, 0.09, this.reel) * (1.3 + 2.2 * tight), t);
    k.clickRate.set(clamp(this.reel * 2.6, 0.3, 1.7), t); k.clickF.set(780 + 520 * tight, t);

    /* --- Unterboden: Schleifen und Schlag --- */
    this.rub += (Math.min(1, rub / 1.4) - this.rub) * ease(rub / 1.4 > this.rub ? 0.03 : 0.14);
    k.rub.set(this.rub < 0.02 ? 0 : 0.85 * this.rub, t);
    this.hitT -= dt; if (hit > 0.28 && this.hitT <= 0) { this.hitT = 0.3; this.thump(clamp((hit - 0.15) / 1.3, 0.12, 1), t); }
  }
  thump(force, t) {
    const c = this.ctx, s = c.createBufferSource(), g = c.createGain();
    s.buffer = this.thumpBuf; s.playbackRate.value = 1.15 - 0.3 * force + rnd(-0.05, 0.05); g.gain.value = 0.4 + 0.9 * force;
    s.connect(g); g.connect(this.bus); s.onended = () => { s.disconnect(); g.disconnect(); }; s.start(t);
  }
}
