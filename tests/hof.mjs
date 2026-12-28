/* Prüfung des eigenen Hofs ohne Browser:  node tests/hof.mjs
   Ausbau und Preise, Holz-Bonus, alter Spielstand, sichtbare Stufen, Stellplätze, Fahren auf dem Hof. */
import { readFileSync } from 'node:fs';
import { BASE, CARS, CARGO, FULL, PAY, PAYS, SHOP, TRAILER, buildSpec, cargoBonus } from '../js/config.js';
import { Progress, normalize } from '../js/progress.js';
import { map, MAPS, HOME, useMap } from '../js/maps.js';
import { MudField } from '../js/mudpatch.js';
import { Vehicle } from '../js/physics.js';
import { yard, spot, BAYS, TRAILER_BAY, SHOP as HALL, GATE, WASH, UNLOAD, BOARD, trailDist } from '../js/yard.js';
import { STAGES, kit } from '../js/yardlook.js';

const STEP = 1 / 240, KEY = 'schlammkriecher.stand', ZERO = { place: 0, shop: 0, saw: 0, wash: 0 };
let failed = 0;
const check = (ok, name, info = '') => { if (!ok) failed++; console.log(`${ok ? '  ok  ' : 'FEHLER'} ${name}${info ? '  – ' + info : ''}`); };
class Store { constructor(o = {}) { this.o = o; } getItem(k) { return this.o[k] ?? null; } setItem(k, v) { this.o[k] = String(v); } removeItem(k) { delete this.o[k]; } }
const keys = Object.keys(BASE), top = Object.fromEntries(keys.map(k => [k, BASE[k].stages.length - 1])), rich = n => JSON.stringify({ ...normalize({}), credits: n });

console.log('Preise und Kauf');
const trip = k => PAYS[k].cp.reduce((a, b) => a + b, PAYS[k].goal), prices = keys.flatMap(k => BASE[k].stages.slice(1).map(s => s.price));
check(keys.every(k => !BASE[k].stages[0].price) && prices.every(p => p > 0 && p % 10 === 0), 'Stufe 0 ist gratis, alles andere hat einen glatten Preis', `zusammen ${prices.reduce((a, b) => a + b)} Cr`);
check(keys.every(k => BASE[k].stages[1].price <= 2 * trip('forst')) && keys.every(k => !BASE[k].stages[2] || (BASE[k].stages[2].price > trip('taiga') && BASE[k].stages[2].price < SHOP.ural.price)), 'Stufe 1 kostet höchstens zwei Forstweg-Fahrten, Stufe 2 bleibt unter dem 6x6', `Fahrt: ${trip('forst')} / ${trip('taiga')} Cr`);
{
  const st = new Store(), p = new Progress(st); let same = true; for (const k of keys) for (const n of [1, 2, -1, 0, 9, NaN]) if (p.base[k] || p.build(k, n)) same = false;
  check(same && p.credits === PAY.start && !('base' in p.data), 'ohne Credits kein Bau'); check(!p.build('gold', 1) && !p.build('toString', 1) && !p.build('__proto__', 1), 'Unbekanntes lässt sich nicht bauen');
}
{
  const st = new Store({ [KEY]: rich(5000) }), p = new Progress(st); let spent = 0, ok = true;
  for (const k of keys) for (let n = 1; n < BASE[k].stages.length; n++) { if (n < top[k] && p.build(k, n + 1)) ok = false; if (!p.build(k, n) || p.build(k, n)) ok = false; spent += BASE[k].stages[n].price; if (p.credits !== 5000 - spent || p.base[k] !== n) ok = false; }
  check(ok && keys.every(k => p.base[k] === top[k]), 'jede Stufe der Reihe nach, genau einmal bezahlt', `Rest ${p.credits} Cr`); const re = new Progress(st); check(keys.every(k => re.base[k] === top[k]) && re.credits === p.credits, 'der Ausbau überlebt den Neustart');
  const b = new Progress(new Store()); check(b.importText(p.exportText()) && keys.every(k => b.base[k] === top[k]), 'Text-Backup nimmt den Hof mit');
  const snap = JSON.stringify(p.data); p.setSandbox(true); check(keys.every(k => p.base[k] === top[k]) && !p.build('saw', 1), 'Sandbox: alles steht'); p.setSandbox(false); check(JSON.stringify(p.data) === snap, 'Sandbox lässt den Stand unberührt'); p.wipe(); check(keys.every(k => p.base[k] === 0), 'Neues Spiel beginnt wieder auf Stufe 0');
}
{
  let low = 0, twice = 0; for (let round = 0; round < 200; round++) { const p = new Progress(new Store({ [KEY]: rich(Math.floor(Math.random() * 2500)) })), had = {}; for (let n = 0; n < 60; n++) { const k = keys[Math.floor(Math.random() * 4)], l = Math.floor(Math.random() * 4) - 1, c = p.credits; if (p.build(k, l)) { if (had[k + l]) twice++; had[k + l] = 1; if (c - p.credits !== BASE[k].stages[l].price) twice++; } else if (p.credits !== c) twice++; if (p.credits < 0) low++; } }
  check(!low && !twice, '12.000 wilde Käufe: nie ins Minus, nichts doppelt');
}

