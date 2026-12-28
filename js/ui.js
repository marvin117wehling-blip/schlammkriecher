/* =====================================================================
   Touch-Steuerung, Kamera, HUD, Reset, Garage
   ===================================================================== */
import { SHOP, CAR_PARTS, SHARED_PARTS, PART_NAMES, PAYS, CARGO, LUMBER, cargoOf, buildSpec, clamp } from './config.js';
import { map, MAPS, HOME } from './maps.js';
import { stages } from './progress.js';
import { blocker } from './physics.js';
import { onBoard, unload } from './harvest.js';

const hardHeight = (x, z) => map.hardHeight(x, z);
export const $ = id => document.getElementById(id);
export const touch = { left: 0, right: 0, brake: 0, gas: 0, winch: 0, sx: 0, sy: 0, act: 0 };   // sx, sy, act: Stick und Aktions-Taste zu Fuß (foot.js)
export const keys = {}, mode = { foot: false };              // foot: niemand am Steuer, readInput() gibt dann nichts weiter

/* Jedes Bedienelement merkt sich seine Finger (pointerId). Geht ein pointerup verloren
   (App-Wechsel, Anruf), räumt release() diese Merker mit auf – sonst bliebe das Pedal tot. */
const releasers = [];
export const onRelease = f => releasers.push(f);
export function release() {
  for (const k in keys) keys[k] = 0;
  for (const f of releasers) f();
}
export const capture = (el, id) => { try { el.setPointerCapture(id); } catch (_) {} };
export const UP = ['pointerup', 'pointercancel', 'lostpointercapture'];

