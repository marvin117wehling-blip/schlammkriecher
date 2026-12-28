/* Prüfung von Garage, Speicherstand und Wirkung der Teile ohne Browser:  node tests/garage.mjs */
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual as same } from 'node:util';
import { CARS, WINCH, SHOP, SHARED, CAR_PARTS, FULL, PAY, PAYS, CARGO, cargoBonus, G, buildSpec, buildWinch } from '../js/config.js';
import { Progress, normalize, stages } from '../js/progress.js';
import { MudField } from '../js/mudpatch.js';
import { Vehicle } from '../js/physics.js';
import { createAnchors, anchorObstacles } from '../js/world.js';
import * as T from '../js/track.js';

const STEP = 1 / 240;
let failed = 0;
const check = (ok, name, info = '') => { if (!ok) failed++; console.log(`${ok ? '  ok  ' : 'FEHLER'} ${name}${info ? '  – ' + info : ''}`); };
class Store { constructor(o = {}) { this.o = o; } getItem(k) { return this.o[k] ?? null; } setItem(k, v) { this.o[k] = String(v); } removeItem(k) { delete this.o[k]; } }
const KEY = 'schlammkriecher.stand', NEW = { tyre: 0, lift: 0, drive: 0, low: 0, air: 0, winch: 0 };

console.log('Grundwerte');
const part = (o, ref) => Object.keys(ref).every(k => same(o[k], ref[k]));
check(part(buildSpec('starter'), CARS.starter) && part(buildSpec('starter', { ...NEW, air: 2 }), CARS.starter), 'Starter ab Werk entspricht CARS.starter');
check(part(buildSpec('fourby'), CARS.fourby) && part(buildSpec('fourby', FULL.fourby), CARS.fourby), '4x4 im Vollausbau entspricht CARS.fourby');
check(part(buildSpec('ural'), CARS.ural) && part(buildSpec('ural', FULL.ural), CARS.ural), '6x6 im Vollausbau entspricht CARS.ural');
check(same(buildWinch(), WINCH) && same(buildWinch({ winch: 1 }), WINCH), 'verstärkte Winde entspricht WINCH');
check(PAY.cp.length === T.CHECKPOINTS.length, 'jeder Checkpoint hat eine Belohnung');
for (const key in SHOP) check([...CAR_PARTS.map(p => SHOP[key][p]), ...Object.values(SHARED)].every(l => !l[0].price && l.slice(1).every(s => s.price > 0)), `${key}: Stufe 0 ist gratis, alle anderen haben einen Preis`);
const rise = Math.round((buildSpec('starter', { ...NEW, lift: 1 }).clear - CARS.starter.clear) * 100), rise4 = Math.round((CARS.fourby.clear - buildSpec('fourby', NEW).clear) * 100);
check(SHOP.starter.lift[1].info.includes(`+${rise} cm Bodenfreiheit`) && SHOP.fourby.lift[1].info.includes(`+${rise4} cm Bodenfreiheit`), 'Text der Höherlegung stimmt mit der Physik überein');
check(SHARED.winch.every((s, n) => s.info.includes(`${buildWinch({ winch: n }).range} m Reichweite`)), 'Text der Winden stimmt mit der Physik überein');

check(SHOP.starter && Object.keys(SHOP).length === 3 && !('base' in normalize({})), 'ein neuer Spielstand enthält noch keinen Hof-Ausbau');

