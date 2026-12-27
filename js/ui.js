/* =====================================================================
   Touch-Steuerung, Kamera, HUD, Reset
   ===================================================================== */
import { clamp } from './config.js';
import { hardHeight } from './track.js';
import { blocker } from './physics.js';

export const $ = id => document.getElementById(id);
export const touch = { left: 0, right: 0, brake: 0, gas: 0, winch: 0 };
const keys = {};

/* Jedes Bedienelement merkt sich seine Finger (pointerId). Geht ein pointerup verloren
   (App-Wechsel, Anruf), räumt release() diese Merker mit auf – sonst bliebe das Pedal tot. */
const releasers = [];
export function release() {
  for (const k in keys) keys[k] = 0;
  for (const f of releasers) f();
}
const capture = (el, id) => { try { el.setPointerCapture(id); } catch (_) {} };
const UP = ['pointerup', 'pointercancel', 'lostpointercapture'];

// Antippen über Pointer-Events: funktioniert auch, während der andere Daumen Gas gibt
function tap(el, fn) {
  let id = null;
  el.addEventListener('pointerdown', e => { id = e.pointerId; });
  el.addEventListener('pointerup', e => { if (e.pointerId !== id) return; id = null; const r = el.getBoundingClientRect(); if (e.clientX > r.left - 12 && e.clientX < r.right + 12 && e.clientY > r.top - 12 && e.clientY < r.bottom + 12) fn(); });
  el.addEventListener('pointercancel', () => { id = null; });
  el.addEventListener('click', e => { if (e.detail === 0) fn(); });          // Tastatur
}
function hold(el, on) {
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
function initCamGestures() {
  const v = $('view'); let id = null, lx = 0, ly = 0, last = 0;
  v.addEventListener('pointerdown', e => { if (id !== null) return; id = e.pointerId; lx = e.clientX; ly = e.clientY; capture(v, id); const n = performance.now(); if (n - last < 300) { cam.off = 0; cam.pitch = 0; } last = n; });
  v.addEventListener('pointermove', e => { if (e.pointerId !== id) return; cam.off -= (e.clientX - lx) * 0.007; cam.pitch = clamp(cam.pitch + (e.clientY - ly) * 0.005, -0.25, 0.7); lx = e.clientX; ly = e.clientY; });
  for (const n of UP) v.addEventListener(n, e => { if (e.pointerId === id) id = null; });
  releasers.push(() => { id = null; });
}
export function snapCam(car) { cam.yaw = car.yaw(); cam.off = 0; cam.x = NaN; }
/* Seitlicher Versatz: erste Wahl schräg hinten links (beide linken Räder und die Spur sind sichtbar), in engen Passagen schmaler */
const SIDES = [2.9, 2.1, 0.5, -1.5];
let camSide = 2.9, camNear = 1, sideNow = 0, freeT = 0;
/* Um so viel muss die Kamera (x, y, z) steigen, damit ihr Blick auf das Ziel nicht durch Gelände läuft */
function groundLift(x, y, z, tx, ty, tz) {
  let up = hardHeight(x, z) + 0.7 - y;
  for (let n = 3; n < 10; n++) { const s = n / 10, g = hardHeight(tx + (x - tx) * s, tz + (z - tz) * s) + 0.2; up = Math.max(up, (g - ty) / s + ty - y); }
  return Math.max(0, up);
}
/* Freier Blick vom Platz mit Versatz side: kein Stamm im Weg oder dicht vor der Linse, Platz nicht oben auf der Böschung */
function viewFree(car, side, dist, fx, fz, h) {
  const p = car.p, x = p[0] - fx * dist + fz * side, z = p[2] - fz * dist - fx * side;
  return hardHeight(x, z) < p[1] && !blocker(car.obst, x, p[1] + h, z, p[0], p[1] + 0.5, p[2], 0.55, null) && groundLift(x, p[1] + h, z, p[0], p[1] + 0.2, p[2]) < 0.6;
}
export function moveCam(camera, car, dt) {
  const y = car.yaw(); let d = y - cam.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); cam.yaw += d * (1 - Math.exp(-dt * 1.7));
  const a = cam.yaw + cam.off, far = innerWidth > innerHeight ? 5.0 : 7.2, fx = Math.sin(a), fz = Math.cos(a), p = car.p, snap = Number.isNaN(cam.x);
  // Nach innen rückt die Kamera sofort, nach außen erst, wenn dort eine Weile frei ist – sonst pendelt sie von Stamm zu Stamm
  const h0 = 1.3 + cam.pitch * 5; let n = 0; while (n < SIDES.length && !viewFree(car, SIDES[n], far, fx, fz, h0)) n++;
  const shut = n === SIDES.length;
  if (shut) n = 2;                                                          // alles verstellt: dicht und hoch hinter das Auto
  freeT = n < sideNow ? freeT + dt : 0;
  if (n > sideNow || freeT > 0.9 || snap) { sideNow = n; freeT = 0; }
  const tight = shut ? 1 : sideNow > 0 ? 0.45 : 0, ks = snap ? 1 : 1 - Math.exp(-dt * 2.5);
  camSide += (SIDES[sideNow] - camSide) * ks; camNear += (1 - 0.14 * tight - camNear) * ks;
  const dist = far * camNear, side = camSide, x = p[0] - fx * dist + fz * side, z = p[2] - fz * dist - fx * side;
  let yy = p[1] + h0 + (1 - camNear) * 14;                                 // näher heran heißt auch höher: Blick von oben in die Rillen
  yy += Math.min(3, groundLift(x, yy, z, p[0], p[1] + 0.2, p[2]));
  const k = snap ? 1 : 1 - Math.exp(-dt * 3.2), kt = snap ? 1 : 1 - Math.exp(-dt * 7);
  if (snap) { cam.x = x; cam.y = yy; cam.z = z; }
  cam.x += (x - cam.x) * k; cam.y += (yy - cam.y) * k; cam.z += (z - cam.z) * k;
  cam.y = Math.max(cam.y, hardHeight(cam.x, cam.z) + 0.45);
  cam.tx += (p[0] + fx * 0.5 - cam.tx) * kt; cam.ty += (p[1] - 0.12 - cam.ty) * kt; cam.tz += (p[2] + fz * 0.5 - cam.tz) * kt;
  camera.position.set(cam.x, cam.y, cam.z); camera.lookAt(cam.tx, cam.ty, cam.tz);
}

