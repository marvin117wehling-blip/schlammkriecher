/* Prüft Texturen, Nässekarte und Matsch am Auto ohne Browser: node tests/grafik.mjs */
import { SHEETS, MEAN, NO_TILE, LEAF } from '../js/textures.js';
import { MudField, prepareLook, refreshPatch, N } from '../js/mudpatch.js';
import { Vehicle } from '../js/physics.js';
import { Dirt } from '../js/dirt.js';
import * as T from '../js/track.js';

let bad = 0;
const check = (ok, text, info = '') => { if (!ok) bad++; console.log(`  ${ok ? 'ok  ' : 'FEHL'} ${text}${info ? '  – ' + info : ''}`); };
const STEP = 1 / 240;

/* ---------- Texturen ---------- */
console.log('Texturen');
{
  const t0 = performance.now(), all = {}; for (const k in SHEETS) all[k] = SHEETS[k](); const ms = performance.now() - t0;
  let bytes = 0; const size = [];
  for (const k in all) for (const p of ['color', 'detail']) { const m = all[k][p]; if (!m) continue; bytes += m.w * m.h * 4 * 4 / 3; if (m.w > 512 || m.h > 512 || (m.w & m.w - 1) || (m.h & m.h - 1)) size.push(k); }
  check(!size.length && bytes < 20e6, 'höchstens 512 Punkte Kantenlänge, Zweierpotenzen', `${(bytes / 1e6).toFixed(1)} MB auf der GPU, ${ms.toFixed(0)} ms gerechnet`);
  // Naht: der Sprung über die Kachelkante darf nicht größer sein als zwischen beliebigen Nachbarn im Bild
  const seams = [];
  for (const k in all) for (const p of ['color', 'detail']) {
    const m = all[k][p]; if (!m || NO_TILE[k]) continue;
    const { w, h, data } = m, col = (a, b) => { let s = 0; for (let y = 0; y < h; y++) for (let c = 0; c < 3; c++) s += Math.abs(data[(y * w + a) * 4 + c] - data[(y * w + b) * 4 + c]); return s / h; }, row = (a, b) => { let s = 0; for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) s += Math.abs(data[(a * w + x) * 4 + c] - data[(b * w + x) * 4 + c]); return s / w; };
    let mu = 0, mv = 0; for (let n = 0; n < w - 1; n++) mu = Math.max(mu, col(n, n + 1)); for (let n = 0; n < h - 1; n++) mv = Math.max(mv, row(n, n + 1));
    if (col(w - 1, 0) > mu * 1.05 || (k !== 'tyre' && row(h - 1, 0) > mv * 1.05)) seams.push(k + '.' + p);
  }
  check(!seams.length, 'alle Kacheln laufen nahtlos ineinander', seams.join(', '));
  const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; let off = 0;
  for (const k in all) if (all[k].color) for (let c = 0; c < 3; c++) { const d = all[k].color.data; let s = 0; for (let n = c; n < d.length; n += 4) s += lin(d[n]); off = Math.max(off, Math.abs(s / (d.length / 4) - MEAN)); }
  check(off < 0.03, 'Farbbilder treffen den gemeinsamen Mittelwert', `größte Abweichung ${off.toFixed(3)} von ${MEAN}`);
  // Blattwerk: gestanzte Fläche bleibt über die Mip-Stufen gleich, sonst dünnen Bäume in der Ferne aus. Leere Stellen behalten Farbe (keine dunklen Säume).
  const share = (m, [u0, v0, u1, v1]) => { let on = 0, n = 0; for (let y = Math.round(v0 * m.h); y < Math.round(v1 * m.h); y++) for (let x = Math.round(u0 * m.w); x < Math.round(u1 * m.w); x++) { n++; if (m.data[(y * m.w + x) * 4 + 3] >= 128) on++; } return on / n; };
  let thin = 0; for (const k in LEAF) { const full = share(all.foliage.mips[0], LEAF[k]); for (let l = 1; l <= 4; l++) thin = Math.max(thin, Math.abs(share(all.foliage.mips[l], LEAF[k]) - full)); }
  check(thin < 0.08, 'Blattwerk behält in der Ferne seine Dichte', `größte Abweichung ${(thin * 100).toFixed(1)} Prozentpunkte über vier Mip-Stufen`);
  let clear = 255, dark = 255; const F = all.foliage.color.data; for (let n = 0; n < F.length; n += 4) { clear = Math.min(clear, F[n + 3]); if (F[n + 3] < 128) dark = Math.min(dark, F[n + 1]); }
  check(clear > 30 && all.foliage.mips.at(-1).w === 1, 'leere Stellen behalten ihre Farbe, Mip-Kette ist vollständig', `kleinste Deckung ${clear}`);
  const d = all.splat.detail.data; let hit = 0; for (let n = 0; n < d.length; n += 4) if (d[n] > 255 * 0.7) hit++;
  check(Math.abs(hit / (d.length / 4) - 0.3) < 0.03, 'Spritzer: Deckung 30 % trifft auch 30 % der Fläche', (100 * hit / (d.length / 4)).toFixed(1) + ' %');
}