console.log('Neues Spiel, Verdienst, Kauf');
const store = new Store(); let p = new Progress(store);
check(p.car === 'starter' && p.credits === PAY.start && same(p.loadout(), NEW) && !p.data.cars.fourby && !p.notice, 'Neustart: Starter ab Werk, Start-Winde, kein 4x4', `${p.credits} Cr`);
check(!p.buy('tyre', 1) && !p.buyCar('fourby') && !p.fit('tyre', 1) && !p.useCar('fourby') && p.credits === PAY.start, 'ohne Credits kein Kauf, Ungekauftes nicht einbaubar');
const cps = PAY.cp.reduce((a, b) => a + b), full = cps + PAY.goal;
check(p.reach(1) === PAY.cp[0] && p.reach(1) === 0, 'Checkpoint zahlt einmal je Fahrt');
p.newRun(); check(p.reach(1) === Math.round(PAY.cp[0] * PAY.again) && p.reach(2) === PAY.cp[1], 'abgebrochene Fahrt: schon Bezahltes reduziert, Neues voll');
p = new Progress(store); check(p.reach(1) === Math.round(PAY.cp[0] * PAY.again), 'Neuladen umgeht die Reduzierung nicht');
let c = p.credits; p.reach(PAY.cp.length, true); p.newRun(); c = p.credits;
p.reach(PAY.cp.length, true); check(p.credits - c === full && p.earned === full && p.data.goals === 2, 'nach einer Ankunft zählt wieder alles voll', `${cps} + ${PAY.goal} = ${full} Cr je Fahrt`);
const at = SHOP.starter.tyre[1].price; c = p.credits;
check(!p.buy('tyre', 2) && p.buy('tyre', 1) && p.credits === c - at && p.fitted('tyre') === 1 && !p.buy('tyre', 1), 'Kauf der Reihe nach, zieht genau einmal den Preis ab');
check(p.fit('tyre', 0) && p.owned('tyre') === 1 && p.fitted('tyre') === 0 && p.fit('tyre', 1), 'Zurückbauen und wieder einbauen kostet nichts');
let runs = 0; for (; p.credits < SHOP.fourby.price; runs++) { p.newRun(); p.reach(PAY.cp.length, true); }
check(p.buyCar('fourby') && p.car === 'fourby' && p.fitted('tyre') === 0, '4x4 gekauft, ab Werk ausgestattet'); check(p.useCar('starter') && p.fitted('tyre') === 1, 'jedes Auto behält seine eigenen Teile');
const trips = Math.ceil(SHOP.fourby.price / full), all = Object.keys(SHOP).reduce((a, k) => a + SHOP[k].price + CAR_PARTS.reduce((b, q) => b + SHOP[k][q].reduce((d, s) => d + (s.price || 0), 0), 0), 0) + Object.values(SHARED).flat().reduce((d, s) => d + (s.price || 0), 0);
check(trips >= 3 && trips <= 5, 'Sparziel 4x4 nach wenigen Fahrten', `${trips} Fahrten, alles zusammen ${all} Cr oder ${Math.ceil(all / full)} Fahrten`);