/* ---------- Eingaben an das Fahrzeug ---------- */
export function readInput(car) {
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
  const clog = Math.max(...car.wheels.map(w => w.clog));
  $('note').textContent = car.winch.blocked ? 'Seil blockiert: ' + car.winch.blocked.kind : car.winch.load > 0.9 ? 'Winde am Limit, sanft Gas geben' : car.state === 2 ? (car.winch.anchor ? 'Winde ziehen' : 'Rückwärts oder mit Winde frei') : car.bellyLoad > 0.05 ? 'Unterboden schleift' : car.slip > 0.6 && car.sink > 0.03 ? 'Weniger Gas, Räder graben' : clog > 0.55 && !car.spec.tread ? 'Reifenprofil zugeschmiert' : '';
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

/* ---------- Fortschritt: Checkpoints und ruhige Ankunft ---------- */
export function progress(trip, car) {
  const e = trip.update(car.p[0], car.p[2]); if (!e) return;
  if (e === 'goal') $('arrive').hidden = false; else toast('Checkpoint ' + e.name + '. ' + e.tip, 5000);
}

/* ---------- Alles verdrahten ---------- */
export function initUI({ car, mud, trip, models }) {
  // Scrollen, Zoomen, Lupe und Kontextmenü unterbinden. Nur die Schalter behalten ihr touchstart.
  for (const ev of ['touchstart', 'touchmove', 'gesturestart', 'gesturechange', 'contextmenu', 'dblclick', 'wheel', 'selectstart', 'dragstart'])
    document.addEventListener(ev, e => { if (e.cancelable && !(ev === 'touchstart' && e.target.closest('.sw, #turnOk, #arrive'))) e.preventDefault(); }, { passive: false });

  initSteer(); initGas(); initCamGestures();
  hold($('brake'), v => touch.brake = v);
  hold($('bPull'), v => { if (v && !touch.winch && !car.winch.anchor) toast('Erst die Winde an einem Anker einhängen'); touch.winch = v; });
  const unhook = () => { if (!car.winch.anchor) return; car.winch.detach(); hud(car); toast('Winde gelöst'); };
  const hook = () => {
    const had = car.winch.anchor, a = car.winch.cycle(car); hud(car);
    const w = car.winch;
    toast(a ? a.name + ' · lang drücken löst' : had ? 'Winde gelöst' : w.hidden ? w.hidden.name + ' verdeckt: ' + w.hiddenBy.kind + ' im Weg' : 'Kein Anker in Reichweite');
  };
  tapOrHold($('bHook'), 450, hook, unhook);
  addEventListener('keydown', e => { keys[e.code] = 1; if (e.code === 'KeyR') doReset(false); if (e.code === 'KeyE' && !e.repeat) hook(); if (/Arrow|Space/.test(e.code)) e.preventDefault(); });
  addEventListener('keyup', e => { keys[e.code] = 0; });
  addEventListener('blur', release);

  function syncUI() {
    const s = car.spec;
    label($('bCar'), s.label, car.key === 'fourby');
    label($('bDrive'), s.canLock ? ['Heck', '4WD', 'Sperre'][car.drive] : 'Front', car.drive > 0, !s.canLock);
    label($('bLow'), car.low ? 'Low' : 'Normal', car.low, !s.canLow);
    label($('bTyre'), s.bar[car.aired], car.aired);
    for (const k in models) models[k].grp.visible = k === car.key;
  }
  function doReset(all) {
    if (all) { mud.reset(); trip.reset(); }
    $('arrive').hidden = true;
    const s = trip.spot; car.place(s.x, s.z, s.yaw); for (const w of car.wheels) w.clog = 0; models[car.key].dirt.fill(0); snapCam(car);
    toast(all ? 'Neu am Start, Schlamm geglättet' : (s.name ? 'Checkpoint ' + s.name : 'Am Start') + '. Lang drücken: ganz von vorn.', 3500);
  }
  tap($('bCar'), () => {
    const [x, , z] = car.p, y = car.yaw(); car.setCar(car.key === 'starter' ? 'fourby' : 'starter');
    if (car.spec.canLock) { car.drive = 2; car.low = true; }
    car.place(x, z, y); syncUI(); toast(car.key === 'fourby' ? '4x4: Stollenreifen, Sperre, Low-Range' : 'Starter: Frontantrieb, offenes Diff, Straßenreifen');
  });
  tap($('bDrive'), () => { if (!car.spec.canLock) return toast('Der Starter hat nur Frontantrieb mit offenem Diff.'); car.drive = (car.drive + 1) % 3; syncUI(); toast(['Nur Heckantrieb', 'Allrad, Achsdiffs offen', 'Allrad mit gesperrten Diffs'][car.drive]); });
  tap($('bLow'), () => { if (!car.spec.canLow) return toast('Low-Range gibt es nur im 4x4.'); car.low = !car.low; syncUI(); });
  tap($('bTyre'), () => { car.aired ^= 1; syncUI(); toast(car.aired ? 'Luft abgelassen: größere Auflage, sinkt weniger ein' : 'Straßendruck: rollt leichter, sinkt tiefer ein'); });
  tapOrHold($('bReset'), 650, () => doReset(false), () => doReset(true));
  if (!document.documentElement.requestFullscreen) $('bFull').hidden = true;
  tap($('bFull'), async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else { await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); await screen.orientation?.lock?.('landscape'); }
    } catch (_) { if (!document.fullscreenElement) toast('Vollbild ist hier nicht möglich.'); }
  });
  tap($('goOn'), () => { $('arrive').hidden = true; });
  tap($('again'), () => doReset(true));
  tap($('turnOk'), () => { $('turn').hidden = true; });

  syncUI();
}
