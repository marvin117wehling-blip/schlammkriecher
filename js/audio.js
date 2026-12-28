/* =====================================================================
   Ton – reine Web Audio API ohne Audiodateien, ohne DOM und Three.js.
   Alle Klänge laufen als kurze, selbst gerechnete Schleifen dauerhaft mit,
   update() dreht nur Lautstärke, Filter und Tempo. Dadurch entstehen in der
   Hauptschleife keine neuen Knoten. Ausnahme sind einzelne Ereignisse (Schlag, Knarzen,
   Schalter): je Ereignis eine Quelle, die Regler dafür (SHOTS) stehen fest bereit.

   Regel für alles, was dauernd läuft: weich einschwingen, keine Klicks, kaum etwas über 1 kHz.
   Handylautsprecher machen aus kurzen hellen Körnern sofort Knistern.

   Der AudioContext entsteht erst nach einer echten Berührung (Autoplay-Regeln).
   Stumm heißt: Ausblenden, dann Context anhalten. Zu hören ist nur etwas, wenn
   entsperrt, nicht stumm geschaltet und kein Pausengrund (App-Wechsel, Garage) vorliegt.
   ===================================================================== */
import { FLOOR, clamp, smooth } from './config.js';
import { map } from './maps.js';

const KEY = 'schlammkriecher.ton';
const GESTURES = ['pointerup', 'touchend', 'click', 'mousedown', 'keydown'];   // iOS und Android geben Ton erst beim Loslassen frei
const RATE = 22050;                                          // reicht für dumpfe Klänge und rechnet sich schnell
const VOLUME = 0.72;                                         // der Begrenzer liefert höchstens 1, am Ausgang bleibt also immer Luft
const SHOTS = 5;                                             // so viele Einzelgeräusche gleichzeitig
/* Motorcharakter. idle, rev = Zündungen je Sekunde im Leerlauf und Zuwachs bis Höchstdrehzahl, body = Resonanzen des Auspuffs (Hz), up, down = Trägheit der Drehzahl (s),
   cut = Verschiebung des Tiefpasses (Hz), eng = Lautstärke, air = Ansaugung, gear, whine, pitch = Getriebe: Anteil in der Untersetzung, im normalen Gang, Tonhöhe,
   diesel 1 = eigene Schleife statt engine, damp = so viel dumpfer wird es im tiefen Wasser */
const CAR = { idle: 23, rev: 50, body: [92, 190, 340], up: 0.32, down: 0.5, cut: 0, eng: 1, air: 1, gear: 1, whine: 0, pitch: 1, diesel: 0, damp: 0 };
const TRUCK = { idle: 13, rev: 25, body: [70, 128, 214], up: 0.6, down: 0.85, cut: -150, eng: 1.12, air: 0.8, gear: 1.45, whine: 0.022, pitch: 0.74, diesel: 1, damp: 0.34 };
const VOICE = { ural: TRUCK };                               // alle anderen klingen wie CAR

/* ---------- Klangschleifen (nahtlos: alles läuft am Ende in den Anfang hinein) ---------- */
const rnd = (a, b) => a + Math.random() * (b - a);
function level(d, peak) {                                    // Gleichanteil weg, auf Spitzenwert bringen
  let m = 0, p = 0; for (let n = 0; n < d.length; n++) m += d[n] / d.length;
  for (let n = 0; n < d.length; n++) { d[n] -= m; p = Math.max(p, Math.abs(d[n])); }
  for (let n = 0; n < d.length; n++) d[n] *= peak / p;
}
/* Rauschen ohne hörbare Naht: der Auslauf blendet leistungsgleich in den Anfang */
function seamless(d, fade, next) {
  for (let n = 0; n < d.length; n++) d[n] = next();
  for (let n = 0; n < fade; n++) { const t = n / fade * Math.PI / 2; d[n] = next() * Math.cos(t) + d[n] * Math.sin(t); }
}
/* Weich angeschlagener, abklingender Ton: Teiltöne [Hz, Anteil, Abklingzeit s], att = Einschwingzeit s */
function knock(d, at, amp, att, parts) {
  for (const [f, a, tau] of parts) {
    const N = Math.min(d.length, Math.floor(tau * 7 * RATE)), ph = rnd(0, 6.28);
    for (let n = 0; n < N; n++) { const t = n / RATE, up = t < att ? 0.5 - 0.5 * Math.cos(Math.PI * t / att) : 1; d[(at + n) % d.length] += amp * a * up * Math.sin(2 * Math.PI * f * t + ph) * Math.exp(-t / tau) * Math.min(1, (N - n) / 60); }
  }
}
/* Teiltöne mit ganzen Schwingungen je Schleife [Anzahl, Anteil]: dadurch passt die Naht genau */
function tones(d, list, wob) { for (let n = 0; n < d.length; n++) { const t = 2 * Math.PI * n / d.length; let y = 0; for (const [c, a] of list) y += a * Math.sin(c * t + c); d[n] = y * (1 + 0.22 * Math.sin(wob * t) + 0.1 * Math.sin((2 * wob + 1) * t)); } }