console.log('Ladung');
check(CARGO.none.bonus === 0 && !CARGO.none.mass && CARGO.light.bonus > 0 && CARGO.heavy.bonus > CARGO.light.bonus && CARGO.heavy.mass > CARGO.light.mass, 'mehr Holz, mehr Bonus', Object.values(CARGO).map(o => `${o.label} ${o.mass || 0} kg +${o.bonus} Cr`).join(', '));
{
  const st = new Store(), g = new Progress(st); check(g.cargo === 'none' && g.setCargo('heavy') && g.cargo === 'heavy' && !g.setCargo('gold') && !g.setCargo('toString') && new Progress(st).cargo === 'heavy', 'frei wählbar, bleibt gespeichert, Unbekanntes wird abgelehnt');
  for (const key of ['light', 'heavy']) { g.newRun(); const a = g.credits, b = g.reach(1, false, key), c2 = g.reach(PAY.cp.length, true, key); g.newRun(); const plain = g.reach(1, false) + g.reach(PAY.cp.length, true); check(b <= PAY.cp[0] && b + c2 - plain === CARGO[key].bonus && g.credits - a === b + c2 + plain, `${CARGO[key].label}: Bonus genau einmal und erst an der Hütte`, `+${b + c2 - plain} Cr`); }
  g.setSandbox(true); check(g.cargo === 'none' && g.setCargo('light') && g.reach(PAY.cp.length, true, 'light') === 0, 'Sandbox: eigene Ladung, kein Bonus'); g.setSandbox(false); check(g.cargo === 'heavy', 'Sandbox aus: gewählte Ladung ist wieder da');
  // Stand von vor dem Anhänger, wörtlich so gespeichert
  const old = '{"v":1,"credits":2345,"car":"fourby","cars":{"starter":{"own":{"tyre":2,"lift":1,"drive":0,"low":1},"fit":{"tyre":1,"lift":1,"drive":0,"low":1}},"fourby":{"own":{"tyre":1,"lift":0,"drive":0,"low":0},"fit":{"tyre":1,"lift":0,"drive":0,"low":0}}},"shared":{"own":{"air":1,"winch":1},"fit":{"air":1,"winch":0}},"paid":[1,1,1,0,0,0,0],"best":5,"goals":4}';
  const om = new Store({ [KEY]: old }), m = new Progress(om), { cargo, map, maps, ...rest } = m.data; check(cargo === 'none' && map === 'forst' && same(maps, { taiga: { paid: [0, 0, 0, 0, 0, 0], best: 0, goals: 0 } }) && same(rest, JSON.parse(old)) && !m.notice && !(KEY + '.defekt' in om.o), 'alter Spielstand ohne Ladung: Credits, Teile und Fortschritt unverändert, Ladung leer', `${m.credits} Cr`);
  m.setCargo('light'); const back = new Progress(new Store()); check(back.importText(m.exportText()) && back.cargo === 'light' && back.credits === 2345, 'Text-Backup nimmt die Ladung mit'); check(['x', 7, null, {}, '__proto__'].every(v => normalize({ ...JSON.parse(old), cargo: v }).cargo === 'none' && normalize({ ...JSON.parse(old), cargo: v }).credits === 2345), 'unsinnige Ladung wird leer, der Rest bleibt');
}

console.log('Karten');
{
  // Stand der Fassung mit Anhänger, aber noch ohne Karten
  const old = '{"v":1,"credits":812,"car":"fourby","cars":{"starter":{"own":{"tyre":2,"lift":1,"drive":2,"low":1},"fit":{"tyre":2,"lift":1,"drive":1,"low":1}},"fourby":{"own":{"tyre":1,"lift":1,"drive":0,"low":0},"fit":{"tyre":1,"lift":0,"drive":0,"low":0}}},"shared":{"own":{"air":2,"winch":1},"fit":{"air":1,"winch":1}},"cargo":"heavy","paid":[1,1,0,0,0,0,0],"best":7,"goals":9}';
  const st = new Store({ [KEY]: old }), m = new Progress(st), { map, maps, ...rest } = m.data; check(map === 'forst' && maps.taiga.goals === 0 && same(rest, JSON.parse(old)) && !m.notice && !(KEY + '.defekt' in st.o), 'alter Spielstand mit Ladung: alles unverändert, Karte Forstweg');
  const T2 = PAYS.taiga, full2 = T2.cp.reduce((a, b) => a + b) + T2.goal; check(full2 >= 380 && full2 <= 450 && cps + PAY.goal === 250, 'volle Fahrt: Taiga zahlt mehr, der Forstweg wie bisher', `${full2} Cr gegen 250 Cr`);
  check(m.setMap('taiga') && !m.setMap('mond') && !m.setMap('toString') && new Progress(st).map === 'taiga', 'Karte bleibt gespeichert, Unbekanntes wird abgelehnt');
  m.newRun(); const c0 = m.credits; m.reach(T2.cp.length, true, 'heavy'); check(m.credits - c0 === full2 + cargoBonus(T2, 'heavy') && cargoBonus(T2, 'heavy') > CARGO.heavy.bonus && cargoBonus(PAY, 'heavy') === CARGO.heavy.bonus, 'Taiga zahlt nach eigener Liste, Holz-Bonus höher', `+${cargoBonus(T2, 'light')} und +${cargoBonus(T2, 'heavy')} Cr`);
  check(m.data.maps.taiga.goals === 1 && m.data.maps.taiga.best === T2.cp.length && m.data.goals === 9 && same(m.data.paid, [1, 1, 0, 0, 0, 0, 0]), 'Ankünfte und bezahlte Checkpoints je Karte getrennt');
  m.newRun(); m.reach(2); m.newRun(); check(m.reach(1) === Math.round(T2.cp[0] * T2.again) && m.data.paid[2] === 0, 'Reduzierung gilt nur auf der befahrenen Karte');
  const back = new Progress(new Store()); check(back.importText(m.exportText()) && back.map === 'taiga' && back.data.maps.taiga.goals === 1 && back.data.goals === 9, 'Text-Backup nimmt Karte und Fahrten mit');
  check(['x', 3, null, '__proto__', 'constructor'].every(v => normalize({ map: v }).map === 'forst') && normalize({ maps: { taiga: { paid: 'x', best: 99, goals: -1 } } }).maps.taiga.best === T2.cp.length && same(normalize({ maps: 5 }), normalize({})), 'unsinnige Karten werden zum Anfangswert');
  m.setSandbox(true); check(m.map === 'taiga' && m.reach(3, true) === 0 && m.setMap('forst'), 'Sandbox: Karte frei wählbar, ohne Verdienst'); m.setSandbox(false); check(m.map === 'forst' && m.data.maps.taiga.goals === 1, 'Sandbox aus: Fahrten unberührt');
}