// Antippen über Pointer-Events: funktioniert auch, während der andere Daumen Gas gibt
export function tap(el, fn) {
  let id = null;
  el.addEventListener('pointerdown', e => { id = e.pointerId; });
  el.addEventListener('pointerup', e => { if (e.pointerId !== id) return; id = null; const r = el.getBoundingClientRect(); if (e.clientX > r.left - 12 && e.clientX < r.right + 12 && e.clientY > r.top - 12 && e.clientY < r.bottom + 12) fn(e); });
  el.addEventListener('pointercancel', () => { id = null; });
  el.addEventListener('click', e => { if (e.detail === 0) fn(e); });          // Tastatur
  releasers.push(() => { id = null; });
}
export function hold(el, on) {
  const ids = new Set(), upd = () => { on(ids.size ? 1 : 0); el.classList.toggle('down', ids.size > 0); };
  el.addEventListener('pointerdown', e => { e.preventDefault(); ids.add(e.pointerId); capture(el, e.pointerId); upd(); });
  for (const n of UP) el.addEventListener(n, e => { if (ids.delete(e.pointerId)) upd(); });
  releasers.push(() => { ids.clear(); upd(); });
}
// Kurz tippen oder lang drücken (löst schon während des Haltens aus)
function tapOrHold(el, ms, onTap, onLong) {
  let t = 0, long = false;
  el.addEventListener('pointerdown', () => { long = false; clearTimeout(t); t = setTimeout(() => { long = true; onLong(); }, ms); });
  for (const n of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(n, () => clearTimeout(t));
  tap(el, () => { if (!long) onTap(); long = false; });
  releasers.push(() => clearTimeout(t));
}
// Links/rechts: Daumen darf ohne Absetzen zwischen beiden Tasten gleiten.
// Liegen mehrere Finger auf, gilt der zuletzt aufgesetzte.
function initSteer() {
  const box = $('steer'), L = $('bL'), R = $('bR'), fingers = new Map();   // pointerId → liegt links?
  const isLeft = e => e.clientX < (L.getBoundingClientRect().right + R.getBoundingClientRect().left) / 2;
  const upd = () => {
    let left; for (const v of fingers.values()) left = v;
    touch.left = left === true ? 1 : 0; touch.right = left === false ? 1 : 0;
    L.classList.toggle('down', !!touch.left); R.classList.toggle('down', !!touch.right);
  };
  box.addEventListener('pointerdown', e => { e.preventDefault(); fingers.set(e.pointerId, isLeft(e)); capture(box, e.pointerId); upd(); });
  box.addEventListener('pointermove', e => { if (fingers.has(e.pointerId)) { fingers.set(e.pointerId, isLeft(e)); upd(); } });
  for (const n of UP) box.addEventListener(n, e => { if (fingers.delete(e.pointerId)) upd(); });
  releasers.push(() => { fingers.clear(); upd(); });
}
export function showGas(v) {
  const gas = $('gas');
  const h = gas.clientHeight; $('gasF').style.transform = `scaleY(${v})`; $('gasG').style.transform = `translateY(${-v * (h - 52)}px)`;
  $('gasG').textContent = Math.round(v * 100); gas.setAttribute('aria-valuenow', Math.round(v * 100));
}
function initGas() {
  const gas = $('gas'); let id = null;
  const set = e => { const r = gas.getBoundingClientRect(); touch.gas = clamp((r.bottom - 26 - e.clientY) / (r.height - 52), 0, 1); };
  gas.addEventListener('pointerdown', e => { e.preventDefault(); if (id !== null) return; id = e.pointerId; capture(gas, id); set(e); });
  gas.addEventListener('pointermove', e => { if (e.pointerId === id) set(e); });
  for (const n of UP) gas.addEventListener(n, e => { if (e.pointerId === id) { id = null; touch.gas = 0; } });
  releasers.push(() => { id = null; touch.gas = 0; });
}

/* ---------- Kamera: Wischen auf freier Fläche schwenkt, Doppeltipp zentriert ---------- */
export const cam = { yaw: 0, off: 0, pitch: 0, x: 0, y: 2, z: -15, tx: 0, ty: 0, tz: 0 };
/* Zu Fuß übernimmt foot.js das Wischen: look(dx, dy) in Pixeln, straight() beim Doppeltipp */
let look = null, straight = null;
export const walkLook = (a, b) => { look = a; straight = b; };
function initCamGestures() {
  const v = $('view'); let id = null, lx = 0, ly = 0, last = 0;
  v.addEventListener('pointerdown', e => { if (id !== null) return; id = e.pointerId; lx = e.clientX; ly = e.clientY; capture(v, id); const n = performance.now(); if (n - last < 300) { if (mode.foot) straight(); else { cam.off = 0; cam.pitch = 0; } } last = n; });
  v.addEventListener('pointermove', e => { if (e.pointerId !== id) return; if (mode.foot) look(e.clientX - lx, e.clientY - ly); else { cam.off -= (e.clientX - lx) * 0.007; cam.pitch = clamp(cam.pitch + (e.clientY - ly) * 0.005, -0.25, 0.7); } lx = e.clientX; ly = e.clientY; });
  for (const n of UP) v.addEventListener(n, e => { if (e.pointerId === id) id = null; });
  releasers.push(() => { id = null; });
}
export function snapCam(car) { cam.yaw = car.yaw(); cam.off = 0; cam.x = NaN; hang = car.trailer.on ? 1 : 0; bulk = bulkOf(car); }
/* Seitlicher Versatz: erste Wahl schräg hinten links (beide linken Räder und die Spur sind sichtbar), in engen Passagen schmaler */
const SIDES = [2.9, 2.1, 0.5, -1.5];
let camSide = 2.9, camNear = 1, sideNow = 0, freeT = 0;
/* 0 = Leerfahrt, 1 = Anhänger dran: Kamera weiter hinten, etwas höher und mittiger, Blick auf Heck und Deichsel statt vor das Auto */
const HANG = { far: 2.7, up: 0.7, back: 2.1, side: 0.35, top: 4 };
let hang = 0;
/* 0 = Starter und 4x4, 1 = Dreiachser: Abstand, Höhe und Versatz wachsen mit Länge und Höhe des Autos, beim Umsteigen gleitend */
const BULK = { far: 2.4, up: 0.45, side: -0.1, back: 0.5, hang: 0.7, tail: 0.6, top: 2.7 };
let bulk = 0;
const bulkOf = car => clamp((car.spec.size[1] - 3.9) / 1.7, 0, 1);
/* Um so viel muss die Kamera (x, y, z) steigen, damit ihr Blick auf das Ziel nicht durch Gelände läuft */
function groundLift(x, y, z, tx, ty, tz) {
  let up = hardHeight(x, z) + 0.7 - y;
  for (let n = 3; n < 10; n++) { const s = n / 10, g = hardHeight(tx + (x - tx) * s, tz + (z - tz) * s) + 0.2; up = Math.max(up, (g - ty) / s + ty - y); }
  return Math.max(0, up);
}
/* Freier Blick vom Platz mit Versatz side: kein Stamm im Weg oder dicht vor der Linse, Platz nicht oben auf der Böschung */
function viewFree(car, side, dist, fx, fz, h) {
  const p = car.p, x = p[0] - fx * dist + fz * side, z = p[2] - fz * dist - fx * side;
  const bank = p[1] + (car.wade > 0.05 ? 1.1 : 0);           // im Fluss liegt das Auto tiefer als das Ufer, von dem aus die Kamera schaut
  return hardHeight(x, z) < bank && !blocker(car.obst, x, p[1] + h, z, p[0], p[1] + 0.5, p[2], 0.55, null) && groundLift(x, p[1] + h, z, p[0], p[1] + 0.2, p[2]) < 0.6;
}
export function moveCam(camera, car, dt) {
  const y = car.yaw(); let d = y - cam.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); cam.yaw += d * (1 - Math.exp(-dt * 1.7));
  const to = car.trailer.on ? 1 : 0; hang = Math.abs(to - hang) < 0.001 ? to : hang + (to - hang) * (1 - Math.exp(-dt * 1.5));
  const size = bulkOf(car); bulk = Math.abs(size - bulk) < 0.001 ? size : bulk + (size - bulk) * (1 - Math.exp(-dt * 1.5));
  const a = cam.yaw + cam.off, far = (innerWidth > innerHeight ? 5.0 : 7.2) + HANG.far * hang + (BULK.far + BULK.hang * hang) * bulk, fx = Math.sin(a), fz = Math.cos(a), p = car.p, mid = 1 - HANG.side * hang + BULK.side * bulk, snap = Number.isNaN(cam.x);
  // Nach innen rückt die Kamera sofort, nach außen erst, wenn dort eine Weile frei ist – sonst pendelt sie von Stamm zu Stamm
  const h0 = 1.3 + HANG.up * hang + BULK.up * bulk + cam.pitch * 5; let n = 0; while (n < SIDES.length && !viewFree(car, SIDES[n] * mid, far, fx, fz, h0)) n++;
  const shut = n === SIDES.length;
  if (shut) n = 2;                                                          // alles verstellt: dicht und hoch hinter das Auto
  freeT = n < sideNow ? freeT + dt : 0;
  if (n > sideNow || freeT > 0.9 || snap) { sideNow = n; freeT = 0; }
  const tight = shut ? 1 : sideNow > 0 ? 0.45 : 0, ks = snap ? 1 : 1 - Math.exp(-dt * 2.5);
  camSide += (SIDES[sideNow] * mid - camSide) * ks; camNear += (1 - 0.14 * tight - camNear) * ks;
  const dist = far * (camNear + (1 - camNear) * 0.8 * hang), side = camSide, x = p[0] - fx * dist + fz * side, z = p[2] - fz * dist - fx * side;
  let yy = p[1] + h0 + (1 - camNear) * (14 - 5 * hang);                                 // näher heran heißt auch höher: Blick von oben in die Rillen
  if (hang > 0) yy -= Math.max(0, yy - hardHeight(x, z) - HANG.top - BULK.up * bulk) * hang;   // bergauf liegt der Boden weiter hinten tiefer: nicht in die Zweige steigen
  if (bulk > 0) yy -= Math.max(0, yy - hardHeight(x, z) - BULK.top) * bulk;                // unter den Zweigen bleiben
  yy += Math.min(3, groundLift(x, yy, z, p[0], p[1] + 0.2, p[2]));
  const k = snap ? 1 : 1 - Math.exp(-dt * 3.2), kt = snap ? 1 : 1 - Math.exp(-dt * 7);
  if (snap) { cam.x = x; cam.y = yy; cam.z = z; }
  cam.x += (x - cam.x) * k; cam.y += (yy - cam.y) * k; cam.z += (z - cam.z) * k;
  cam.y = Math.max(cam.y, hardHeight(cam.x, cam.z) + 0.45);
  const aim = 0.5 - (HANG.back + (1 - camNear) * 13 + BULK.tail * bulk) * hang - BULK.back * bulk;                 // Blick von oben: noch weiter nach hinten, damit die Anhängerräder im Bild bleiben
  const sag = car.trailer.on && aim < 0 ? (car.trailer.p[1] - p[1]) * Math.min(1, -aim / 2.6) : 0;   // am Hang mit dem Anhänger tiefer oder höher zielen
  cam.tx += (p[0] + fx * aim - cam.tx) * kt; cam.ty += (p[1] - 0.12 + sag - cam.ty) * kt; cam.tz += (p[2] + fz * aim - cam.tz) * kt;
  camera.position.set(cam.x, cam.y, cam.z); camera.lookAt(cam.tx, cam.ty, cam.tz);
}