const LOOPS = {
  /* 64 Auspuffstöße mit 40 je Sekunde, jeder Zylinder etwas anders: das gibt im Standgas das Tuckern.
     Den Klangkörper machen erst die festen Filter, deshalb wird der Motor bei Drehzahl schneller, aber nicht piepsig. */
  engine: { sec: 1.6, fill(d) {
    const cyl = [1, 0.74, 0.9, 0.66];
    for (let i = 0; i < 64; i++) {
      const at = Math.floor((i + rnd(0, 0.05)) / 40 * RATE), a = cyl[i % 4] * rnd(0.92, 1.06); let y = 0;
      for (let n = 0; n < 900; n++) { const t = n / RATE; y += 0.3 * (rnd(-1, 1) - y); d[(at + n) % d.length] += a * (t / 0.0021 * Math.exp(1 - t / 0.0021) + 0.55 * y * Math.min(1, t / 0.002) * Math.exp(-t / 0.009)); }
    }
  } },
  /* Schwerer Diesel: 48 Zündungen mit 16 je Sekunde. Jede ist ein tiefer, runder Stoß mit dumpfem Nageln darüber, weich angesetzt.
     Acht Zylinder, keiner wie der andere: das gibt im Standgas den schleppenden Takt. */
  diesel: { sec: 3, fill(d) {
    const cyl = [1, 0.70, 0.88, 0.62, 0.96, 0.74, 0.82, 0.66];
    for (let i = 0; i < 48; i++) {
      const at = Math.floor((i + rnd(0, 0.06)) / 16 * RATE), a = cyl[i % 8] * rnd(0.92, 1.06); let y = 0;
      for (let n = 0; n < 1900; n++) { const t = n / RATE; y += 0.16 * (rnd(-1, 1) - y); d[(at + n) % d.length] += a * (t / 0.0062 * Math.exp(1 - t / 0.0062) + 0.5 * y * Math.min(1, t / 0.006) * Math.exp(-t / 0.02)) * Math.min(1, (1900 - n) / 200); }
      knock(d, at + 60, a * 0.55, 0.005, [[62, 1.1, 0.034], [118, 0.75, 0.022], [196, 0.6, 0.013]]);
    }
  } },
  /* Ansaugen und Auspuffrauschen: ein weicher Luftstoß je Zündung, läuft im Takt mit engine */
  breath: { sec: 1.6, fill(d) {
    for (let i = 0; i < 64; i++) {
      const at = Math.floor((i + 0.2) / 40 * RATE), a = rnd(0.7, 1); let y = 0, z = 0;
      for (let n = 0, N = 0.03 * RATE; n < N; n++) { y += 0.14 * (rnd(-1, 1) - y); z += 0.2 * (y - z); d[(at + n) % d.length] += a * z * Math.sin(Math.PI * n / N) ** 2; }
    }
  } },
  /* Weiches Rauschen, unten kräftiger als oben: reibender Schlamm und Unterboden */
  noise: { sec: 2.3, fill(d) { let y = 0; seamless(d, 2000, () => y += 0.12 * (rnd(-1, 1) - y)); } },
  /* Abrollen: Braun-Rauschen mit etwas Rosa darüber, dazu ein ruhiges Auf und Ab wie von Bodenwellen */
  earth: { sec: 5.3, fill(d) {
    let a = 0, b = 0; seamless(d, 6000, () => { const x = rnd(-1, 1); a += 0.022 * (x - a); b += 0.11 * (x - b); return a * 2.4 + b * 0.5; });
    for (let n = 0; n < d.length; n++) { const t = 2 * Math.PI * n / d.length; d[n] *= 1 + 0.2 * Math.sin(5 * t) + 0.14 * Math.sin(13 * t + 1); }
  } },
  /* Seltene Erdklumpen und runde Kiesel unter dem Reifen: dumpf, weich angeschlagen, meist leise */
  pebble: { sec: 6.7, fill(d) {
    for (let i = 0; i < 12; i++) { const f = rnd(150, 330); knock(d, Math.floor((i + rnd(0.1, 0.9)) / 12 * d.length), rnd(0.25, 1) ** 1.5, 0.007, [[f, 1, rnd(0.016, 0.03)], [f * 1.63, 0.35, 0.012]]); }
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
  /* Saugen: wenige lange, tiefe Züge, die sich am Ende mit einem weichen Schmatz lösen */
  suck: { sec: 5.9, fill(d) {
    for (let i = 0; i < 9; i++) {
      const at = Math.floor((i + rnd(0, 0.5)) / 9 * d.length), len = rnd(0.32, 0.55), f0 = rnd(85, 130), a = rnd(0.5, 1); let ph = 0, y = 0;
      for (let n = 0, N = Math.floor(len * RATE); n < N; n++) {
        const t = n / N, env = Math.sin(Math.PI * Math.pow(t, 1.7)) ** 2; ph += 2 * Math.PI * f0 * (1 + 1.3 * t * t * t) / RATE; y += 0.1 * (rnd(-1, 1) - y);
        d[(at + n) % d.length] += a * env * (0.6 * Math.sin(ph) + 0.45 * Math.sin(2 * ph + 0.6) + 2.2 * y * (0.6 + 0.4 * Math.sin(ph * 0.25)));
      }
      knock(d, at + Math.floor(len * 0.93 * RATE), a * 0.6, 0.008, [[f0 * 2.6, 1, 0.022], [f0 * 1.5, 0.7, 0.03]]);
    }
  } },
  /* Holz und Gurte arbeiten: wenige lange, tiefe Knarzer, jeder schwillt weich an und ab */
  timber: { sec: 7.3, fill(d) {
    for (let i = 0; i < 8; i++) {
      const at = Math.floor((i + rnd(0, 0.35)) / 8 * d.length), N = Math.floor(rnd(0.3, 0.55) * RATE), f0 = rnd(24, 34), a = rnd(0.45, 1), body = rnd(150, 210); let ph = 0;
      for (let n = 0; n < N; n++) { const t = n / N, env = Math.sin(Math.PI * t) ** 2; ph += 2 * Math.PI * f0 * (1 + 0.5 * Math.sin(Math.PI * t)) / RATE; const s = n / RATE * 2 * Math.PI, rub = (0.5 + 0.5 * Math.sin(ph)) ** 3; d[(at + n) % d.length] += a * env * rub * (Math.sin(body * s) + 0.5 * Math.sin(body * 1.72 * s) + 0.2 * Math.sin(body * 2.6 * s)); }
    }
  } },
  /* Wasser an den Rädern: weiches tiefes Rauschen mit langsamem Schwall, darin runde Gluckser. Bewusst ohne helles Zischen. */
  stream: { sec: 6.1, fill(d) {
    let a = 0, b = 0; seamless(d, 6000, () => { const x = rnd(-1, 1); a += 0.07 * (x - a); b += 0.07 * (a - b); return b * 3; });
    for (let n = 0; n < d.length; n++) { const t = 2 * Math.PI * n / d.length; d[n] *= 1 + 0.3 * Math.sin(4 * t) + 0.22 * Math.sin(11 * t + 2) + 0.12 * Math.sin(23 * t + 1); }
    for (let i = 0; i < 30; i++) {
      const at = Math.floor(rnd(0, d.length)), N = Math.floor(rnd(0.06, 0.13) * RATE), f = rnd(170, 360), up = rnd(1.15, 1.6), amp = rnd(0.05, 0.2); let ph = 0;
      for (let n = 0; n < N; n++) { const t = n / N; ph += 2 * Math.PI * f * Math.pow(up, t) / RATE; d[(at + n) % d.length] += amp * Math.sin(Math.PI * t) ** 2 * Math.sin(ph); }
    }
  } },
  /* Hof: leiser Wind in den Kronen, zweimal ruft weit weg eine Ringeltaube. Alles tief und weich, ein ruhiger Teppich für die Ansicht */
  yard: { sec: 17, fill(d) {
    let a = 0, b = 0; seamless(d, 9000, () => { const x = rnd(-1, 1); a += 0.05 * (x - a); b += 0.05 * (a - b); return b * 5; });
    for (let n = 0; n < d.length; n++) { const t = 2 * Math.PI * n / d.length; d[n] *= 0.62 + 0.24 * Math.sin(2 * t) + 0.14 * Math.sin(5 * t + 1.3); }
    for (const at of [5.2, 12.6]) for (const [off, len, f, a] of [[0, 0.24, 420, 0.5], [0.34, 0.52, 455, 1], [0.95, 0.4, 430, 0.8], [1.5, 0.2, 415, 0.5], [1.78, 0.26, 418, 0.45]]) {
      const N = Math.floor(len * RATE), s = Math.floor((at + off) * RATE); let ph = 0;
      for (let n = 0; n < N; n++) { const t = n / N; ph += 2 * Math.PI * f * (1 + 0.04 * Math.sin(Math.PI * t)) / RATE; d[s + n] += 0.085 * a * Math.sin(Math.PI * t) ** 2 * (Math.sin(ph) + 0.16 * Math.sin(2 * ph)); }
    }
  } },
  /* Lose Rundhölzer unter den Reifen: dumpfes, unregelmäßiges Poltern, jeder Schlag weich angesetzt */
  planks: { sec: 4.7, fill(d) {
    for (let i = 0; i < 34; i++) { const f = rnd(78, 150); knock(d, Math.floor((i + rnd(0, 0.55)) / 34 * d.length), rnd(0.35, 1), 0.009, [[f, 1, rnd(0.035, 0.06)], [f * 2.2, 0.5, 0.028], [f * 3.4, 0.16, 0.016]]); }
  } },
  /* Motorsäge: 60 Zweitakt-Stöße mit 50 je Sekunde, jeder rund angesetzt, jeder vierte bis fünfte fällt schwächer aus. Das gibt im Standgas das Knattern, unter Last läuft es zusammen */
  saw: { sec: 1.2, fill(d) {
    for (let i = 0; i < 60; i++) {
      const at = Math.floor((i + rnd(0, 0.07)) / 50 * RATE), a = (i % 9 === 3 || i % 9 === 7 ? 0.5 : 1) * rnd(0.88, 1.08); let y = 0;
      for (let n = 0; n < 700; n++) { const t = n / RATE; y += 0.2 * (rnd(-1, 1) - y); d[(at + n) % d.length] += a * (t / 0.0034 * Math.exp(1 - t / 0.0034) + 0.4 * y * Math.min(1, t / 0.004) * Math.exp(-t / 0.009)) * Math.min(1, (700 - n) / 120); }
      knock(d, at + 30, a * 0.3, 0.004, [[150, 1, 0.014], [262, 0.7, 0.01]]);
    }
  } },
  /* Untersetzung: Zahneingriff bei 200 Hz mit Seitenbändern der Wellen */
  gear: { sec: 1.5, fill(d) { tones(d, [[300, 1], [288, 0.3], [312, 0.25], [600, 0.3], [900, 0.1]], 12); } },
  /* Windenmotor: brummender Elektromotor bei 100 Hz Grundton */
  emotor: { sec: 1, fill(d) { tones(d, [[100, 0.6], [200, 1], [188, 0.3], [212, 0.25], [300, 0.5], [400, 0.35], [600, 0.12]], 9); } },
  /* Sperrklinke der Winde: 8 Klicks je Sekunde, jeder als Doppelschlag auf Metall */
  ratchet: { sec: 1, fill(d) {
    for (let i = 0; i < 8; i++) for (const [off, a] of [[0, 1], [0.014, 0.4]]) knock(d, Math.floor((i / 8 + off) * RATE), a * (i % 2 ? 0.8 : 1), 0.0014, [[430, 0.7, 0.012], [790, 1, 0.007], [1180, 0.25, 0.004]]);
  } }
};
/* ---------- Einzelgeräusche (laufen einmal durch, Anfang und Ende auf null) ---------- */
const HITS = {
  /* Unterboden setzt auf: harter Schlag auf Blech und Rahmen */
  thump: { sec: 0.42, fill(d) {
    let ph = 0, ph2 = 0, y = 0;
    for (let n = 0; n < d.length; n++) {
      const t = n / RATE; ph += 2 * Math.PI * (58 + 60 * Math.exp(-t / 0.03)) / RATE; ph2 += 2 * Math.PI * (205 + 90 * Math.exp(-t / 0.02)) / RATE; y += 0.14 * (rnd(-1, 1) - y);
      d[n] = Math.min(1, t / 0.002) * (Math.sin(ph) * Math.exp(-t / 0.09) + 1.1 * Math.sin(ph2) * Math.exp(-t / 0.055) + 3 * y * Math.exp(-t / 0.035));
    }
    knock(d, 0, 0.5, 0.002, [[415, 1, 0.05], [655, 0.6, 0.035]]);
  } },
  /* Federung schlägt durch oder arbeitet über eine Wurzel: weicher Gummipuffer, kein Metall */
  boom: { sec: 0.36, fill(d) {
    let ph = 0, y = 0;
    for (let n = 0; n < d.length; n++) { const t = n / RATE; ph += 2 * Math.PI * (74 + 46 * Math.exp(-t / 0.04)) / RATE; y += 0.05 * (rnd(-1, 1) - y); d[n] = smooth(0, 0.009, t) * (Math.sin(ph) + 0.55 * Math.sin(2 * ph) + 0.2 * Math.sin(3 * ph) + 2.5 * y) * Math.exp(-t / 0.062); }
  } },
  /* Karosserie knarzt bei Verschränkung: Haften und Gleiten in schneller Folge, durch zwei dumpfe Resonanzen */
  creak: { sec: 0.62, fill(d) {
    for (let t = 0.02; t < 0.5; t += rnd(0.9, 1.1) / (30 + 34 * Math.sin(Math.PI * t / 0.52))) knock(d, Math.floor(t * RATE), Math.sin(Math.PI * t / 0.52) ** 1.5 * rnd(0.7, 1), 0.003, [[228, 1, 0.013], [392, 0.6, 0.009], [540, 0.25, 0.006]]);
  } },
  /* Schaltklaue rastet ein: kurzer Vorschlag, dann satt */
  clack: { sec: 0.3, fill(d) {
    knock(d, 200, 0.45, 0.0018, [[520, 1, 0.012], [840, 0.4, 0.008]]);
    knock(d, 1150, 1, 0.0022, [[128, 1, 0.045], [265, 0.9, 0.03], [470, 0.55, 0.018], [760, 0.25, 0.01]]);
  } },
  /* Deichsel setzt um: Kupplungsmaul auf der Kugel, dumpf und kurz, dazu der hohle Ton der Ladung */
  hitch: { sec: 0.4, fill(d) { knock(d, 0, 1, 0.006, [[96, 1, 0.05], [172, 0.8, 0.045], [288, 0.45, 0.025], [430, 0.15, 0.012]]); knock(d, 700, 0.35, 0.008, [[205, 1, 0.04], [340, 0.4, 0.02]]); } },
  /* Bauen auf dem Hof: drei satte Hammerschläge auf Holz, dann sitzt der Balken */
  build: { sec: 1.25, fill(d) {
    for (const [at, a] of [[0.01, 0.75], [0.27, 0.85], [0.53, 1]]) knock(d, Math.floor(at * RATE), a, 0.003, [[172, 1, 0.05], [318, 0.8, 0.034], [545, 0.42, 0.018], [830, 0.12, 0.008]]);
    knock(d, Math.floor(0.86 * RATE), 1, 0.008, [[84, 1, 0.075], [146, 0.7, 0.05], [262, 0.3, 0.03]]);
  } },
  /* Baum neigt sich: Fasern ächzen erst langsam, dann dichter, dazwischen reißen ein paar dumpf. Endet kurz vor dem Aufschlag */
  fell: { sec: 2.7, fill(d) {
    for (let t = 0.03; t < 2.35; t += rnd(0.85, 1.15) / (13 + 34 * (t / 2.35) ** 2)) { const u = t / 2.35, a = (0.25 + 0.75 * u) * (1 - smooth(0.9, 1, u)) * rnd(0.6, 1), b = rnd(0.94, 1.06); knock(d, Math.floor(t * RATE), a, 0.005, [[118 * b, 1, 0.026], [204 * b, 0.7, 0.018], [342 * b, 0.25, 0.01]]); }
    for (const [t, a] of [[0.05, 0.9], [0.8, 0.55], [1.35, 0.8], [1.75, 1], [2.05, 1.2]]) knock(d, Math.floor(t * RATE), a * 1.5, 0.004, [[86, 1, 0.05], [176, 0.9, 0.034], [310, 0.5, 0.018], [505, 0.18, 0.01]]);
  } },
  /* Stamm schlägt auf: satter, tiefer Stoß in weichen Boden, kurz danach federt er noch einmal nach */
  thud: { sec: 1.3, fill(d) {
    for (const [at, a] of [[0, 1], [0.42, 0.3]]) { let ph = 0, y = 0; const s = Math.floor(at * RATE); for (let n = 0; s + n < d.length; n++) { const t = n / RATE; ph += 2 * Math.PI * (52 + 44 * Math.exp(-t / 0.05)) / RATE; y += 0.045 * (rnd(-1, 1) - y); d[s + n] += a * smooth(0, 0.012, t) * ((Math.sin(ph) + 0.6 * Math.sin(2 * ph + 0.4) + 0.3 * Math.sin(3 * ph)) * Math.exp(-t / 0.13) + 4.5 * y * Math.exp(-t / 0.16)); } }
    knock(d, 160, 0.7, 0.008, [[142, 1, 0.07], [228, 0.5, 0.045]]);
  } },
  /* Zweige und Nadeln: weiches Rauschen in unruhigen Schüben, läuft langsam aus */
  rustle: { sec: 1.5, fill(d) {
    let a = 0, b = 0, c = 0, e = 0, g = 0, w = 0; for (let n = 0; n < d.length; n++) { const t = n / RATE; if (n % 900 === 0) w = rnd(0.25, 1); g += 0.004 * (w - g); a += 0.13 * (rnd(-1, 1) - a); b += 0.13 * (a - b); e += 0.2 * (b - e); c += 0.03 * (e - c); d[n] = (e - c) * g * smooth(0, 0.07, t) * Math.exp(-t / 0.42); }
  } },
  /* Stamm auf Stamm: zwei kurze, hohle Schläge */
  log: { sec: 0.55, fill(d) { knock(d, 0, 1, 0.005, [[112, 1, 0.055], [196, 0.85, 0.04], [324, 0.4, 0.022], [470, 0.12, 0.012]]); knock(d, Math.floor(0.13 * RATE), 0.45, 0.006, [[138, 1, 0.045], [236, 0.6, 0.03], [360, 0.2, 0.016]]); } },
  /* Wasserstrahl auf Blech: weiches Rauschen, schwillt an und läuft aus */
  spray: { sec: 1.6, fill(d) { let a = 0, b = 0, c = 0, e = 0; for (let n = 0; n < d.length; n++) { const t = n / RATE; a += 0.13 * (rnd(-1, 1) - a); c += 0.13 * (a - c); e += 0.13 * (c - e); b += 0.03 * (e - b); d[n] = (e - b) * smooth(0, 0.16, t) * (1 - smooth(1.0, 1.55, t)) * (1 + 0.2 * Math.sin(2 * Math.PI * 3.1 * t)); } } },
  /* Luft ablassen: gedämpftes Zischen, das weich ausläuft */
  hiss: { sec: 0.95, fill(d) { let a = 0, b = 0; for (let n = 0; n < d.length; n++) { const t = n / RATE; a += 0.42 * (rnd(-1, 1) - a); b += 0.06 * (a - b); d[n] = (a - b) * smooth(0, 0.05, t) * Math.exp(-t / 0.32); } } },
  /* Kompressor: ein paar ruhige Kolbenhübe */
  pump: { sec: 1.5, fill(d) {
    let y = 0; for (let n = 0; n < d.length; n++) { const t = n / RATE, s = 0.5 - 0.5 * Math.cos(2 * Math.PI * 11 * t); y += 0.09 * (rnd(-1, 1) - y); d[n] = smooth(0, 0.12, t) * (1 - smooth(1.1, 1.48, t)) * (0.5 * s * Math.sin(2 * Math.PI * 142 * t) + 0.25 * Math.sin(2 * Math.PI * 71 * t) + 1.6 * y * s * s); }
  } }
};
/* Enden eines Einzelgeräuschs auf null ziehen, nachdem level() den Gleichanteil entfernt hat */
function taper(d) { const N = 0.03 * RATE; for (let n = 0; n < N; n++) { d[d.length - 1 - n] *= n / N; if (n < 20) d[n] *= n / 20; } }
/* Fertige Klangdaten, auch für tests/klang.mjs */
export function sounds() {
  const out = {}; for (const [set, loop] of [[LOOPS, true], [HITS, false]]) for (const k in set) { const d = new Float32Array(Math.floor(set[k].sec * RATE)); set[k].fill(d); level(d, 0.9); if (!loop) taper(d); out[k] = { data: d, loop }; }
  return out;
}

const QUIET = ['eng', 'air', 'gear', 'grind', 'squelch', 'suck', 'roll', 'pebble', 'water', 'planks', 'rub', 'motor', 'click', 'timber', 'saw'];   // Regler, die auf dem ruhigen Hof auf null gehen
const ease = (dt, tau) => 1 - Math.exp(-dt / tau);           // Anteil, um den ein geglätteter Wert je Bild nachzieht
/* Regler: gibt nur spürbare Änderungen an den Tonprozess weiter */
class Knob {
  constructor(param, eps, tau) { this.p = param; this.eps = eps; this.tau = tau; this.v = param.value; }
  set(v, t) { if (v === this.v || (v !== 0 && Math.abs(v - this.v) < this.eps)) return; this.v = v; this.p.setTargetAtTime(v, t, this.tau); }
}

export class Sound {
  /* store: localStorage oder null. Ctx nur für Tests und Messungen austauschbar. */
  constructor(store, Ctx = globalThis.AudioContext || globalThis.webkitAudioContext) {
    this.store = store || null; this.Ctx = Ctx; this.ctx = null; this.ready = null; this.broken = !Ctx;
    this.muted = false; try { this.muted = this.store?.getItem(KEY) === 'aus'; } catch (_) { /* dann eben mit Ton */ }
    this.holds = new Set(); this.touched = false; this.timer = 0; this.beat = -9; this.hitT = this.boomT = this.creakT = 0;
    this.rev = this.load = this.coast = this.clock = this.squish = this.grind = this.suck = this.road = this.firm = this.rub = this.reel = this.tight = this.flex = this.twist = 0;
    this.wash = this.logs = this.wood = this.knockT = this.tow = this.towTwist = this.towBend = 0; this.towing = false; this.foot = false; this.sawing = this.afoot = this.bite = this.hum = 0;
    this.home = this.calm = false; this.wet = 0; this.spec = null; this.drive = this.low = this.aired = 0; this.comp = new Float64Array(6);   // letzter Stand der Schalter und Federn
  }
  get available() { return !this.broken; }
  get wanted() { return !this.broken && this.touched && !this.muted && this.holds.size === 0; }
  get playing() { return this.wanted && this.ctx !== null && this.ctx.state === 'running'; }

  /* Hört nur mit (passiv, ohne preventDefault), die Steuerung merkt davon nichts.
     Bleibt dauerhaft aktiv: nach einem Anruf braucht iOS manchmal eine neue Berührung. */
  listen(target) {
    const wake = () => { if (this.playing) return; this.touched = true; this.sync(); };
    for (const n of GESTURES) target.addEventListener(n, wake, { capture: true, passive: true });
    // Klänge schon beim Laden rechnen, sonst ruckelt die erste Berührung
    if (!this.broken && !this.muted && !this.ctx) try { this.ready = sounds(); } catch (e) { this.fail(e); }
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
    const c = this.ctx = new this.Ctx({ latencyHint: 'balanced' });   // etwas mehr Puffer: kein Aussetzer, wenn das Handy kurz stockt
    this.build(c);
    c.onstatechange = () => { if (c === this.ctx && (c.state === 'running') !== this.wanted) this.sync(); };
  }
  /* Klangkette: Schleifen → Filter → Regler → bus → Höhenschnitt → Kompressor → Begrenzer → master (stumm/an) → guard (Totmann) → Lautsprecher */
  build(c) {
    const snd = this.ready || sounds(), buf = this.buf = {}; for (const k in snd) { const b = buf[k] = c.createBuffer(1, snd[k].data.length, RATE); b.getChannelData(0).set(snd[k].data); }
    this.ready = null;
    const gain = (v, to) => { const g = c.createGain(); g.gain.value = v; g.connect(to); return g; };
    const filter = (type, f, q, to, db = 0) => { const n = c.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; n.gain.value = db; n.connect(to); return n; };
    const loop = (k, at, ...to) => { const s = c.createBufferSource(); s.buffer = buf[k]; s.loop = true; for (const n of to) s.connect(n); s.start(0, at * buf[k].duration); return s; };
    const knob = (p, eps, tau = 0.06) => new Knob(p, eps, tau);
    /* Weiche Sättigung bis zum Eingang ±4. Ein WaveShaper kappt alles über ±1 hart (Knistern!), deshalb davor durch 4 teilen. */
    const shape = (k, to) => { const n = c.createWaveShaper(), curve = new Float32Array(2049); for (let i = 0; i < 2049; i++) curve[i] = Math.tanh((i - 1024) / 256 * k); n.curve = curve; n.connect(to); return gain(0.25, n); };

    this.guard = gain(0, c.destination); this.master = gain(0, this.guard);
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 5; comp.attack.value = 0.005; comp.release.value = 0.2;
    comp.connect(shape(1.3, this.master));                   // rundet Spitzen ab, kann nie übersteuern
    const bus = this.bus = filter('highpass', 55, 0.7, filter('lowpass', 3400, 0.6, comp));

    // Handylautsprecher geben unter etwa 200 Hz kaum etwas wieder. Deshalb liegt der Klangkörper überall in den Tiefmitten.
    // Motor: Stöße → Auspuffresonanzen → leichte Sättigung → Tiefpass, der sich unter Last öffnet. Dazu Ansaugluft im selben Takt.
    const eg = gain(0, bus), elp = filter('lowpass', 260, 0.6, eg), drive = gain(0.8, shape(2, elp));
    const e3 = filter('peaking', 340, 1.2, drive, 8), e2 = filter('peaking', 190, 1.5, e3, 9), e1 = filter('peaking', 92, 1.4, e2, 3), ea = gain(1, e1), da = gain(0, e1), es = loop('engine', 0, ea), ds = loop('diesel', 0, da);
    const ag = gain(0, bus), af = filter('lowpass', 420, 0.8, ag), as = loop('breath', 0, af);
    const tg = gain(0, bus), ts = loop('gear', 0, filter('lowpass', 620, 0.6, tg));
    // Schlamm: reibendes Rauschen, Schmatzen und tiefes Saugen. Unterboden: Schleifen.
    const gg = gain(0, bus), gf = filter('bandpass', 260, 0.8, gg), sg = gain(0, bus), sf = filter('lowpass', 620, 0.7, sg), ug = gain(0, bus), us = loop('suck', Math.random(), filter('lowpass', 480, 0.7, ug));
    const bg = gain(0, bus), bf = filter('bandpass', 380, 0.9, filter('peaking', 610, 3, bg, 9));
    loop('noise', Math.random(), gf, bf); const ss = loop('squelch', Math.random(), sf);
    // Fester Boden: Abrollen durch zwei Tiefpässe (24 dB je Oktave, oberhalb 1 kHz bleibt nichts übrig), dazu seltene Erdklumpen
    const rg = gain(0, bus), rf2 = filter('lowpass', 200, 0.6, rg), rf = filter('lowpass', 200, 0.6, rf2); loop('earth', Math.random(), rf);
    const kg = gain(0, bus), ks = loop('pebble', Math.random(), filter('lowpass', 520, 0.6, kg));
    // Furt und Knüppeldamm: beides tief gefiltert, auf Karten ohne Wasser und Bohlen bleiben die Regler auf null
    const hg = gain(0, bus), hf = filter('lowpass', 300, 0.6, hg); loop('stream', Math.random(), hf); const pg = gain(0, bus), ps = loop('planks', Math.random(), filter('lowpass', 480, 0.6, pg));
    // Winde: Elektromotor und Sperrklinke, das Klicken klingt unter Last straffer
    const wg = gain(0, bus), wf = filter('lowpass', 380, 0.8, wg), ws = loop('emotor', 0, wf), cg = gain(0, bus), cf = filter('bandpass', 850, 1.6, cg), cs = loop('ratchet', 0, cf);
    // Holzanhänger: Knarzen der Ladung, sehr leise
    const tw = gain(0, bus), ti = loop('timber', Math.random(), filter('lowpass', 520, 0.6, tw));
    // Motorsäge: runde Stöße, zwei Resonanzen im Gehäuse, Tiefpass öffnet sich beim Schneiden nur bis in die Mitten
    const qg = gain(0, bus), qf = filter('lowpass', 380, 0.7, qg), qs = loop('saw', 0, filter('peaking', 215, 1.1, filter('peaking', 520, 1.3, qf, 5), 6));
    // Eigener Hof: auf den Strecken bleibt der Regler auf null
    const yg = gain(0, bus); loop('yard', Math.random(), filter('lowpass', 700, 0.6, yg));
    // Feste Regler für Einzelgeräusche, end = ab wann wieder frei
    this.shots = []; for (let n = 0; n < SHOTS; n++) this.shots.push({ g: gain(0, bus), end: 0 });

    this.k = {
      petrol: knob(ea.gain, 0.01, 0.2), diesel: knob(da.gain, 0.01, 0.2), dieselRate: knob(ds.playbackRate, 0.003, 0.05), body1: knob(e1.frequency, 1, 0.2), body2: knob(e2.frequency, 1, 0.2), body3: knob(e3.frequency, 1, 0.2),
      engRate: knob(es.playbackRate, 0.003, 0.05), airRate: knob(as.playbackRate, 0.003, 0.05), engCut: knob(elp.frequency, 6, 0.08), engDrive: knob(drive.gain, 0.02), eng: knob(eg.gain, 0.004),
      air: knob(ag.gain, 0.004, 0.1), airF: knob(af.frequency, 6, 0.1), gear: knob(tg.gain, 0.002, 0.12), gearRate: knob(ts.playbackRate, 0.006, 0.1),
      grind: knob(gg.gain, 0.004), grindF: knob(gf.frequency, 5), squelch: knob(sg.gain, 0.004), squelchRate: knob(ss.playbackRate, 0.01, 0.12),
      suck: knob(ug.gain, 0.004, 0.12), suckRate: knob(us.playbackRate, 0.01, 0.15),
      roll: knob(rg.gain, 0.003, 0.1), rollF: knob(rf.frequency, 4, 0.12), rollF2: knob(rf2.frequency, 4, 0.12), pebble: knob(kg.gain, 0.003, 0.1), pebbleRate: knob(ks.playbackRate, 0.01, 0.15),
      water: knob(hg.gain, 0.003, 0.14), waterF: knob(hf.frequency, 5, 0.15), planks: knob(pg.gain, 0.003, 0.08), planksRate: knob(ps.playbackRate, 0.01, 0.12),
      rub: knob(bg.gain, 0.004, 0.04), motor: knob(wg.gain, 0.003, 0.05), motorRate: knob(ws.playbackRate, 0.004, 0.12), motorCut: knob(wf.frequency, 6),
      yard: knob(yg.gain, 0.004, 0.5), timber: knob(tw.gain, 0.003, 0.15), timberRate: knob(ti.playbackRate, 0.01, 0.2),
      saw: knob(qg.gain, 0.003, 0.07), sawRate: knob(qs.playbackRate, 0.006, 0.09), sawF: knob(qf.frequency, 6, 0.1),
      click: knob(cg.gain, 0.004, 0.03), clickRate: knob(cs.playbackRate, 0.01, 0.05), clickF: knob(cf.frequency, 8)
    };
    this.beat = -9; this.hitT = this.boomT = this.creakT = 0;
  }

  /* Einmal je Bild. hit/rub/bump: Aufprall, Schleifen und Federdurchschlag seit dem letzten Bild (siehe Vehicle) */
  update(car, dt, hit, rub, bump = 0) {
    if (!this.playing) return this.note(car);                // Stand von Schaltern und Federn merken, sonst klackt es nach der Pause
    try { this.mix(car, dt, hit, rub, this.ctx.currentTime, bump); } catch (e) { this.fail(e); }
  }
  note(car) { this.spec = car.spec; this.drive = car.drive; this.low = car.low; this.aired = car.aired; for (let n = 0; n < car.wheels.length; n++) this.comp[n] = Math.max(0, car.wheels[n].comp); }
  mix(car, dt, hit, rub, t, bump = 0) {
    // Totmann: bleibt die Spielschleife stehen, blendet der Ton von selbst aus statt zu dröhnen
    if (t - this.beat > 0.25) { this.beat = t; const g = this.guard.gain; g.cancelScheduledValues(t); g.setTargetAtTime(1, t, 0.03); g.setTargetAtTime(0, t + 0.9, 0.08); }
    this.k.yard.set(!this.home ? 0 : this.calm ? 0.13 : 0.06, t); if (this.calm) return this.hush(car, t);
    this.motor(car, dt, t); this.ground(car, dt, t); this.crossing(car, dt, t); this.reeling(car, dt, t); this.chassis(car, dt, hit, rub, bump, t); this.towed(car, dt, t); this.chain(dt, t); this.levers(car, t);
  }

  /* Hof in ruhiger Ansicht: Motor aus, alle Fahrgeräusche gleiten auf null. Beim Losfahren setzen sie von dort wieder ein */
  hush(car, t) {
    for (const n of QUIET) this.k[n].set(0, t); this.rev = this.load = this.coast = this.squish = this.grind = this.suck = this.road = this.firm = this.rub = this.reel = this.wash = this.logs = this.wood = this.bite = this.hum = 0; this.towing = false; this.note(car);
  }
  /* home = auf dem eigenen Hof, calm = ruhige Ansicht ohne laufenden Motor */
  setScene(home, calm) { this.home = home; this.calm = calm; }
  /* foot = Spieler ist ausgestiegen: das Auto tuckert leiser im Hintergrund. saw: 0 aus, 1 Standgas in der Hand, 2 sägt */
  setFoot(on) { this.foot = on; }
  saw(n) { this.sawing = n; }
  /* Einzelgeräusch von der Oberfläche aus (Bauen, Waschen), nur wenn gerade Ton läuft */
  event(name, vol, rate = 1) { if (this.playing) try { this.shot(name, vol, rate, this.ctx.currentTime); } catch (e) { this.fail(e); } }

  /* --- Motor: Drehzahl folgt Rädern und Gas mit Schwungmasse, Last drückt sie, öffnet Ansaugung und Auspuff und macht den Klang rauer.
     Ohne Gas schiebt das Auto den Motor: dunkler und leiser. In der Low-Range dreht er bei gleichem Tempo 2,5-mal so hoch, das steckt schon in car.revs. --- */
  motor(car, dt, t) {
    const k = this.k, V = VOICE[car.key] || CAR, low = car.low ? 1 : 0, climb = Math.max(0, car.m[5]) * (car.cmd > 0.02 ? 1 : 0), dig = smooth(0.03, 0.3, car.sink) * car.cmd;
    const load = clamp(0.75 * car.effort + 1.1 * climb + 0.35 * dig + 0.3 * Math.min(1, car.bellyLoad) * car.cmd, 0, 1);
    this.load += (load - this.load) * ease(dt, load > this.load ? 0.18 : 0.28);
    const want = Math.max(0, Math.max(car.revs, 0.34 * car.cmd) - 0.12 * this.load * (1 - car.revs));
    this.rev += (want - this.rev) * ease(dt, want > this.rev ? V.up : V.down);
    this.coast += (smooth(0.03, 0.25, this.rev) * (1 - smooth(0, 0.12, car.cmd)) - this.coast) * ease(dt, 0.25);
    this.clock = (this.clock + dt) % 628;                    // Standgas schwankt ganz leicht, ein Motor läuft nie wie ein Uhrwerk
    const hunt = 1 + 0.016 * (1 - Math.min(1, this.rev * 4)) * (Math.sin(this.clock * 1.7) + 0.6 * Math.sin(this.clock * 4.1)), rate = (V.idle + V.rev * this.rev) / 40 * hunt;
    k.petrol.set(1 - V.diesel, t); k.diesel.set(V.diesel, t); k.body1.set(V.body[0], t); k.body2.set(V.body[1], t); k.body3.set(V.body[2], t);
    this.wet += (V.damp * smooth(0.35, 0.75, car.wade) - this.wet) * ease(dt, 0.4); const dull = 1 - this.wet;   // tief im Wasser klingt der Lastwagen dumpfer
    k.engRate.set(rate, t); k.dieselRate.set(rate * 2.5, t); k.airRate.set(rate, t);
    k.engCut.set((440 + 340 * this.load + 170 * this.rev + 40 * low - 230 * this.coast + V.cut) * dull, t);
    k.engDrive.set(0.7 + 0.8 * this.load + 0.12 * low - 0.15 * this.coast, t);
    this.afoot += ((this.foot ? 1 : 0) - this.afoot) * ease(dt, 0.5); k.eng.set((0.44 + 0.12 * this.load + 0.04 * this.rev - 0.1 * this.coast) * V.eng * (1 - 0.4 * this.wet) * (this.afoot < 0.002 ? 1 : 1 - 0.6 * this.afoot), t);
    k.air.set(0.62 * this.load * (0.55 + 0.45 * this.rev) * V.air * dull, t); k.airF.set(330 + 300 * this.load + 120 * this.rev, t);
    // Untersetzung summt mit dem Tempo der Räder, unter Last etwas deutlicher
    const N = car.wheels.length; let v = 0; for (let n = 0; n < N; n++) v += Math.abs(car.wheels[n].om) * car.spec.R / N;
    k.gear.set((low * V.gear * (0.055 + 0.045 * this.load) + (1 - low) * V.whine * (0.5 + this.load)) * smooth(0.15, 1.6, v), t); k.gearRate.set(clamp(0.5 + 0.42 * v, 0.5, 2.1) * V.pitch, t);
  }

  /* --- Räder: je Rad Schlamm oder fester Boden --- */
  ground(car, dt, t) {
    const k = this.k, N = car.wheels.length, q = 4 / N; let squish = 0, grind = 0, suck = 0, road = 0, firm = 0;
    for (let n = 0; n < N; n++) {
      const w = car.wheels[n]; if (w.N < 50) continue;
      const slip = Math.abs(w.vs || 0), spin = Math.abs(w.om) * car.spec.R, deep = smooth(0.01, 0.24, w.sink), dry = 1 - w.mud;
      squish += w.mud * (0.25 + 0.75 * deep) * Math.min(1, spin / 1.6);
      grind += w.mud * (0.3 + 0.7 * deep) * Math.min(1, slip / 2.5 + spin * 0.06);
      suck += w.mud * smooth(0.05, 0.18, w.sink) * smooth(0.04, 0.4, spin) * (1 - smooth(1.4, 3.2, spin));   // langsam arbeitende, tiefe Räder
      if (dry < 0.02) continue;
      road += dry * Math.min(1, spin / 6.5 + 0.12 * Math.max(0, slip - 0.3)) / N;
      const d = map.trailDist(w.wx, w.wz); firm += (0.45 * (1 - smooth(1.5, 2.9, d)) + 0.15 * (1 - smooth(0.25, 0.6, Math.abs(d - 0.8)))) / N;   // Wiese 0, Weg 0,45, Spurrille 0,6
    }
    // Schlamm setzt schnell ein und klingt langsamer aus, der Rollklang blendet dagegen: kein Umschalten an der Kante
    squish *= q; grind *= q; suck *= q;                      // Mittel je Rad, auf vier Räder bezogen
    const moving = Math.min(1, Math.abs(car.speed) * 2), sq = Math.min(1, squish / 3 + 0.4 * Math.min(1, car.bellyLoad) * moving), gr = Math.min(1, grind / 2.5);
    this.squish += (sq - this.squish) * ease(dt, sq > this.squish ? 0.09 : 0.17); this.grind += (gr - this.grind) * ease(dt, gr > this.grind ? 0.09 : 0.14);
    this.suck += (Math.min(1, suck / 2) - this.suck) * ease(dt, 0.2); this.road += (road - this.road) * ease(dt, 0.12); this.firm += (firm - this.firm) * ease(dt, 0.35);
    k.squelch.set(1.1 * this.squish, t); k.squelchRate.set(0.75 + 0.35 * this.squish + 0.25 * this.grind, t);
    k.grind.set(0.95 * this.grind, t); k.grindF.set(210 + 190 * this.grind, t);
    k.suck.set(this.suck < 0.01 ? 0 : 0.6 * this.suck, t); k.suckRate.set(0.85 + 0.3 * this.suck, t);
    // Wiese leise und dumpf, Weg etwas voller, Spurrillen am deutlichsten. Weniger Reifendruck rollt weicher.
    const soft = 1 - 0.15 * car.aired, cut = (170 + 210 * this.road + 160 * this.firm) * soft;
    k.roll.set(this.road < 0.004 ? 0 : (0.3 + 0.5 * this.firm) * Math.sqrt(this.road) * soft, t); k.rollF.set(cut, t); k.rollF2.set(cut * 1.15, t);
    k.pebble.set(0.75 * this.firm * smooth(0.06, 0.55, this.road), t); k.pebbleRate.set(0.7 + 0.45 * this.road, t);
  }

  /* --- Wasser und Bohlen: Rauschen nach Wattiefe und Radtempo, im Stand plätschert es nur leise. Poltern je Rad auf Holz, auch am Anhänger --- */
  crossing(car, dt, t) {
    const k = this.k, N = car.wheels.length; let wash = 0, logs = 0;
    if (map.water.length) for (let n = 0; n < N; n++) {
      const w = car.wheels[n], spin = Math.abs(w.om) * car.spec.R; if (w.wade > 0) wash += smooth(0.02, 0.45, w.wade) * (0.16 + 0.84 * Math.min(1, spin / 3.2)) / N;
      if (w.N > 50 && map.floor(w.wx, w.wz) === FLOOR.wood) logs += Math.min(1, spin / 3.5) / N;
    }
    if (logs < 1 && map.water.length && car.trailer.on) for (const w of car.trailer.wheels) if (map.floor(w.wx, w.wz) === FLOOR.wood) logs += 0.12 * Math.min(1, Math.abs(car.trailer.speed) / 2.5);
    this.wash += (wash - this.wash) * ease(dt, wash > this.wash ? 0.18 : 0.4); this.logs += (Math.min(1, logs) - this.logs) * ease(dt, 0.12);
    k.water.set(this.wash < 0.006 ? 0 : 0.62 * Math.sqrt(this.wash), t); k.waterF.set(240 + 320 * this.wash, t);
    k.planks.set(this.logs < 0.01 ? 0 : 0.72 * Math.sqrt(this.logs), t); k.planksRate.set(0.72 + 0.5 * this.logs, t);
  }

  /* --- Winde: nur solange sie wirklich arbeitet. Ein Klick je 6 cm Seil, ohne Seilweg (Kupplung rutscht) bleibt er weg --- */
  reeling(car, dt, t) {
    const k = this.k, w = car.winch, runs = w.anchor !== null && car.input.winch > 0 && w.armed && !w.blocked ? 1 : 0;
    this.reel += ((runs ? Math.min(w.reel, 1.4) : 0) - this.reel) * ease(dt, 0.07); this.tight += ((runs ? w.load : 0) - this.tight) * ease(dt, 0.15);
    const turn = Math.min(1, this.reel / car.winchSpec.speed), tight = this.tight;
    k.motor.set(runs * (0.2 + 0.16 * tight) * (0.6 + 0.4 * turn), t);
    k.motorRate.set(0.98 + 0.16 * turn - 0.3 * tight, t); k.motorCut.set(340 + 260 * tight, t);   // unter Last sackt der Ton ab
    k.click.set(runs * smooth(0.02, 0.09, this.reel) * (0.5 + 0.5 * tight), t);
    k.clickRate.set(clamp(this.reel / 0.06 / 8, 0.25, 2.6), t); k.clickF.set(780 + 420 * tight, t);
  }

  /* --- Fahrwerk und Unterboden: Schleifen, harter Schlag aufs Blech, dumpfer Puffer, Knarzen --- */
  chassis(car, dt, hit, rub, bump, t) {
    this.rub += (Math.min(1, rub / 1.4) - this.rub) * ease(dt, rub / 1.4 > this.rub ? 0.03 : 0.14);
    this.k.rub.set(this.rub < 0.02 ? 0 : 0.85 * this.rub, t);
    this.hitT -= dt; this.boomT -= dt; this.creakT -= dt;
    if (hit > 0.28 && hit > bump && this.hitT <= 0) { this.hitT = 0.3; const f = clamp((hit - 0.15) / 1.3, 0.12, 1); this.shot('thump', 0.4 + 0.9 * f, 1.15 - 0.3 * f + rnd(-0.05, 0.05), t); }
    // Einfedern: schnellstes Rad seit dem letzten Bild. Sprünge durch Reset oder Umbau zählen nicht.
    let fast = 0, twist = 0; const c = this.comp;
    for (let n = 0; n < car.wheels.length; n++) { const now = Math.max(0, car.wheels[n].comp), d = now - c[n]; c[n] = now; if (d > fast && d < 0.1) fast = d; if (n < 4) twist += n === 0 || n === 3 ? now : -now; }
    fast /= dt; const punch = Math.max(smooth(0.45, 1.6, fast) * 0.6, smooth(0.05, 0.9, bump));
    if (punch > 0.05 && this.boomT <= 0) { this.boomT = 0.35; this.shot('boom', 0.18 + 0.8 * punch, 1.12 - 0.22 * punch + rnd(-0.05, 0.05), t); }
    // Knarzen: erst wenn das Fahrwerk deutlich verschränkt ist und sich dabei weiter verdreht
    const turn = Math.abs(twist - this.twist); this.twist = twist; this.flex = turn > 0.2 ? 0 : this.flex * (1 - ease(dt, 1.5)) + turn;
    if (Math.abs(twist) > 0.12 && this.flex > 0.1 && this.creakT <= 0) { this.creakT = 1.4 + rnd(0, 1.2); this.shot('creak', 0.2 + 0.35 * smooth(0.12, 0.4, Math.abs(twist)), rnd(0.8, 1.1), t); this.flex = 0; }
  }

  /* --- Holzanhänger: Ladung knarzt, wenn sich das Gespann verwindet oder knickt, die Deichsel klopft, wenn Zug in Schub umschlägt --- */
  towed(car, dt, t) {
    const k = this.k, o = car.trailer; this.knockT -= dt;
    if (!o.on) { this.towing = false; this.wood = 0; k.timber.set(0, t); return; }
    const jump = Math.abs(o.pull - this.tow), work = (Math.abs(o.twist - this.towTwist) + 0.4 * Math.abs(o.bend - this.towBend)) / dt, fresh = !this.towing || work > 6 || o.age < 0.7;   // nach Reset oder Ankuppeln nichts melden
    this.tow += (o.pull - this.tow) * ease(dt, 0.09); this.towTwist = o.twist; this.towBend = o.bend; this.towing = true;
    if (fresh) { this.tow = o.pull; return; }
    const heavy = clamp(o.mass / 720, 0.4, 1), want = smooth(0.06, 0.5, work) * smooth(0.01, 0.25, Math.abs(o.speed));
    this.wood += (want - this.wood) * ease(dt, want > this.wood ? 0.12 : 0.6);
    k.timber.set(this.wood < 0.02 ? 0 : 0.3 * this.wood * heavy, t); k.timberRate.set(1.12 - 0.22 * heavy + 0.08 * this.wood, t);
    if (jump > 700 && this.knockT <= 0) { this.knockT = 1.1; this.shot('hitch', 0.1 + 0.28 * smooth(700, 4000, jump), 1.12 - 0.2 * heavy + rnd(-0.04, 0.04), t); }
  }

  /* --- Motorsäge: im Standgas leise, beim Schneiden zieht sie hoch und wird satter. Alles gleitet, auch das Loslassen --- */
  chain(dt, t) {
    const k = this.k; this.hum += ((this.sawing > 0 ? 1 : 0) - this.hum) * ease(dt, 0.25); this.bite += ((this.sawing > 1 ? 1 : 0) - this.bite) * ease(dt, this.sawing > 1 ? 0.16 : 0.22);
    k.saw.set(this.hum < 0.01 ? 0 : this.hum * (0.09 + 0.33 * this.bite), t); k.sawRate.set(0.78 + 1.05 * this.bite + 0.05 * this.bite * Math.sin(this.clock * 7.3) + 0.02 * Math.sin(this.clock * 3.1), t); k.sawF.set(380 + 620 * this.bite, t);
  }

  /* --- Schalter: hört auf den Zustand des Autos, die Knöpfe selbst wissen nichts vom Ton. Umbau in der Garage klackt nicht --- */
  levers(car, t) {
    if (car.spec === this.spec) {
      if (car.drive !== this.drive) this.shot('clack', 0.6, car.drive === 2 ? 0.84 : 1, t);   // Sperre rastet schwerer ein
      if (car.low !== this.low) this.shot('clack', 0.7, 0.74, t);
      if (car.aired !== this.aired) this.shot(car.aired ? 'hiss' : 'pump', car.aired ? 0.24 : 0.4, 1, t);
    }
    this.note(car);
  }
  /* Einzelgeräusch auf dem ersten freien Regler. Sind alle belegt, fällt es weg: Nachregeln im Klang würde knacken */
  shot(name, vol, rate, t) {
    for (let n = 0; n < SHOTS; n++) {
      const v = this.shots[n]; if (v.end > t) continue;
      const s = this.ctx.createBufferSource(); s.buffer = this.buf[name]; s.playbackRate.value = rate; v.g.gain.setValueAtTime(vol, t); v.end = t + s.buffer.duration / rate + 0.05;
      s.connect(v.g); s.onended = unplug; s.start(t); return;
    }
  }
}
function unplug() { this.disconnect(); }