console.log('Dreiachser');
{
  const lkw = SHOP.ural, full2 = PAYS.taiga.cp.reduce((a, b) => a + b) + PAYS.taiga.goal, heavy = full2 + cargoBonus(PAYS.taiga, 'heavy'), extra = CAR_PARTS.reduce((b, q) => b + lkw[q].reduce((d, s) => d + (s.price || 0), 0), 0);
  check(lkw.price >= 2200 && lkw.price <= 2800 && lkw.price > SHOP.fourby.price * 2 && Math.ceil(lkw.price / heavy) >= 3 && Math.ceil(lkw.price / full) <= 12, 'Langzeitziel ohne endloses Fahren', `${lkw.price} Cr = ${Math.ceil(lkw.price / heavy)} Fahrten Taiga mit schwerem Holz oder ${Math.ceil(lkw.price / full)} leere Forstweg-Fahrten, Teile zusammen ${extra} Cr`);
  // Wörtliche Stände der Fassung ohne Dreiachser: Laden und Speichern ändert kein Zeichen
  const old = '{"v":1,"credits":3120,"car":"fourby","cars":{"starter":{"own":{"tyre":2,"lift":1,"drive":2,"low":1},"fit":{"tyre":1,"lift":1,"drive":0,"low":1}},"fourby":{"own":{"tyre":1,"lift":1,"drive":1,"low":0},"fit":{"tyre":1,"lift":0,"drive":1,"low":0}}},"shared":{"own":{"air":2,"winch":1},"fit":{"air":1,"winch":1}},"cargo":"heavy","map":"taiga","maps":{"taiga":{"paid":[1,1,0,0,0,0],"best":4,"goals":3}},"paid":[1,1,1,0,0,0,0],"best":7,"goals":12}';
  const st = new Store({ [KEY]: old }), m = new Progress(st); check(same(m.data, JSON.parse(old)) && !m.notice && !(KEY + '.defekt' in st.o) && !m.data.cars.ural && m.map === 'taiga' && m.cargo === 'heavy', 'alter Spielstand: Credits, Teile, Karte und Ladung unverändert, der LKW ist noch nicht gekauft');
  check(!m.useCar('ural') && m.buyCar('ural') && !m.buyCar('ural') && m.credits === 3120 - lkw.price && m.car === 'ural' && same(m.loadout(), { ...NEW, air: 1, winch: 1 }), 'Kauf zieht den Preis genau einmal ab, ab Werk ausgestattet, Kompressor und Winde gelten sofort', `${m.credits} Cr übrig`);
  check(m.buy('drive', 1) && !m.buy('tyre', 2) && m.fitted('drive') === 1 && !m.buy('low', 1), 'Teile der Reihe nach'); const re = new Progress(st); check(re.car === 'ural' && re.owned('drive') === 1 && same({ ...re.data.cars, ural: 0 }, { ...JSON.parse(old).cars, ural: 0 }), 'nach dem Neuladen noch da, die anderen Autos unberührt');
  const back = new Progress(new Store()); check(back.importText(re.exportText()) && same(back.data, re.data), 'Text-Backup nimmt den LKW mit'); re.setSandbox(true); check(re.useCar('ural') && same(re.loadout(), FULL.ural) && re.useCar('fourby') && same(re.loadout(), FULL.fourby), 'Sandbox: LKW voll ausgebaut'); re.setSandbox(false); check(re.car === 'ural' && re.fitted('drive') === 1 && re.credits === m.credits, 'Sandbox aus: eigener Stand wieder da');
  const first = new Progress(new Store()); first.setSandbox(true); check(first.useCar('ural') && first.useCar('starter') && first.setCargo('heavy'), 'Sandbox geht auch ohne eigenen LKW'); first.setSandbox(false); check(first.car === 'starter' && !first.data.cars.ural, 'danach gehört er einem nicht');
  const rise6 = Math.round((CARS.ural.clear - buildSpec('ural', NEW).clear) * 100); check(lkw.lift[1].info.includes(`+${rise6} cm Bodenfreiheit`) && lkw.lift[1].info.includes(`+${Math.round((CARS.ural.travel - buildSpec('ural', NEW).travel) * 100)} cm Federweg`), 'Text zum Blattfeder-Paket stimmt mit der Physik überein');
  check(normalize({ car: 'ural' }).car === 'starter' && normalize({ cars: { ural: { own: { drive: 9 }, fit: { drive: 5 } } }, car: 'ural' }).cars.ural.fit.drive === 2, 'nicht gekaufter LKW lässt sich nicht laden, unsinnige Stufen werden zurechtgerückt');
}