/* ---------- Eingaben an das Fahrzeug ---------- */
export function readInput(car) {
  if (mode.foot) { const i = car.input; i.steer = i.brake = i.gas = i.winch = 0; return; }
  const L = touch.left || keys.ArrowLeft || keys.KeyA, R = touch.right || keys.ArrowRight || keys.KeyD;
  car.input.steer = (L ? 1 : 0) - (R ? 1 : 0);
  car.input.brake = touch.brake || keys.ArrowDown || keys.KeyS || keys.Space ? 1 : 0;
  car.input.gas = Math.max(touch.gas, keys.ArrowUp || keys.KeyW ? (keys.ShiftLeft ? 1 : 0.35) : 0);
  car.input.winch = touch.winch || keys.KeyF ? 1 : 0;
}

/* ---------- Anzeige ---------- */
let toastT = 0;
export function toast(s, ms = 2600) { $('toast').textContent = s; $('toast').classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => $('toast').classList.remove('show'), ms); }
function label(el, txt, on, off) { el.querySelector('b').textContent = txt; el.classList.toggle('on', !!on); el.setAttribute('aria-disabled', off ? 'true' : 'false'); }
export function hud(car) {
  $('status').dataset.s = car.state; $('stTxt').textContent = ['Frei', 'Kämpft', 'Aufgesessen'][car.state];
  $('kmh').textContent = Math.abs(car.speed * 3.6).toFixed(Math.abs(car.speed) < 2.7 ? 1 : 0).replace('.', ',') + ' km/h';
  const cm = car.sink * 100; $('sinkV').textContent = Math.round(cm) + ' cm'; $('sinkB').style.transform = `scaleX(${clamp(cm / 40, 0, 1)})`;
  $('sinkB').style.background = car.sink > car.spec.clear ? 'var(--bad)' : 'var(--amber)';
  $('slipV').textContent = Math.round(car.slip * 100) + ' %'; $('slipB').style.transform = `scaleX(${car.slip})`; $('slipB').style.background = car.slip > 0.6 ? 'var(--bad)' : 'var(--amber)';
  winchHud(car);
  const t = car.trailer, own = onBoard(car), room = t.room + (own ? car.bed?.maxLogs || 0 : 0); $('haul').hidden = !t.on && !own;
  if (t.on || own) $('haulTxt').textContent = room ? `${t.on && !t.room ? cargoOf(t.key).label + ' + ' : ''}${own} / ${room} Stämme${own && !free ? ` · ${cr(own * LUMBER.price)}` : ''}` : cargoOf(t.key).label + (free ? '' : ` · +${bonus(t.key)} Cr`);
  // Wattiefe nur, wenn es wirklich tief wird. Zwei Schwellen, damit die Zeile am Ufer nicht flackert
  const deep = $('wade'), hide = car.wade < (deep.hidden ? 0.3 : 0.22); deep.hidden = hide; if (!hide) { $('wadeV').textContent = car.wade.toFixed(1).replace('.', ',') + ' m'; deep.classList.toggle('deep', car.wade > (car.spec.ford || 0.65)); }
  const clog = Math.max(...car.wheels.map(w => w.clog));
  $('note').textContent = car.winch.blocked ? 'Seil blockiert: ' + car.winch.blocked.kind : car.winch.load > 0.9 ? 'Winde am Limit, sanft Gas geben' : car.state === 2 ? (car.winch.anchor ? 'Winde ziehen' : 'Rückwärts oder mit Winde frei') : car.bellyLoad > 0.05 ? 'Unterboden schleift' : car.slip > 0.6 && car.sink > 0.03 ? 'Weniger Gas, Räder graben' : t.snag ? 'Anhänger streift: ' + t.snag.kind : Math.abs(t.bend) > 0.8 ? 'Anhänger steht quer' : clog > 0.55 && car.spec.tread < 1 ? 'Reifenprofil zugeschmiert' : '';
}

