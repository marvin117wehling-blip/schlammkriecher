/* =====================================================================
   Fortschritt – ohne Three.js und ohne DOM: Credits, gekaufte und eingebaute
   Teile, Fahrzeuge, Ausbau des Hofs, gewählte Ladung und Karte, erreichte Checkpoints je Karte, Speicherstand, Text-Backup, Sandbox.
   Preise und Stufen stehen in config.js (SHOP, SHARED, BASE, PAYS).
   ===================================================================== */
import { SHOP, SHARED, CAR_PARTS, SHARED_PARTS, FULL, PAY, PAYS, CARGO, BASE, cargoBonus, woodSale } from './config.js';

const KEY = 'schlammkriecher.stand', BAK = KEY + '.vorher', BROKEN = KEY + '.defekt', HOME = 'schlammkriecher.hofstart';
const VERSION = 1, MAX_CREDITS = 999999, HEAD = 'SCHLAMM1';

/* Ausbaustufen eines Teils: Fahrzeugteile hängen am Auto, Kompressor und Winde gelten für alle */
export const stages = (key, part) => SHARED[part] || SHOP[key][part];
const int = (v, lo, hi, def) => Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.floor(v))) : def;
const obj = v => v && typeof v === 'object' ? v : {};

/* own = höchste gekaufte Stufe, fit = eingebaute Stufe. Baut immer ein frisches, gültiges Objekt. */
function garageSlot(raw, key, parts) {
  const own = {}, fit = {}, r = obj(raw), o = obj(r.own), f = obj(r.fit);
  for (const p of parts) { own[p] = int(o[p], 0, stages(key, p).length - 1, 0); fit[p] = int(f[p], 0, own[p], own[p]); }
  return { own, fit };
}
/* Prüft jeden Wert einzeln: Unsinn wird durch den Anfangswert ersetzt, Unbekanntes fällt weg. {} ergibt ein neues Spiel.
   Neue Felder brauchen deshalb keine neue VERSION: Stände von früher bekommen einfach den Anfangswert (cargo: ohne Anhänger,
   map: Forstweg). paid, best und goals gehören seit jeher zum Forstweg und bleiben, wo sie sind. Weitere Karten stehen in maps. */
const record = (raw, pay) => ({
  paid: pay.cp.map((_, n) => int(obj(obj(raw).paid)[n], 0, 1, 0)),         // seit der letzten Ankunft schon voll bezahlt
  best: int(obj(raw).best, 0, pay.cp.length, 0), goals: int(obj(raw).goals, 0, MAX_CREDITS, 0)   // weitester Checkpoint (Anzahl), Ankünfte
});
/* Ausbau des Hofs. Vor dem ersten Kauf steht nichts davon im Spielstand (wie bei den späteren Fahrzeugen), alles beginnt auf Stufe 0 */
const baseSlot = raw => Object.fromEntries(Object.keys(BASE).map(k => [k, int(obj(raw)[k], 0, BASE[k].stages.length - 1, 0)]));
/* Eigenes Holz: gefällte Bäume, verkaufte Stämme und Fuhren, Stämme auf dem Hof. Steht erst nach dem ersten Baum im Spielstand */
const WOOD = ['trees', 'logs', 'loads', 'stock'], woodSlot = raw => Object.fromEntries(WOOD.map(k => [k, int(obj(raw)[k], 0, MAX_CREDITS, 0)])), some = o => Object.values(o).some(n => n > 0);
const isCargo = key => key === 'empty' || Object.hasOwn(CARGO, key);
const NO_WOOD = Object.freeze(woodSlot(null));
const NO_BASE = Object.freeze(baseSlot(null));
export function normalize(raw) {
  const r = obj(raw), cars = {}, base = baseSlot(r.base), wood = woodSlot(r.wood);
  for (const key in SHOP) {
    if (key === 'starter' || obj(r.cars)[key]) cars[key] = garageSlot(obj(r.cars)[key], key, CAR_PARTS);
    else if (key === 'fourby') cars[key] = null;             // spätere Fahrzeuge stehen erst nach dem Kauf im Spielstand, ältere Stände bleiben dadurch unverändert
  }
  return {
    v: VERSION, credits: int(r.credits, 0, MAX_CREDITS, PAY.start), car: typeof r.car === 'string' && Object.hasOwn(cars, r.car) && cars[r.car] ? r.car : 'starter',
    cars, shared: garageSlot(r.shared, 'starter', SHARED_PARTS),
    cargo: typeof r.cargo === 'string' && isCargo(r.cargo) ? r.cargo : 'none',
    ...record(r, PAY),
    map: typeof r.map === 'string' && Object.hasOwn(PAYS, r.map) ? r.map : 'forst',
    maps: Object.fromEntries(Object.keys(PAYS).filter(k => k !== 'forst').map(k => [k, record(obj(r.maps)[k], PAYS[k])])),
    ...(some(base) ? { base } : {}), ...(some(wood) ? { wood } : {})
  };
}
function parse(text) {
  try { const r = JSON.parse(text); return r && typeof r === 'object' && Number.isFinite(r.v) && r.v >= 1 && r.cars && typeof r.cars === 'object' ? normalize(r) : null; }
  catch (_) { return null; }
}
/* Prüfsumme, damit abgeschnittene oder vertippte Backups auffallen */
function sum(s) { let h = 2166136261; for (let n = 0; n < s.length; n++) h = Math.imul(h ^ s.charCodeAt(n), 16777619); return (h >>> 0).toString(36); }