console.log('Speicherstand');
const snap = JSON.stringify(p.data); check(JSON.stringify(new Progress(store).data) === snap, 'Neuladen liefert denselben Stand');
const text = p.exportText(), other = new Progress(new Store());
check(other.importText(`  ${text.slice(0, 40)}\n${text.slice(40)} `) && JSON.stringify(other.data) === snap, 'Text-Backup kommt vollständig an, auch mit Umbrüchen', `${text.length} Zeichen`);
check(['', 'Hallo', text.slice(0, -9), text.replace(/.(?=:\w+$)/, 'x'), 'SCHLAMM1:e30=:0', null].every(t => !other.importText(t)) && JSON.stringify(other.data) === snap, 'kaputte Backups werden abgelehnt und ändern nichts');
store.o[KEY] = store.o[KEY].slice(0, 50); let q = new Progress(store); check(q.data.cars.fourby && q.notice, 'abgeschnittener Stand: der vorige gültige wird geladen', q.notice);
const one = new Store(); new Progress(one).reach(1); one.o[KEY] = 'x'; check(new Progress(one).credits === PAY.cp[0], 'auch der allererste Stand hat schon eine Reserve');
let bad = 0; for (const s of ['{', 'null', '[]', '42', '"x"', '{"v":1}', '{"v":1,"cars":5}']) { q = new Progress(new Store({ [KEY]: s })); if (q.credits !== PAY.start || q.car !== 'starter' || !q.notice) bad++; } check(!bad, 'unlesbarer Stand: neues Spiel mit Hinweis');
const odd = normalize({ v: 1, credits: -5, car: 'panzer', cars: { starter: { own: { tyre: 99, lift: 'x' }, fit: { tyre: 7 } }, fourby: null, panzer: {} }, shared: { own: { air: 1.7 }, fit: { air: 2 } }, paid: 'x', best: 1e9 });
check(odd.credits === 0 && odd.car === 'starter' && odd.cars.starter.own.tyre === 2 && odd.cars.starter.fit.tyre === 2 && odd.cars.starter.own.lift === 0 && odd.shared.fit.air === 1 && odd.best === 7 && !('panzer' in odd.cars), 'unsinnige Einzelwerte werden zurechtgerückt');
check(normalize({ car: '__proto__' }).car === 'starter' && normalize({ car: 'fourby' }).car === 'starter', 'nicht gekauftes Auto lässt sich nicht laden');
const dead = { getItem() { throw 1; }, setItem() { throw 1; }, removeItem() { throw 1; } }; q = new Progress(dead); q.reach(2); check(q.credits === PAY.cp[0] + PAY.cp[1] && !q.saved, 'gesperrter Speicher: Spiel läuft weiter und meldet es'); q.wipe(); new Progress(null).reach(1);
const before = store.o[KEY]; p.setSandbox(true); p.useCar('fourby');
check(same(p.loadout(), FULL.fourby) && p.fit('tyre', 0) && p.reach(3, true) === 0 && !p.buyCar('fourby') && store.o[KEY] === before && p.exportText() === text, 'Sandbox: voller 4x4, kein Verdienst, Spielstand unberührt');
p.setSandbox(false); check(JSON.stringify(p.data) === snap && p.car === 'starter', 'Sandbox aus: alter Stand ist wieder da');
p.save(); p.wipe(); check(!Object.keys(store.o).length && p.car === 'starter' && p.credits === PAY.start && same(new Progress(store).data, normalize({})), 'Zurücksetzen löscht alles');