let wasBlocked = false;
function winchHud(car) {
  const w = car.winch, on = !!w.anchor;
  if (w.lost) { w.lost = false; toast('Seil zu kurz, Winde gelöst'); }
  if (w.atEnd) { w.atEnd = false; toast('Am Anker angekommen'); }
  if (w.blocked && !wasBlocked) toast(w.blocked.kind + ' im Seil, Winde stoppt. Umhängen oder umfahren.', 4000);
  wasBlocked = !!w.blocked;
  w.scan(car);
  label($('bHook'), w.next ? (on ? 'Nächster' : 'Einhängen') : on ? 'Lösen' : w.hidden ? 'Verdeckt' : 'Kein Anker', on, !on && !w.next);
  $('bPull').classList.toggle('off', !on);
  $('pullV').textContent = w.blocked ? 'blockiert' : on ? Math.round(w.dist) + ' m' : 'kein Seil';
  $('pullB').style.transform = `scaleX(${w.load})`;
}

/* ---------- Fortschritt: Checkpoints, Verdienst und ruhige Ankunft ---------- */
export const cr = n => n.toLocaleString('de-DE') + ' Cr';
/* Kurze Abrechnung für eigenes Holz: Stückzahl × Stammpreis + Sägewerk */
export const bill = s => `${s.logs} ${s.logs === 1 ? 'Stamm' : 'Stämme'} × ${LUMBER.price} Cr${s.extra ? ` + ${cr(s.extra)} Sägewerk` : ''} = ${cr(s.sum)}`;
export function checkTrip(trip, car, save, haptics, onSold) {
  const e = trip.update(car.p[0], car.p[2]); if (!e) return;
  haptics.buzz(e === 'goal' ? 'goal' : 'checkpoint');
  const wood = car.trailer.key, extra = save.bonus(wood), got = save.reach(trip.cp + 1, e === 'goal', wood), own = e === 'goal' ? unload(car) : 0, sold = own ? save.sell(own) : null; showCredits(save); if (sold) onSold();
  if (e === 'goal') {
    $('ownWood').textContent = sold ? 'Eigenes Holz: ' + bill(sold) : ''; $('earned').textContent = save.sandbox ? 'Sandbox: ohne Verdienst.' : `+${cr(save.earned)} auf dieser Fahrt${sold ? ' samt eigenem Holz' : ''}, davon ${cr(map.pay.goal)} Zielprämie${extra ? ` und ${cr(extra)} für ${CARGO[wood].label}${save.base.saw ? ' (mit Sägewerk)' : ''}` : ''}. Kontostand ${cr(save.credits)}.`;
    $('arriveT').textContent = map.arrived; $('arrive').hidden = false;
  } else toast(`Checkpoint ${e.name}${got ? ' · +' + cr(got) : ''}. ${e.tip}`, 5000);
}
let free = false, bonus = () => 0;                           // Sandbox: kein Verdienst, also auch kein Bonus in der Anzeige. bonus = Holz-Bonus der Karte samt Sägewerk
const showCredits = save => { free = save.sandbox; bonus = key => save.bonus(key); $('bGarage').querySelector('b').textContent = save.sandbox ? 'Sandbox' : cr(save.credits); };

/* ---------- Garage: ruhige Vollbild-Ansicht, die Fahrt steht solange still ----------
   Eine andere Karte lädt onMap() im laufenden Spiel nach (loadMap in main.js) und setzt dabei alles an den neuen Start.
   onCar() baut die gewählten Teile ins Auto ein, onRestart() beginnt eine neue Fahrt am Start,
   onWash() wäscht den Matsch ab (nur Optik) und meldet, ob es etwas zu waschen gab.
   Die Ladung gilt ab dem Start: Wechseln beginnt eine neue Fahrt, Abkuppeln geht jederzeit ohne Neustart. */
