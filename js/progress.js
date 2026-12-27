/* =====================================================================
   Fortschritt – ohne Three.js und ohne DOM: Credits, gekaufte und eingebaute
   Teile, Fahrzeuge, gewählte Ladung, erreichte Checkpoints, Speicherstand, Text-Backup, Sandbox.
   Preise und Stufen stehen in config.js (SHOP, SHARED, PAY).
   ===================================================================== */
import { SHOP, SHARED, CAR_PARTS, SHARED_PARTS, FULL, PAY, CARGO } from './config.js';

const KEY = 'schlammkriecher.stand', BAK = KEY + '.vorher', BROKEN = KEY + '.defekt';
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
   Neue Felder brauchen deshalb keine neue VERSION: Stände von früher bekommen einfach den Anfangswert (cargo: ohne Anhänger). */
export function normalize(raw) {
  const r = obj(raw), cars = {};
  for (const key in SHOP) cars[key] = key === 'starter' || obj(r.cars)[key] ? garageSlot(obj(r.cars)[key], key, CAR_PARTS) : null;
  return {
    v: VERSION, credits: int(r.credits, 0, MAX_CREDITS, PAY.start), car: typeof r.car === 'string' && Object.hasOwn(cars, r.car) && cars[r.car] ? r.car : 'starter',
    cars, shared: garageSlot(r.shared, 'starter', SHARED_PARTS),
    cargo: typeof r.cargo === 'string' && Object.hasOwn(CARGO, r.cargo) ? r.cargo : 'none',
    paid: PAY.cp.map((_, n) => int(obj(r.paid)[n], 0, 1, 0)),               // seit der letzten Ankunft schon voll bezahlt
    best: int(r.best, 0, PAY.cp.length, 0), goals: int(r.goals, 0, MAX_CREDITS, 0)   // weitester Checkpoint (Anzahl), Ankünfte
  };
}
function parse(text) {
  try { const r = JSON.parse(text); return r && typeof r === 'object' && Number.isFinite(r.v) && r.v >= 1 && r.cars && typeof r.cars === 'object' ? normalize(r) : null; }
  catch (_) { return null; }
}
/* Prüfsumme, damit abgeschnittene oder vertippte Backups auffallen */
function sum(s) { let h = 2166136261; for (let n = 0; n < s.length; n++) h = Math.imul(h ^ s.charCodeAt(n), 16777619); return (h >>> 0).toString(36); }

/* Alles gekauft: Starter in Serie, 4x4 voll ausgebaut, jede Stufe frei einbaubar */
function sandboxState() {
  const s = normalize({ cars: { fourby: {} } }), max = (slot, key, fit) => { for (const p in slot.own) { slot.own[p] = stages(key, p).length - 1; slot.fit[p] = fit[p]; } };
  for (const key in SHOP) max(s.cars[key], key, FULL[key]);
  max(s.shared, 'starter', FULL.starter); return s;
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
  loadout() { return { ...this.now.cars[this.car].fit, ...this.now.shared.fit }; }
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

  /* Ladung ab dem nächsten Start, alle frei wählbar. Ob der Anhänger gerade dranhängt, weiß nur das Auto (car.trailer.on). */
  get cargo() { return this.now.cargo; }
  setCargo(key) { if (!Object.hasOwn(CARGO, key)) return false; this.now.cargo = key; this.commit(); return true; }

  /* ---------- Verdienst ---------- */
  newRun() { this.cp = 0; this.earned = 0; }
  /* count = Anzahl erreichter Checkpoints dieser Fahrt, goal = an der Hütte, cargo = dort noch angekuppelte Ladung. Liefert die Gutschrift. */
  reach(count, goal, cargo = 'none') {
    if (this.sandbox) return 0;
    const d = this.data; let got = 0;
    for (; this.cp < count; this.cp++) { got += Math.round(PAY.cp[this.cp] * (d.paid[this.cp] ? PAY.again : 1)); d.paid[this.cp] = 1; }
    d.best = Math.max(d.best, count);
    if (goal) { got += PAY.goal + CARGO[cargo].bonus; d.goals++; d.paid.fill(0); }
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