/* Alles gekauft: Starter in Serie, 4x4 und 6x6 voll ausgebaut, jede Stufe frei einbaubar, der Hof fertig */
function sandboxState() {
  const s = normalize({ cars: Object.fromEntries(Object.keys(SHOP).map(k => [k, {}])) }), max = (slot, key, fit) => { for (const p in slot.own) { slot.own[p] = stages(key, p).length - 1; slot.fit[p] = fit[p]; } };
  for (const key in SHOP) max(s.cars[key], key, FULL[key]);
  max(s.shared, 'starter', FULL.starter); s.base = Object.fromEntries(Object.keys(BASE).map(k => [k, BASE[k].stages.length - 1])); return s;
}

export class Progress {
  /* store: localStorage oder etwas mit getItem, setItem, removeItem. Fehlt es, bleibt alles nur im Arbeitsspeicher. */
  constructor(store) { this.store = store || null; this.saved = !!store; this.notice = ''; this.box = null; this.data = this.load(); this.newRun(); }
  load() {
    let main = null, bak = null;
    try { main = this.store?.getItem(KEY) ?? null; bak = this.store?.getItem(BAK) ?? null; } catch (_) { this.saved = false; }
    const a = main && parse(main); if (a) return a;
    const b = bak && parse(bak);
    if (main) {
      try { this.store.setItem(BROKEN, main); } catch (_) { /* nur zur Fehlersuche */ }
      this.notice = b ? 'Spielstand war beschädigt, der vorige wurde geladen.' : 'Spielstand war beschädigt, neues Spiel gestartet.';
    }
    return b || normalize({});
  }
  /* Der letzte gültige Stand bleibt als Reserve liegen */
  save() {
    if (!this.store) return;
    try {
      const old = this.store.getItem(KEY), now = JSON.stringify(this.data);
      if (old !== now) this.store.setItem(BAK, old && parse(old) ? old : now);
      this.store.setItem(KEY, now); this.saved = true;
    } catch (_) { this.saved = false; }
  }

  /* ---------- Sandbox: eigener Stand nur im Arbeitsspeicher, der echte bleibt unberührt ---------- */
  get sandbox() { return this.box !== null; }
  setSandbox(on) { this.box = on ? sandboxState() : null; this.newRun(); }
  get now() { return this.box || this.data; }
  commit() { if (!this.box) this.save(); }

  /* ---------- Garage ---------- */
  get credits() { return this.data.credits; }
  get car() { return this.now.car; }
  slot(part, key = this.car) { return SHARED[part] ? this.now.shared : this.now.cars[key]; }
  owned(part) { return this.slot(part).own[part]; }
  fitted(part) { return this.slot(part).fit[part]; }
  /* Eingebaute Stufen für Vehicle.setCar() */
  loadout(key = this.car) { return { ...this.now.cars[key].fit, ...this.now.shared.fit }; }
  pay(price) { if (this.sandbox || this.data.credits < price) return false; this.data.credits -= price; return true; }
  /* Nächste Stufe kaufen und gleich einbauen */
  buy(part, level) {
    const list = stages(this.car, part), s = this.slot(part);
    if (level !== s.own[part] + 1 || !list[level] || !this.pay(list[level].price)) return false;
    s.own[part] = s.fit[part] = level; this.commit(); return true;
  }
  fit(part, level) {
    const s = this.slot(part); if (!(level >= 0 && level <= s.own[part])) return false;
    s.fit[part] = level; this.commit(); return true;
  }
  buyCar(key) {
    if (this.now.cars[key] || !this.pay(SHOP[key].price)) return false;
    this.data.cars[key] = garageSlot(null, key, CAR_PARTS); this.data.car = key; this.commit(); return true;
  }
  useCar(key) { if (!this.now.cars[key]) return false; this.now.car = key; this.commit(); return true; }