console.log('Holz-Bonus');
for (const k in PAYS) check([0, 1, 2].every(s => Object.keys(CARGO).every(c => cargoBonus(PAYS[k], c, s) === Math.round(CARGO[c].bonus * (PAYS[k].haul || 1) * [1, 1.15, 1.35][s]))) && cargoBonus(PAYS[k], 'none', 2) === 0, k + ': +15 % und +35 % auf jede Ladung', ['light', 'heavy'].map(c => [0, 1, 2].map(s => cargoBonus(PAYS[k], c, s)).join(' → ')).join(', '));
for (const mapKey in PAYS) for (const s of [0, 1, 2]) {
  const got = c => { const p = new Progress(new Store({ [KEY]: JSON.stringify({ ...normalize({}), map: mapKey, cargo: c, base: { ...ZERO, saw: s } }) })), a = p.credits; p.reach(PAYS[mapKey].cp.length, true, c); return p.credits - a; };
  check(got('none') === trip(mapKey) && ['light', 'heavy'].every(c => got(c) - got('none') === cargoBonus(PAYS[mapKey], c, s)), `${mapKey}, Sägewerk ${s}: Auszahlung am Ziel stimmt`, `heavy ${got('heavy')} Cr`);
}

console.log('Alte Spielstände');
{
  const old = '{"v":1,"credits":3120,"car":"fourby","cars":{"starter":{"own":{"tyre":2,"lift":1,"drive":2,"low":1},"fit":{"tyre":1,"lift":1,"drive":0,"low":1}},"fourby":{"own":{"tyre":1,"lift":1,"drive":0,"low":0},"fit":{"tyre":1,"lift":0,"drive":0,"low":0}}},"shared":{"own":{"air":2,"winch":1},"fit":{"air":1,"winch":1}},"cargo":"heavy","paid":[1,1,0,0,0,0,0],"best":7,"goals":14,"map":"taiga","maps":{"taiga":{"paid":[1,0,0,0,0,0],"best":3,"goals":2}}}';
  const st = new Store({ [KEY]: old }), p = new Progress(st); check(JSON.stringify(p.data) === old && !p.notice && !(KEY + '.defekt' in st.o), 'Stand von vor dem Hof bleibt Zeichen für Zeichen gleich'); check(keys.every(k => p.base[k] === 0) && p.startHome === true, 'der Hof steht dabei auf Stufe 0, Start auf dem Hof ist an');
  p.setCargo('light'); check(!st.o[KEY].includes('"base"'), 'ohne Kauf kommt kein neues Feld dazu'); check(p.build('saw', 1) && JSON.stringify({ ...JSON.parse(st.o[KEY]), base: undefined, credits: 3120, cargo: 'heavy' }) === old, 'nach dem Bau ist alles andere unverändert');
  p.startHome = false; check(new Progress(st).startHome === false && !st.o[KEY].includes('hofstart'), '„Auf dem Hof starten“ steht neben dem Spielstand'); for (const bad of [null, 5, 'x', [], { saw: 99, shop: -3, place: '2', wash: 1.9 }]) { const b = new Progress(new Store({ [KEY]: JSON.stringify({ ...JSON.parse(old), base: bad }) })); if (!(b.credits === 3120 && keys.every(k => Number.isInteger(b.base[k]) && b.base[k] >= 0 && b.base[k] <= top[k]))) check(false, 'Unsinn im Hof', JSON.stringify(bad)); } check(true, 'Unsinn im Hof wird einzeln ersetzt');
}

console.log('Sichtbarer Ausbau');
check(!(HOME in MAPS) && !(HOME in PAYS), 'der Hof steht nicht in der Streckenwahl');
const any = new Proxy(function () {}, { get: (_, p) => p === Symbol.toPrimitive ? () => 1 : any, apply: () => any, construct: () => any, set: () => true }); globalThis.document = any;
for (const k of keys) {
  const seen = BASE[k].stages.map((_, n) => { const g = kit(), c = {}, count = name => l => { c[name] = (c[name] || 0) + (l?.length ?? 1); }, add = { logs: count('logs'), boards: count('boards'), curbs: count('curbs'), stones: count('stones'), pool: count('pool') }; yard.base = { ...ZERO, [k]: n }; if (k === 'shop') STAGES[k][n](g, any, any); else STAGES[k][n](g, add); return { sum: Object.values(g).reduce((a, b) => a + b.pos.length / 9, 0) + Object.values(c).reduce((a, b) => a + b, 0) }; });
  check(STAGES[k].length === BASE[k].stages.length && seen.every((s, n) => !n || s.sum > seen[n - 1].sum * 1.2), `${BASE[k].name}: jede Stufe baut sichtbar mehr`, seen.map(s => Math.round(s.sum)).join(' → '));
}