export const LOADS = ['none', 'empty', ...Object.keys(CARGO).filter(k => k !== 'none')];   // Reihenfolge der Tasten
const garage = { open: false, at: 0, view: 'parts' };
export const inGarage = () => garage.open;
function initGarage(car, save, sound, haptics, onCar, onRestart, onWash, onMap, onYard, onClose) {
  const body = $('gBody');
  const btn = (act, text, small = '', cls = '', off = false) => `<button data-a="${act}" class="${cls}" aria-disabled="${off}">${text}${small ? `<small>${small}</small>` : ''}</button>`;
  const price = n => save.credits >= n ? 'buy' : 'buy poor';
  function partCard(part) {
    const list = stages(save.car, part), own = save.owned(part), fit = save.fitted(part);
    return `<section class="card"><h2>${PART_NAMES[part]}</h2>${list.map((s, n) => `<div class="stage${n === fit ? ' in' : ''}"><p><b>${s.name}</b>${s.info}</p>${
      n === fit ? btn(`in ${part} ${n}`, 'Eingebaut', '', 'in', true) : n <= own ? btn(`fit ${part} ${n}`, 'Einbauen')
        : n === own + 1 ? btn(`buy ${part} ${n}`, 'Kaufen', cr(s.price), price(s.price)) : btn(`wait ${part} ${n}`, cr(s.price), 'nach ' + list[n - 1].name, 'wait', true)}</div>`).join('')}</section>`;
  }
  function carCard(key) {
    const slot = save.now.cars[key], c = SHOP[key], cur = key === save.car, fit = { ...(slot ? slot.fit : { tyre: 0, lift: 0, drive: 0, low: 0 }), ...save.now.shared.fit }, s = buildSpec(key, fit);
    return `<section class="card car${cur ? ' in' : ''}"><div class="stage"><p><b>${s.label}</b>${c.info}<br>${Math.round(s.clear * 100)} cm Bodenfreiheit, ${stages(key, 'tyre')[fit.tyre].name}</p>${
      cur ? btn('in car ' + key, 'Aktuell', '', 'in', true) : slot ? btn('use car ' + key, 'Einsteigen') : btn('buycar car ' + key, 'Kaufen', cr(c.price), price(c.price))}</div></section>`;
  }
  /* Kartenwahl: zwei große Tasten mit Länge, Verdienst und Ankünften */
  const payOf = key => PAYS[key].cp.reduce((a, b) => a + b, PAYS[key].goal);
  function mapPart() {
    const one = key => { const m = MAPS[key], r = save.record(key), cur = key === map.key; return btn('map map ' + key, m.name, `${m.info}<br><i>rund ${m.length} m · ${cr(payOf(key))} je volle Fahrt${r.goals ? ` · ${r.goals}× am Ziel` : ''}</i>`, cur ? 'in' : '', cur); };
    const f = save.loadout(), raw = save.car === 'starter' && !f.drive && !f.tyre && !f.low, tip = map.home ? 'Antippen lädt die Strecke, und du stehst gleich am Start.' : map.hard && raw ? 'Diese Strecke ist hart für den Starter ab Werk: Nimm die Bohlenspur und den Hangweg und halte die Winde bereit. Grobe Reifen oder Allrad helfen sehr.' : 'Ein Wechsel lädt die andere Karte und beginnt dort eine neue Fahrt.';
    return `<h3>Karte</h3><div class="maps" role="group" aria-label="Karte">${Object.keys(MAPS).map(one).join('')}</div><p class="text">${tip}</p>`;
  }
  /* Markiert ist, was wirklich am Auto hängt. Nach dem Abkuppeln bleibt die gewählte Ladung für den nächsten Start gemerkt. */
  function cargoPart() {
    const t = car.trailer, off = !map.home && !t.on && save.cargo !== 'none', f = save.loadout();
    const one = key => { const c = cargoOf(key), cur = map.home ? key === save.cargo : key === t.key && !(off && key === 'none'), sub = [key === 'empty' ? `${cr(LUMBER.price)} je Stamm` : c.mass ? `+${cr(save.bonus(key))} · ${c.mass} kg` : 'ohne Anhänger', off && key === save.cargo ? 'wieder ankuppeln' : c.logs ? c.logs + ' Stämme' : c.maxLogs ? `Platz für ${c.maxLogs} Stämme` : 'kein Bonus']; return btn('cargo cargo ' + key, c.label, sub.join('<br>'), cur ? 'in' : '', cur); };
    const tip = save.cargo === 'empty' && !off ? 'Für eigenes Holz: Bäume mit rotem Band fällen, ablängen und aufladen. Verkauft wird am Ziel oder auf dem Hof.' : off ? 'Abgekuppelt: auf dieser Fahrt gibt es keinen Holz-Bonus.' : save.car === 'starter' && !f.drive && !f.tyre ? 'Tipp: Holz schwer schafft der Starter eher mit Allrad oder groben Reifen.' : 'Den Bonus gibt es am Ziel, wenn der Anhänger noch dranhängt.';
    return `<h3>Ladung</h3><div class="haul" role="group" aria-label="Ladung">${LOADS.map(one).join('')}</div><div class="more">${t.on ? btn('drop', 'Abkuppeln') : ''}<p class="text">${tip}${map.home ? '' : ' Wechseln startet eine neue Fahrt.'}</p></div>`;
  }
  const VIEWS = {
    parts: () => `${mapPart()}${cargoPart()}
      <h3>Fahrzeuge</h3><div class="grid">${Object.keys(SHOP).map(carCard).join('')}</div>
      <div class="more">${map.home ? btn('wash', 'Alle Autos waschen', save.base.wash ? '' : 'braucht den Waschplatz', '', !save.base.wash) : btn('wash', 'Auto waschen')}</div>
      <h3>Teile für: ${car.spec.label}</h3><div class="grid">${CAR_PARTS.map(partCard).join('')}</div>
      <h3>Für alle Fahrzeuge</h3><div class="grid">${SHARED_PARTS.map(partCard).join('')}</div>
      <h3>Fortschritt</h3><p class="text">${map.home ? Object.keys(MAPS).map(k => `${MAPS[k].name}: ${save.record(k).goals} Ankünfte.`).join(' ') : `${map.name}: ${save.record().goals} Ankünfte. Weitester Checkpoint: ${save.record().best ? `${map.CHECKPOINTS[save.record().best - 1].name} (${save.record().best} von ${map.CHECKPOINTS.length})` : 'noch keiner'}.`}${save.saved ? '' : ' <b>Dieser Browser speichert nichts dauerhaft. Bitte den Spielstand als Text sichern.</b>'}</p>
      <div class="more">${btn('view backup', 'Spielstand kopieren / einfügen')}${btn('view wipe', 'Fortschritt zurücksetzen')}${btn('sandbox', 'Sandbox-Modus: ' + (save.sandbox ? 'an' : 'aus'), '', save.sandbox ? 'in' : '')}${btn('start', 'Auf dem Hof starten: ' + (save.startHome ? 'an' : 'aus'), '', save.startHome ? 'in' : '')}${haptics.available ? btn('buzz', 'Vibration: ' + (haptics.on ? 'an' : 'aus'), '', haptics.on ? 'in' : '') : ''}</div>
      <p class="text">Sandbox: alles frei zum Ausprobieren, ohne Verdienst. Dein Spielstand bleibt unberührt.</p>`,
    backup: () => `<h3>Spielstand sichern</h3><p class="text">Den Text kopieren und irgendwo ablegen, zum Beispiel in den Notizen. Zum Zurückholen den Text einfügen und laden. Das Laden ersetzt den jetzigen Stand.</p>
      <textarea id="gText" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="Spielstand als Text"></textarea>
      <div class="more">${btn('copy', 'Kopieren')}${btn('paste', 'Einfügen')}${btn('import', 'Text laden')}${btn('view parts', 'Zurück')}</div>`,
    wipe: () => `<h3>Fortschritt zurücksetzen?</h3><p class="text">Credits, Teile, Fahrzeuge und der Ausbau deines Hofs werden gelöscht. Du beginnst wieder mit dem Starter ab Werk. Das lässt sich nur mit einem gesicherten Spielstand rückgängig machen.</p>
      <div class="more">${btn('view parts', 'Abbrechen')}${btn('wipe', 'Ja, alles löschen', '', 'bad')}</div>`
  };
  function draw(view = garage.view) {
    const top = view === garage.view ? body.scrollTop : 0, act = document.activeElement?.dataset?.a; garage.view = view;
    body.innerHTML = VIEWS[view](); body.scrollTop = top;
    if (view === 'backup') $('gText').value = save.exportText();
    // Tastatur: Fokus auf derselben Zeile halten
    if (act) { const id = act.split(' ').slice(1).join(' '); for (const b of body.querySelectorAll('button')) if (id && b.dataset.a.endsWith(id)) { b.focus({ preventScroll: true }); break; } }
    $('gCredits').textContent = save.sandbox ? 'alles frei' : cr(save.credits); $('gTag').hidden = !save.sandbox; showCredits(save);
  }
  const text = () => $('gText');
  const ACT = {
    view: v => draw(v),
    fit: (part, n) => { if (save.fit(part, +n)) { onCar(); draw(); toast(stages(save.car, part)[n].name + ' eingebaut'); } },
    buy: (part, n) => { const s = stages(save.car, part)[n]; if (save.buy(part, +n)) { onCar(); draw(); toast(s.name + ' gekauft und eingebaut'); } else poor(s.price); },
    use: (_, key) => { if (save.useCar(key)) { onCar(); draw(); toast(car.spec.label + ' steht bereit'); } },
    buycar: (_, key) => { if (save.buyCar(key)) { onCar(); draw(); toast(car.spec.label + ' gekauft'); } else poor(SHOP[key].price); },
    cargo: (_, key) => {
      const same = key === 'none' && !car.trailer.on; if (!save.setCargo(key)) return;
      if (map.home) { onYard(); draw(); return toast(cargoOf(key).mass ? cargoOf(key).label + ' steht auf dem Hof bereit' : 'Der Anhänger bleibt stehen'); }
      if (!same) { bank(); release(); onRestart(); readInput(car); } draw();
      toast(same ? 'Ohne Anhänger unterwegs' : key === 'none' ? 'Leerfahrt, neu am Start' : cargoOf(key).label + ' angekuppelt, neu am Start');
    },
    map: async (_, key) => { const home = map.home; if (key === map.key || !save.setMap(key)) return; await onMap(key); garage.fresh = true; if (home) return close(); draw(); toast(map.name + ' geladen, neu am Start'); },
    start: () => { save.startHome = !save.startHome; draw(); toast(save.startHome ? 'Das Spiel beginnt auf dem Hof' : 'Das Spiel beginnt gleich auf der Strecke'); },
    drop: () => { const n = car.trailer.logs, own = car.trailer.key === 'empty'; save.stock(n); car.hitch('none'); release(); readInput(car); draw(); toast(n ? `Anhänger abgekuppelt, ${n} Stämme liegen auf dem Hof bereit.` : own ? 'Anhänger abgekuppelt' : 'Anhänger abgekuppelt. Der Holz-Bonus entfällt für diese Fahrt.', 3500); },
    sandbox: async () => { save.setSandbox(!save.sandbox); if (map.home) await onMap(HOME); else { onCar(); onRestart(); } draw(); toast(map.home ? (save.sandbox ? 'Sandbox an: alles gebaut, ohne Verdienst' : 'Sandbox aus, dein Spielstand ist wieder aktiv') : save.sandbox ? 'Sandbox an, neue Fahrt ohne Verdienst' : 'Sandbox aus, dein Spielstand ist wieder aktiv', 3500); },
    buzz: () => { haptics.toggle(); draw(); },
    wash: () => map.home ? (close(), onWash()) : toast(onWash() ? 'Auto gewaschen' : 'Das Auto ist schon sauber'),
    wipe: async () => { save.wipe(); onCar(); await restart(); draw('parts'); toast('Neues Spiel gestartet'); },
    async copy() {
      const t = text(), s = t.value; let ok = false;
      try { await navigator.clipboard.writeText(s); ok = true; } catch (_) { t.focus({ preventScroll: true }); t.select(); try { ok = document.execCommand('copy'); } catch (_) { /* bleibt markiert */ } }
      toast(ok ? 'Spielstand kopiert' : 'Text ist markiert, bitte von Hand kopieren');
    },
    async paste() {
      try { const s = await navigator.clipboard.readText(); if (text()) text().value = s; toast('Eingefügt. Mit „Text laden“ übernehmen.'); }
      catch (_) { if (!text()) return; text().value = ''; text().focus({ preventScroll: true }); toast('Lange auf das Textfeld tippen und „Einfügen“ wählen', 4000); }
    },
    import: async () => {
      if (!save.importText(text().value)) return toast('Das ist kein vollständiger Spielstand. Es wurde nichts geändert.', 4000);
      if (save.sandbox) save.setSandbox(false);
      onCar(); await restart(); draw('parts'); toast('Spielstand geladen');
    }
  };
  /* Ein anderer Spielstand kann auf einer anderen Karte stehen */
  const restart = () => map.home ? onMap(HOME) : save.map === map.key ? onRestart() : onMap();
  /* Eigenes Holz geht nicht verloren, wenn das Gespann wechselt: es liegt danach auf dem Hof */
  const bank = () => save.stock(unload(car));
  const poor = n => toast(`Dafür fehlen noch ${cr(n - save.credits)}. Checkpoints und das Ziel bringen Credits.`, 3500);
  function open() {
    if (garage.open) return;
    garage.open = true; garage.at = performance.now(); sound.pause('garage', true); release(); readInput(car);
    $('toast').classList.remove('show'); $('garage').hidden = false; $('gHome').hidden = map.home === true; $('gClose').textContent = map.home ? 'Fertig' : 'Weiterfahren'; draw('parts'); body.scrollTop = 0; $('gClose').focus({ preventScroll: true });
  }
  function close() {
    if (!garage.open) return;
    garage.open = false; sound.pause('garage', false); document.activeElement?.blur?.(); $('garage').hidden = true; release(); readInput(car); hud(car); onClose();
    if (garage.fresh) { garage.fresh = false; toast(map.intro, 5000); }
  }
  // Der Tipp, der die Garage öffnet, darf dort nicht gleich noch einmal als Klick ankommen
  $('garage').addEventListener('click', e => {
    if (performance.now() - garage.at < 350) return;
    if (e.target.closest('#gClose')) return close();
    if (e.target.closest('#gHome')) { close(); return void onMap(HOME); }
    const b = e.target.closest('[data-a]'); if (!b || b.getAttribute('aria-disabled') === 'true') return;
    const [act, ...arg] = b.dataset.a.split(' '); ACT[act](...arg);
  });
  addEventListener('keydown', e => { if (garage.open && e.code === 'Escape') close(); });
  return open;
}