  /* ---------- Eigener Hof ---------- */
  /* Stufen aller Bauten { place, shop, saw, wash } */
  get base() { return this.now.base || NO_BASE; }
  /* Baut die nächste Stufe. Jede nur einmal und der Reihe nach. */
  build(key, level) {
    const list = Object.hasOwn(BASE, key) ? BASE[key].stages : null, s = this.base; if (!list || level !== s[key] + 1 || !list[level] || !this.pay(list[level].price)) return false;
    this.data.base = { ...s, [key]: level }; this.commit(); return true;
  }
  /* Holz-Bonus samt Sägewerk */
  bonus(cargo, pay = this.rates) { return cargoBonus(pay, cargo, this.base.saw); }
  /* Beim Öffnen des Spiels auf dem Hof beginnen. Eine Einstellung des Geräts wie der Ton, deshalb nicht im Spielstand */
  get startHome() { try { return this.store?.getItem(HOME) !== 'aus'; } catch (_) { return true; } }
  set startHome(on) { try { this.store?.setItem(HOME, on ? 'an' : 'aus'); } catch (_) { /* gilt dann nur für heute */ } }

  /* Ladung ab dem nächsten Start, alle frei wählbar. Ob der Anhänger gerade dranhängt, weiß nur das Auto (car.trailer.on). */
  get cargo() { return this.now.cargo; }
  setCargo(key) { if (!isCargo(key)) return false; this.now.cargo = key; this.commit(); return true; }

  /* ---------- Eigenes Holz ---------- */
  /* { trees, logs, loads, stock }: gefällte Bäume, verkaufte Stämme, verkaufte Fuhren, Stämme auf dem Hof */
  get wood() { return this.now.wood || NO_WOOD; }
  count(add) { const w = { ...this.wood }; for (const k in add) w[k] = int(w[k] + add[k], 0, MAX_CREDITS, 0); this.now.wood = w; this.commit(); }
  felled() { this.count({ trees: 1 }); }
  /* Stämme, die mit dem Auto auf den Hof kommen, liegen dort bis zum Verkauf */
  stock(n) { if (n > 0) this.count({ stock: n }); }
  /* Verkauft n frisch angelieferte Stämme. Liefert die Abrechnung aus woodSale(), in der Sandbox ohne Gutschrift */
  sell(n) {
    const s = woodSale(n, this.base.saw); if (!(n > 0)) return s;
    if (!this.sandbox) { this.data.credits = Math.min(MAX_CREDITS, this.data.credits + s.sum); this.earned += s.sum; } this.count({ logs: n, loads: 1 }); return s;
  }
  /* Verkauft alles, was auf dem Hof liegt, genau einmal */
  sellStock() { const n = this.wood.stock; if (!n) return null; this.now.wood = { ...this.wood, stock: 0 }; return this.sell(n); }

  /* Zuletzt gewählte Karte. Wie die Lautstärke eine Einstellung, deshalb gilt sie auch in der Sandbox und bleibt danach bestehen. */
  get map() { return this.data.map; }
  setMap(key) { if (!Object.hasOwn(PAYS, key)) return false; this.data.map = key; this.save(); return true; }
  /* Bezahlte Checkpoints, weitester Checkpoint und Ankünfte einer Karte */
  record(key = this.map) { return key === 'forst' ? this.data : this.data.maps[key]; }
  get rates() { return PAYS[this.map]; }

  /* ---------- Verdienst ---------- */
  newRun() { this.cp = 0; this.earned = 0; }
  /* count = Anzahl erreichter Checkpoints dieser Fahrt, goal = am Ziel, cargo = dort noch angekuppelte Ladung. Liefert die Gutschrift. */
  reach(count, goal, cargo = 'none') {
    if (this.sandbox) return 0;
    const d = this.data, r = this.record(), pay = this.rates; let got = 0;
    for (; this.cp < count; this.cp++) { got += Math.round(pay.cp[this.cp] * (r.paid[this.cp] ? pay.again : 1)); r.paid[this.cp] = 1; }
    r.best = Math.max(r.best, count);
    if (goal) { got += pay.goal + this.bonus(cargo, pay); r.goals++; r.paid.fill(0); }
    d.credits = Math.min(MAX_CREDITS, d.credits + got); this.earned += got; this.save();
    return got;
  }

  /* ---------- Text-Backup und Zurücksetzen (immer der echte Stand) ---------- */
  exportText() { const t = JSON.stringify(this.data); return `${HEAD}:${btoa(t)}:${sum(t)}`; }
  importText(text) {
    let t; const [head, body, check] = String(text).replace(/\s+/g, '').split(':');
    if (head !== HEAD || !body) return false;
    try { t = atob(body); } catch (_) { return false; }
    const d = sum(t) === check ? parse(t) : null; if (!d) return false;
    this.data = d; this.save(); this.newRun(); return true;
  }
  wipe() {
    this.data = normalize({}); this.box = null; this.newRun();
    try { for (const k of [KEY, BAK, BROKEN]) this.store?.removeItem(k); } catch (_) { this.saved = false; }
  }
}