console.log('Wirkung der Teile');
const anchors = createAnchors(T.ANCHORS), obstacles = [...T.trackObstacles(), ...anchorObstacles(anchors)];
/* Fährt die Hauptlinie ab z0 mit ruhigem Tempo und misst tiefstes Einsinken und stärkstes Aufsetzen */
function ride(key, z0, z1, over, max = 40) {
  const mud = new MudField(T.MUD_TILES), car = new Vehicle(mud, obstacles, anchors); car.setCar(key, { ...NEW, ...over }); car.place(T.pathX(z0), z0, T.pathYaw(z0));
  car.drive = car.spec.driveMax; car.low = car.spec.canLow; car.aired = car.spec.air > 0 ? 1 : 0; let sink = 0, belly = 0, clog = 0, n = 0;
  for (; n < max / STEP && car.p[2] < z1; n++) {
    const d = Math.atan2(T.pathX(car.p[2] + 3.2) - car.p[0], 3.2) - car.yaw(); car.input.steer = Math.max(-1, Math.min(1, d * 3)); car.input.gas = Math.max(0.06, Math.min(1, 0.25 + (2 - car.speed) * 0.5));
    car.step(STEP); if (n % 4 === 0) { mud.relax(STEP * 4); for (const t of mud.tiles) t.dirty = false; }
    sink = Math.max(sink, car.sink); belly = Math.max(belly, car.bellyLoad); clog = Math.max(clog, car.wheels[0].clog);
  }
  return { ok: car.p[2] >= z1, z: car.p[2], sink: sink * 100, belly, clog };
}
const cm = v => v.toFixed(1) + ' cm';
const air = [0, 1, 2].map(a => ride('starter', 44, 60, { air: a }).sink); check(air[0] > air[1] + 0.8 && air[1] > air[2] + 0.8, 'Reifendruck: jede Stufe sinkt in der Lehmpfütze weniger ein', air.map(cm).join(' → '));
const tyre = [0, 1, 2].map(t => ride('starter', 84, 110, { tyre: t })); check(tyre[0].z < tyre[1].z && tyre[1].z < tyre[2].z, 'Reifen: jede Stufe kommt in der tiefen Senke weiter', tyre.map(t => 'z=' + t.z.toFixed(1)).join(' → '));
const pit = [0, 1, 2].map(t => ride('starter', 44, 57, { tyre: t }).clog); check(pit[0] > pit[1] && pit[1] > pit[2], 'Reifen: gröberes Profil setzt sich langsamer zu', pit.map(v => Math.round(v * 100) + ' %').join(' → '));
const lift = [0, 1].map(l => ride('starter', 237, 262, { lift: l })); check(lift[1].belly < lift[0].belly * 0.8 && lift[1].z > lift[0].z, 'Höherlegung: sitzt im Hohlweg weniger auf und kommt weiter', lift.map(l => l.belly.toFixed(2)).join(' → '));
const still = (key, fit) => { const mud = new MudField([[0, 8]]), car = new Vehicle(mud, [], []); car.setCar(key, { ...NEW, ...fit }); car.place(0, 0, 0); for (let n = 0; n < 960; n++) car.step(STEP); return car; };
const h = [0, 1].map(l => { const k = still('starter', { lift: l }); return k.p[1] + k.pts[0].y - T.hardHeight(0, 0); }); check(Math.abs(h[1] - h[0] - 0.06) < 0.004, 'Höherlegung: Unterboden steht wirklich 6 cm höher', h.map(v => cm(v * 100)).join(' → '));
const top = [0, 1].map(l => { const k = still('starter', { low: l }); k.low = k.spec.canLow; k.input.gas = 0.3; for (let n = 0; n < 960; n++) k.step(STEP); return k.speed; }); check(top[1] < top[0] * 0.55 && top[1] > 0.2, 'Low-Range: gleiches Pedal kriecht deutlich langsamer', top.map(v => (v * 3.6).toFixed(1) + ' km/h').join(' → '));
const steep = [0, 1].map(d => ride('fourby', 308, 338.5, { drive: d })); check(!steep[0].ok && steep[1].ok, 'Sperren: 4x4 schafft damit das Steilstück auf der Hauptlinie', steep.map(s => 'z=' + s.z.toFixed(1)).join(' → '));
const built = ride('starter', 308, 338.5, { tyre: 2, lift: 1, drive: 2, low: 1, air: 2 }); check(built.ok, 'voll ausgebauter Starter schafft es auch');
const pulls = [0, 1].map(w => {
  const mud = new MudField([[0, 8]]), a = createAnchors([{ name: 'Test', x: 0, z: 14 }]), car = new Vehicle(mud, [], a); car.setCar('starter', { ...NEW, winch: w }); car.place(0, -3.5, 0); car.winch.scan(car); const near = !!car.winch.next;
  car.place(0, 0, 0); car.winch.scan(car); car.winch.attach(car, car.winch.next); car.step(STEP); car.input.winch = 1; let max = 0; for (let n = 0; n < 720; n++) { car.v.fill(0); car.step(STEP); max = Math.max(max, car.winch.tension); }
  return { near, max };
});
check(!pulls[0].near && pulls[1].near && Math.abs(pulls[1].max / (WINCH.pull * CARS.starter.mass * G) - 1) < 0.02 && pulls[0].max < pulls[1].max * 0.85, 'Winde: verstärkt reicht weiter und zieht stärker', pulls.map(v => Math.round(v.max) + ' N').join(' → '));
{ // Umbau an Ort und Stelle, auch im Schlamm und am Hang
  let worst = 0; for (const z of [0, 53, 97, 190, 255, 322]) { const mud = new MudField(T.MUD_TILES), car = new Vehicle(mud, obstacles, anchors); car.setCar('starter', NEW); car.place(T.pathX(z), z, T.pathYaw(z)); for (let n = 0; n < 480; n++) car.step(STEP);
    for (const [key, fit] of [['starter', { ...NEW, lift: 1 }], ['fourby', FULL.fourby], ['ural', FULL.ural], ['starter', NEW]]) { const x0 = car.p[0], z1 = car.p[2]; car.refit(key, fit); for (let n = 0; n < 480; n++) car.step(STEP); worst = Math.max(worst, Math.hypot(car.p[0] - x0, car.p[2] - z1), 1 - car.m[4]); if (!Number.isFinite(car.p[1])) worst = 99; } }
  check(worst < 0.4, 'Umbau mitten auf der Strecke: Auto bleibt ruhig stehen', `größter Versatz ${(worst * 100).toFixed(0)} cm`);
}
check(!/innerHTML|document|window/.test(readFileSync(new URL('../js/progress.js', import.meta.url), 'utf8')), 'progress.js kommt ohne DOM aus');
console.log(failed ? `\n${failed} Fehler` : '\nAlles in Ordnung'); process.exit(failed ? 1 : 0);