/* ---------- Alles verdrahten ----------
   game hält, was beim Kartenwechsel neu entsteht: mud, world, trip. Deshalb hier immer frisch daraus lesen.
   onYard, onClose, onWash: Fuhrpark neu aufstellen, Anzeige auffrischen und waschen auf dem Hof (hub.js).
   Liefert enter (Start auf der geladenen Karte), fit (gewähltes Auto samt Teilen einbauen) und credits (Kontostand neu anzeigen). */
export function initUI(game, { car, save, sound, haptics, onMap, onYard, onClose, onWash, onLeave }) {
  // Scrollen, Zoomen, Lupe und Kontextmenü unterbinden. Nur die Schalter behalten ihr touchstart, die Garage darf mit einem Finger scrollen.
  const allowed = (ev, e) => {
    const el = e.target.nodeType === 1 ? e.target : e.target.parentElement; if (!el) return false;
    if (!el.closest('#garage, #sheet')) return ev === 'touchstart' && !!el.closest('.sw, .plain, #turnOk, #arrive, #yard');
    if (ev === 'touchstart' || ev === 'touchmove') return e.touches.length < 2;
    return ev === 'wheel' || el.tagName === 'TEXTAREA' && !ev.startsWith('gesture');
  };
  for (const ev of ['touchstart', 'touchmove', 'gesturestart', 'gesturechange', 'contextmenu', 'dblclick', 'wheel', 'selectstart', 'dragstart'])
    document.addEventListener(ev, e => { if (e.cancelable && !allowed(ev, e)) e.preventDefault(); }, { passive: false });

  initSteer(); initGas(); initCamGestures();
  hold($('brake'), v => touch.brake = v);
  hold($('bPull'), v => { if (v && !touch.winch && !car.winch.anchor) toast('Erst die Winde an einem Anker einhängen'); touch.winch = v; });
  const unhook = () => { if (!car.winch.anchor) return; car.winch.detach(); hud(car); toast('Winde gelöst'); };
  const hook = () => {
    const had = car.winch.anchor, a = car.winch.cycle(car); hud(car); if (a) haptics.buzz('hook');
    const w = car.winch;
    toast(a ? a.name + ' · lang drücken löst' : had ? 'Winde gelöst' : w.hidden ? w.hidden.name + ' verdeckt: ' + w.hiddenBy.kind + ' im Weg' : 'Kein Anker in Reichweite');
  };
  tapOrHold($('bHook'), 450, hook, unhook);
  addEventListener('keydown', e => { if (garage.open) return; keys[e.code] = 1; if (e.code === 'KeyR') doReset(false); if (e.code === 'KeyE' && !e.repeat && !mode.foot) hook(); if (e.code === 'KeyM' && !e.repeat) flipSound(); if (/Arrow|Space/.test(e.code)) e.preventDefault(); });
  addEventListener('keyup', e => { keys[e.code] = 0; });
  addEventListener('blur', release);

  /* Fehlt das Teil noch, zeigt der Schalter mit Schloss das Ziel statt des Zustands */
  const lockable = (el, open, txt, on, goal) => { label(el, open ? txt : goal, open && on, !open); el.classList.toggle('locked', !open); };
  function syncUI() {
    const s = car.spec, base = s.rear ? 'Heck' : 'Front';
    lockable($('bDrive'), s.driveMax > 0, [base, s.tandem ? '6x6' : '4WD', 'Sperre'][car.drive], car.drive > 0, 'Allrad');
    lockable($('bLow'), s.canLow, car.low ? 'Low' : 'Normal', car.low, 'Low');
    lockable($('bTyre'), s.air > 0, s.bar[car.aired], car.aired, 'Luft ab');
    showCredits(save);
    const { models } = game.world; for (const k in models) models[k].grp.visible = k === car.key;
    models[car.key].setTyre(s.tread);
  }
  /* Baut die Teile aus der Garage ein. Neu dazugekommene Technik ist gleich eingeschaltet. */
  const clean = () => { const { models, trailer } = game.world; for (const k in models) models[k].dirt.wash(); trailer.dirt.wash(); };
  const wash = () => { clean(); for (const w of car.wheels) w.clog = 0; };
  function applyCar() {
    const old = car.spec, fresh = save.car !== car.key;
    if (fresh && !map.home) wash();                         // auf dem Hof behält jedes Auto seinen Matsch
    if (fresh && car.logs) { save.stock(car.logs); toast(`${car.logs} Stämme von der Pritsche liegen auf dem Hof bereit`, 3500); }
    car.refit(save.car, save.loadout()); const s = car.spec;
    if (fresh || s.driveMax > old.driveMax) car.drive = s.driveMax;
    if (fresh || !old.canLow) car.low = s.canLow;
    if (!old.air && s.air) car.aired = 1;
    syncUI(); hud(car);
  }
  function doReset(all) {
    const { mud, trip } = game; if (map.home) return void homeReset(); onLeave(); if (all) { mud.reset(); trip.reset(); save.newRun(); unload(car); game.harvest.reset(); }
    $('arrive').hidden = true;
    const s = trip.spot; car.place(s.x, s.z, s.yaw); if (all) car.hitch(save.cargo); for (const w of car.wheels) w.clog = 0; if (all || !s.name) wash(); snapCam(car);   // am Start steht das Auto wieder sauber da, am Checkpoint bleibt es schmutzig
    toast(all ? 'Neu am Start, Schlamm geglättet' : (s.name ? 'Checkpoint ' + s.name : 'Am Start') + '. Lang drücken: ganz von vorn.', 3500);
  }
  const homeReset = () => { const s = game.trip.spot; car.place(s.x, s.z, s.yaw); snapCam(car); toast('Das Auto steht wieder auf seinem Stellplatz'); };
  const openGarage = initGarage(car, save, sound, haptics, () => { const other = save.car !== car.key; applyCar(); if (!map.home) return; onYard(); if (other) { const s = game.trip.spot; car.place(s.x, s.z, s.yaw); } }, () => doReset(true), () => { if (map.home) return onWash(); const { models, trailer } = game.world, dirty = !models[car.key].dirt.clean || car.trailer.on && !trailer.dirt.clean; clean(); return dirty; }, onMap, onYard, onClose);
  /* Hinweis auf die nächste Stufe eines Teils */
  const hint = part => { const n = save.fitted(part) + 1, s = stages(save.car, part)[n]; return s ? n <= save.owned(part) ? `${s.name} liegt in der Garage bereit.` : `${s.name} gibt es in der Garage für ${cr(s.price)}.` : ''; };
  tap($('bGarage'), openGarage);
  tap($('bDrive'), () => {
    const s = car.spec; if (!s.driveMax) return toast('Nur Frontantrieb. ' + hint('drive'), 3500);
    if (s.driveMin) {                                        // Lastwagen: Allrad liegt fest an, geschaltet werden nur die Sperren
      if (s.driveMax < 2) return toast('6x6 ist immer an. ' + hint('drive'), 3500);
      car.drive = car.drive === 2 ? 1 : 2; syncUI(); return toast(car.drive === 1 ? '6x6, Achsdiffs offen' : s.rearLock ? '6x6, Tandem gesperrt. ' + hint('drive') : '6x6, alle Achsen gesperrt', 3000);
    }
    car.drive = (car.drive + 1) % (s.driveMax + 1); syncUI();
    toast([s.rear ? 'Nur Heckantrieb' : 'Nur Frontantrieb', s.driveMax < 2 ? 'Allrad. ' + hint('drive') : 'Allrad, Achsdiffs offen', 'Allrad mit gesperrten Diffs'][car.drive]);
  });
  tap($('bLow'), () => { if (!car.spec.canLow) return toast('Noch kein Kriechgang. ' + hint('low'), 3500); car.low = !car.low; syncUI(); });
  tap($('bTyre'), () => { if (!car.spec.air) return toast('Luft ablassen geht noch nicht. ' + hint('air'), 3500); car.aired ^= 1; syncUI(); toast(car.aired ? 'Luft abgelassen: größere Auflage, sinkt weniger ein' : 'Straßendruck: rollt leichter, sinkt tiefer ein'); });
  tapOrHold($('bReset'), 650, () => doReset(false), () => doReset(true));
  const showSound = () => { const on = sound.available && !sound.muted, b = $('bSound'); b.querySelector('b').textContent = on ? 'An' : 'Aus'; b.setAttribute('aria-pressed', on); b.classList.toggle('mute', !on); };
  const flipSound = () => { if (!sound.available) toast('Ton ist in diesem Browser nicht möglich.'); else toast(sound.toggle() ? 'Ton an' : 'Ton aus', 1400); showSound(); };
  tap($('bSound'), flipSound); showSound();
  // Installiert gestartet füllt das Spiel den Schirm schon. Nur beim Start fragen: Auch der Knopf selbst schaltet display-mode auf fullscreen.
  const installed = navigator.standalone === true || matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches;
  if (installed || !document.documentElement.requestFullscreen) $('bFull').hidden = true;
  tap($('bFull'), async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else { await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); await screen.orientation?.lock?.('landscape'); }
    } catch (_) { if (!document.fullscreenElement) toast('Vollbild ist hier nicht möglich.'); }
  });
  tap($('goOn'), () => { $('arrive').hidden = true; });
  tap($('again'), () => doReset(true));
  tap($('toGarage'), openGarage);
  tap($('toYard'), () => onMap(HOME));
  tap($('turnOk'), () => { $('turn').hidden = true; });

  /* Start auf der gerade geladenen Karte: beim Öffnen des Spiels und nach jedem Kartenwechsel */
  function enter() {
    release(); readInput(car); $('arrive').hidden = true; applyCar(); save.newRun(); const s = game.trip.spot; car.place(s.x, s.z, s.yaw); car.hitch(map.home ? 'none' : save.cargo); for (const w of car.wheels) w.clog = 0;
    snapCam(car); hud(car);
  }
  enter(); return { enter, fit: applyCar, credits: () => showCredits(save) };
}