/* ---------- Nässekarte ---------- */
console.log('Nässekarte');
const attr = n => ({ array: new Float32Array((N + 1) ** 2 * n), needsUpdate: false });
function field() {
  const mud = new MudField(T.MUD_TILES);
  for (const p of mud.tiles) { prepareLook(mud, p); p.dry = new Float32Array((N + 1) ** 2 * 3).fill(0.2); p.wetMap = { needsUpdate: false }; p.mesh = { geometry: { attributes: { position: attr(3), normal: attr(3), color: attr(4) } } }; refreshPatch(mud, p); p.wetMap.needsUpdate = false; }
  return mud;
}
{
  const mud = field(), car = new Vehicle(mud, [], []); car.setCar('fourby'); car.drive = 2; car.place(1.2, 88, 0); car.input.gas = 0.55;
  for (let n = 0; n < 12 / STEP; n++) { car.step(STEP); if (n % 4 === 0) { mud.relax(STEP * 4); for (const p of mud.tiles) if (p.dirty) refreshPatch(mud, p); } }
  for (const p of mud.tiles) refreshPatch(mud, p);
  // Nässe je Meshpunkt (soak, pool). Die Karte selbst ist auf 65 Punkte gestreckt, ihr Punkt i liegt also nicht genau auf Zelle i.
  let rut = 0, nr = 0, heap = 0, nh = 0, dry = 0, nd = 0, pool = 0, grey = true;
  for (const p of mud.tiles) for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
    const k = j * N + i, o = k * 4, d = p.t[k] - p.t0[k], w = p.soak[j * (N + 1) + i]; if (p.wet[o] !== p.wet[o + 1] || p.wet[o] !== p.wet[o + 2]) grey = false;
    if (d < -0.09) { rut += w; nr++; if (p.pool[j * (N + 1) + i] > 0.08) pool++; } else if (d > 0.06) { heap += w; nh++; } else if (p.t0[k] === 0 && p.t[k] === 0) { dry = Math.max(dry, w); nd++; }
  }
  check(grey, 'R, G und B tragen denselben Wert');
  check(nr > 50 && nh > 20 && rut / nr > 0.75 && heap / nh < 0.25, 'Spurrillen nass, Wülste trocken', `Rillen ${(rut / nr).toFixed(2)} (${nr} Zellen), Wülste ${(heap / nh).toFixed(2)} (${nh} Zellen)`);
  check(dry === 0 && nd > 100, 'fester Boden bleibt trocken');
  check(pool > nr * 0.3, 'in ausgefahrenen Rillen sammelt sich Wasser', `${pool} von ${nr} Zellen`);
  let gap = 0; for (const p of mud.tiles) { const q = mud.at(p.tx, p.tz + 1); if (q) for (let i = 0; i < N * 4; i++) gap = Math.max(gap, Math.abs(p.wet[(N - 1) * N * 4 + i] - q.wet[i])); }
  check(gap <= 1, 'Nachbarkacheln passen am Rand zusammen', `größter Unterschied ${gap} von 255`);
  let sum = 0; for (const p of mud.tiles) for (let n = 0; n < p.wet.length; n += 4) sum += p.wet[n];
  let want = 0; for (const p of mud.tiles) for (const v of p.soak) want += v * 255; check(Math.abs(sum / want - (N / (N + 1)) ** 2) < 0.02, 'Karte gibt die Nässe der Meshpunkte wieder');
  const p = mud.tiles[1]; p.wetMap.needsUpdate = false; refreshPatch(mud, p);
  check(!p.wetMap.needsUpdate, 'ohne Änderung wird die Karte nicht neu hochgeladen');
  const wet = p.wet, look = p.soak; refreshPatch(mud, p); check(p.wet === wet && p.soak === look, 'Felder werden wiederverwendet');
}

/* ---------- Matsch am Auto ---------- */
console.log('Matsch am Auto');
{
  const wheel = o => ({ om: 0, vs: 0, sink: 0, mud: 0, N: 3000, ...o }), car = (v, o) => ({ spec: { R: 0.39 }, speed: v, wheels: [0, 1, 2, 3].map(() => wheel(o)) });
  const run = (c, sec, d = new Dirt()) => { for (let n = 0; n < sec * 60; n++) d.step(c, 1 / 60); return d; };
  const dig = car(0.1, { om: 10, vs: -3.8, sink: 0.25, mud: 1 }), roll = car(2, { om: 5, vs: -0.1, sink: 0.05, mud: 1 }), still = car(0, { mud: 1, sink: 0.2 }), road = car(6, { om: 15 });
  const a = run(dig, 5), b = run(dig, 25), c = run(roll, 25), s = run(still, 60);
  check(a.body[0] > 0.15 && a.body[0] < 0.7 && b.body[0] > 0.8, 'Durchdrehen baut langsam Matsch auf', `nach 5 s ${a.body[0].toFixed(2)}, nach 25 s ${b.body[0].toFixed(2)}`);
  check(c.body[0] < b.body[0] * 0.5 && c.tyre[0] > 0.9, 'ruhiges Durchrollen verschmiert vor allem die Reifen', `Reifen ${c.tyre[0].toFixed(2)}, Karosserie ${c.body[0].toFixed(2)}`);
  check(s.clean, 'Stehen im Schlamm macht nicht schmutzig');
  const body = b.body[0]; run(road, 30, b);
  check(b.tyre[0] < 0.4 && b.body[0] < body && b.body[0] > body * 0.6 && b.fresh < 0.5, 'fester Weg fährt die Reifen frei, der Lack bleibt schmutzig und trocknet', `Reifen ${b.tyre[0].toFixed(2)}, Karosserie ${b.body[0].toFixed(2)}, nass ${b.fresh.toFixed(2)}`);
  b.wash(); check(b.clean && b.fresh === 0, 'Waschen macht alles sauber');
}
console.log(bad ? `\n${bad} Prüfung(en) fehlgeschlagen` : '\nAlles in Ordnung'); process.exit(bad ? 1 : 0);