console.log('Stellplätze und Platz zum Rangieren');
const setBase = (b, car) => { yard.base = { ...b }; yard.car = car; useMap(HOME); return new MudField(map.tiles); };
for (const [name, base] of [['Stufe 0', ZERO], ['Vollausbau', top]]) {
  let worst = 0, tilt = 0; const mud = setBase(base, 'starter'), obst = map.obstacles();
  for (const key in CARS) { const v = new Vehicle(mud, [], []); v.setCar(key, FULL[key]); const b = BAYS[key]; v.place(b.x, b.z, b.yaw); for (let n = 0; n < 420; n++) v.step(STEP); worst = Math.max(worst, Math.hypot(v.p[0] - b.x, v.p[2] - b.z), v.speed); tilt = Math.max(tilt, 1 - (1 - 2 * (v.q[0] ** 2 + v.q[2] ** 2))); const [w, l] = CARS[key].size; for (const u of [-l / 2, 0, l / 2]) { const p = spot(b, 0, u); for (const o of obst) if (Math.hypot(o.x - p.x, o.z - p.z) < o.r + w / 2) check(false, `${name}: ${key} steht in „${o.kind}“`); } }
  check(worst < 0.12 && tilt < 0.02, name + ': alle Autos stehen ruhig auf ihrem Platz', `Versatz ${(worst * 100).toFixed(1)} cm, Matsch ${mud.tiles.length} Kacheln`);
}
{
  const bays = [...Object.entries(BAYS).map(([k, b]) => [b.x, CARS[k].size[0]]), [TRAILER_BAY.x, 1.9]].sort((a, b) => a[0] - b[0]); let gap = 9; for (let n = 1; n < bays.length; n++) gap = Math.min(gap, bays[n][0] - bays[n - 1][0] - (bays[n][1] + bays[n - 1][1]) / 2); check(gap > 0.8, 'zwischen den Autos bleibt Platz', `${gap.toFixed(2)} m`);
  setBase(top, 'fourby'); const obst = map.obstacles(), free = (o, r) => obst.every(q => Math.hypot(q.x - o.x, q.z - o.z) > r + q.r); check(free(UNLOAD, UNLOAD.r) && free({ x: WASH.x, z: WASH.z }, 1.3), 'Abladefläche und Waschplatz sind frei'); check(Math.hypot(BOARD.x - UNLOAD.x, BOARD.z - UNLOAD.z) > 6 && BOARD.z < GATE.z, 'Tafel steht am Weg zum Tor');
}
for (const [name, base] of [['Stufe 0', ZERO], ['Vollausbau', top]]) for (const key in CARS) {
  // Vom Platz unterhalb der Stellplätze durchs Tor: Es muss mit jedem Auto ohne Berührung gehen
  const mud = setBase(base, key), v = new Vehicle(mud, map.obstacles(), []), trip = new map.Trip(); v.setCar(key, FULL[key]); v.place(-8.4, -4, 0); v.low = true; let out = 0, bump = 0, t = 0;
  for (; t < 60 && !out; t += STEP) { const aim = Math.atan2(GATE.x - v.p[0], v.p[2] + 6 - v.p[2]) - v.yaw(); v.input.steer = aim > 0.04 ? 1 : aim < -0.04 ? -1 : 0; v.input.gas = 0.5; v.step(STEP); bump = Math.max(bump, v.hit); if (trip.update(v.p[0], v.p[2]) === 'gate') out = t; }
  check(out > 0 && bump === 0, `${name}, ${key}: fährt frei durchs Tor`, `${out.toFixed(1)} s`);
}
{
  let ok = true, far = 0; for (const key in CARS) for (let n = 0; n < 5; n++) { const mud = setBase(ZERO, key), v = new Vehicle(mud, map.obstacles(), []); v.setCar(key); v.place(0, -8, n * 1.3); for (let k = 0; k < 240 * 14; k++) { v.input.gas = 1; v.input.steer = Math.sin(k / 700 + n); v.step(STEP); } if (!v.p.every(Number.isFinite)) ok = false; far = Math.max(far, Math.abs(v.p[0]), Math.abs(v.p[2])); }
  check(ok && far < 34, 'mit Vollgas kommt niemand vom Hof weg', `höchstens ${far.toFixed(0)} m von der Mitte`);
}

console.log('Einbindung');
const src = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8'), sw = src('sw.js'), html = src('index.html');
check(['hub', 'yard', 'yardlook'].every(n => sw.includes(`./js/${n}.js`)), 'neue Dateien stehen im Service Worker'); check([...src('js/hub.js').matchAll(/\$\('(\w+)'\)/g)].every(m => html.includes(`id="${m[1]}"`)), 'jedes angesprochene Element gibt es in index.html'); check(!/three|document|window/i.test(src('js/yard.js').replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '')), 'yard.js kommt ohne DOM und Three.js aus');
useMap('forst'); console.log(failed ? `\n${failed} Fehler` : '\nAlles in Ordnung'); process.exit(failed ? 1 : 0);
