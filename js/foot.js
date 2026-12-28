/* =====================================================================
   Zu Fuß unterwegs: Aussteigen, Einsteigen, Bewegungs-Stick, Umschauen, Aktions-Taste, Schulterkamera.
   Verbindet die Regeln (player.js, harvest.js) mit Bild (woodlook.js), Ton, Vibration und Anzeige.
   Alle Finger hängen an release() aus ui.js: Moduswechsel, Garage und App-Wechsel lassen Stick und Säge sofort los.
   ===================================================================== */
import { clamp, smooth } from './config.js';
import { map } from './maps.js';
import { blocker } from './physics.js';
import { Player, WALK } from './player.js';
import { Harvest, onBoard } from './harvest.js';
import { $, cam, touch, keys, mode, tap, hold, capture, UP, onRelease, release, readInput, toast, hud, walkLook } from './ui.js';

export const LOOK = { min: -0.5, max: 0.62, far: 2.9, side: 0.56, eye: 1.52 };   // Neigung nach oben und unten (rad), Abstand, Schulter, Augenhöhe
const NAMES = { fell: 'Fällen', cut: 'Ablängen', load: 'Aufladen' }, HOLD = { fell: 'halten', cut: 'halten', load: 'tippen' };

/* Stick: Der Daumen darf auch neben dem Ring aufsetzen. Kleine Bewegungen zählen nicht, außen ist volles Gehtempo */
function initStick() {
  const el = $('stick'), knob = $('knob'); let id = null;
  const set = e => { const r = el.getBoundingClientRect(), R = r.width / 2 * 0.62; let x = (e.clientX - r.left - r.width / 2) / R, y = (e.clientY - r.top - r.height / 2) / R; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } touch.sx = x; touch.sy = -y; knob.style.transform = `translate(${x * R}px, ${y * R}px)`; };
  const off = () => { id = null; touch.sx = touch.sy = 0; knob.style.transform = ''; el.classList.remove('down'); };
  el.addEventListener('pointerdown', e => { e.preventDefault(); if (id !== null) return; id = e.pointerId; capture(el, id); el.classList.add('down'); set(e); });
  el.addEventListener('pointermove', e => { if (e.pointerId === id) set(e); });
  for (const n of UP) el.addEventListener(n, e => { if (e.pointerId === id) off(); });
  onRelease(off);
}

/* game.harvest, game.world und game.mud wechseln mit der Karte, deshalb immer frisch lesen */
export function createFoot(game, { car, save, sound, haptics }) {
  const player = new Player(), view = { yaw: 0, pitch: 0.12, side: LOOK.side, far: LOOK.far, ease: 0 };
  let work = 0, spent = false, was = 0, poke = false, infoT = 0, buzzT = 0, near = false, ring = -1, text = '', wood = -1, spec = null;
  const act = $('act'), bar = $('ring');

  /* ---------- Was beim Holzmachen zu hören, zu sehen und zu fühlen ist ---------- */
  function hear(name, x, y, z, what) {
    const fx = game.world.effects;
    if (name === 'crack') sound.event('fell', 0.95);
    else if (name === 'felled') { save.felled(); haptics.buzz('fell'); fx.burst(x, y + 3, z, what.dx * 1.5, what.dz * 1.5, 10, 0); }
    else if (name === 'thud') { const f = Math.sin(what.a) * what.len; sound.event('thud', 1); sound.event('rustle', 0.8); haptics.buzz('thud'); fx.burst(what.x + what.dx * f * 0.35, y, what.z + what.dz * f * 0.35, what.dx * f * 0.65, what.dz * f * 0.65, 46, 9); }
    else if (name === 'bucked') { sound.event('log', 0.6); fx.burst(x - what.dx * 2.6, y, z - what.dz * 2.6, what.dx * 5.2, what.dz * 5.2, 20, 0); }
    else if (name === 'loaded') { sound.event('log', 0.9, 0.92 + 0.16 * (what.slot % 3) / 2); haptics.buzz('load'); }
  }

  /* ---------- Aus- und Einsteigen ---------- */
  const calm = () => Math.abs(car.speed) * 3.6 < 2 && Math.hypot(car.v[0], car.v[2]) < 0.6 && !(car.winch.anchor && car.winch.load > 0.6);
  function leave() {
    if (player.on || map.home) return false;
    if (!calm()) { toast(car.winch.anchor && car.winch.load > 0.6 ? 'Das Seil steht unter Zug. Erst nachlassen.' : 'Erst anhalten, dann aussteigen'); return false; }
    if (!player.leave(car, game.mud)) { toast('Hier ist kein fester Platz zum Aussteigen'); return false; }
    release(); mode.foot = true; car.handbrake = true; readInput(car); document.body.classList.add('foot'); spec = car.spec; work = 0; spent = false; was = 0;
    const h = game.harvest; let best = 26, yaw = player.yaw; for (const t of h.trees) if (t.state < 3) { const d = Math.hypot(t.x - player.p[0], t.z - player.p[2]); if (d < best) { best = d; yaw = Math.atan2(t.x - player.p[0], t.z - player.p[2]); } }
    view.yaw = yaw; view.pitch = 0.12; view.ease = 0; view.far = LOOK.far; view.side = LOOK.side; infoT = 1; sound.setFoot(true);
    if (!save.wood.trees) toast(h.distance(player.p[0], player.p[2]) < 40 ? 'Bäume mit rotem Band darfst du fällen' : 'Holzeinschläge haben ein Schild und Bäume mit rotem Band', 4500);
    return true;
  }
  /* Zurück ans Steuer. quiet: ohne Bedingung (Reset, Kartenwechsel) */
  function board(quiet = false) {
    if (!player.on) return false; if (!quiet && player.toCar(car) > WALK.reach) { toast('Geh näher ans Fahrzeug'); return false; }
    game.harvest.finish(); release(); player.on = false; mode.foot = false; car.handbrake = false; work = 0; document.body.classList.remove('foot'); sound.setFoot(false); sound.saw(0); progress(0);
    cam.yaw = car.yaw(); cam.off = 0; cam.pitch = 0; readInput(car); hud(car); return true;
  }

  /* ---------- Anzeige ---------- */
  function progress(p) { const n = Math.round(p * 100); if (n === ring) return; ring = n; bar.style.strokeDashoffset = 100 - n; bar.style.opacity = n ? 1 : 0; }
  function info() {
    const h = game.harvest, A = h.act, kind = A.kind, d = h.distance(player.p[0], player.p[2]), full = car.trailer.room + (car.bed ? car.bed.maxLogs : 0), n = onBoard(car), away = player.toCar(car), close = away < WALK.reach;
    if (close !== near) { near = close; $('bEnter').classList.toggle('off', !near); $('bEnter').setAttribute('aria-disabled', !near); }
    const t = h.moving ? 'Achtung|Baum fällt' : h.lift ? 'Aufladen|Stamm schwebt' : kind ? NAMES[kind] + '|' + (A.why || HOLD[kind]) : (d < 60 ? `Säge|${Math.max(1, Math.round(d))} m bis zum Holz` : 'Säge|kein Einschlag hier');
    if (t !== text) { text = t; const [a, b] = t.split('|'); $('actT').textContent = a; $('actS').textContent = b; act.classList.toggle('off', !kind || !!A.why); act.setAttribute('aria-disabled', !kind); }
    const w = full ? `${n} / ${full} Stämme geladen` : car.trailer.on ? 'Anhänger ist schon beladen' : 'Kein Anhänger für Holz'; if (w !== wood) { wood = w; $('fWood').textContent = w; }
    $('fCar').textContent = close ? 'Am Fahrzeug' : `${Math.round(away)} m zum Fahrzeug`;
  }

  /* ---------- Ein Bild zu Fuß ---------- */
  function step(dt) {
    const h = game.harvest; if (spec !== car.spec) { spec = car.spec; player.refit(car); }
    const pressed = touch.act || keys.Space || poke ? 1 : 0, edge = pressed && !was; was = pressed; poke = false; if (!pressed) spent = false; work = 0;
    const mx = clamp(touch.sx + (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0), -1, 1), my = clamp(touch.sy + (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0), -1, 1);
    if (keys.ArrowLeft) view.yaw += dt * 1.6; if (keys.ArrowRight) view.yaw -= dt * 1.6;
    const A = h.offer(player.p[0], player.p[2], car);
    if (pressed && !spent) {
      if (A.kind === 'fell' || A.kind === 'cut') {
        const t = A.tree, fell = A.kind === 'fell'; work = fell ? 1 : 2; let x = t.x, z = t.z, y = t.y + t.cut;
        if (!fell) { const f = Math.sin(t.a), s = clamp((player.p[0] - t.x) * t.dx + (player.p[2] - t.z) * t.dz, 0.4, t.len * 0.8); x += t.dx * s; z += t.dz * s; y = map.hardHeight(x, z) + 0.35; }
        player.face(x, z, dt); const p = h.saw(dt, player.p[0], player.p[2], car), dx = player.p[0] - x, dz = player.p[2] - z, l = Math.hypot(dx, dz) || 1;
        game.world.effects.chips(x + dx / l * t.r, y, z + dz / l * t.r, dx / l * 0.5 - dz / l * 0.8, dz / l * 0.5 + dx / l * 0.8, dt); if ((buzzT += dt) > 0.24) { buzzT = 0; haptics.buzz('saw'); }
        progress(p); if (p >= 1) { spent = true; progress(0); work = 0; infoT = 1; }
      } else if (A.kind === 'load') { if (A.why) { if (edge) toast(A.why, 2600); } else if (!h.lift && h.load(car)) infoT = 1; }
    }
    if (!work) { h.settle(dt); progress(A.tree ? A.tree.saw : 0); }
    if (h.lift) { player.face(h.lift.x, h.lift.z, dt); progress(h.lift.t); }
    player.step(dt, mx, my, view.yaw, car, game.mud, h.under(player.p[0], player.p[2]), work > 0);
    sound.saw(work ? 2 : 1); if ((infoT += dt) > 0.12) { infoT = 0; info(); }
  }

  /* ---------- Schulterkamera ----------
     Hinter dem Spieler, leicht über der Schulter. Steht dort das Auto oder ein Stamm, wechselt sie die Schulter oder rückt heran. */
  const clear = (x, y, z, ex, ey, ez) => !player.inside(x, z, car, 0.45) && !blocker(car.obst, x, y, z, ex, ey, ez, 0.16, null);
  function camera(c, dt) {
    const p = player.p, s = Math.sin(view.yaw), k = Math.cos(view.yaw), cp = Math.cos(view.pitch), sp = Math.sin(view.pitch), eye = p[1] + LOOK.eye; let far = 0.95, side = view.side > 0 ? 1 : -1, found = false;
    for (let f = LOOK.far; f > 0.9 && !found; f -= 0.65) for (let n = 0; n < 2 && !found; n++) { const e = n ? -side : side, x = p[0] - s * cp * f - k * LOOK.side * e, z = p[2] - k * cp * f + s * LOOK.side * e; if (clear(x, eye + sp * f + 0.12, z, p[0], eye - 0.1, p[2])) { found = true; far = f; side = e; } }
    const q = 1 - Math.exp(-dt * 5); view.side += (side * LOOK.side - view.side) * q; view.far += (far - view.far) * (far < view.far ? 1 - Math.exp(-dt * 12) : q * 0.6); view.ease = Math.min(1, view.ease + dt / 1.1);
    const x = p[0] - s * cp * view.far - k * view.side, z = p[2] - k * cp * view.far + s * view.side, y = Math.max(eye + sp * view.far + 0.12, map.hardHeight(x, z) + 0.35), a = Number.isNaN(cam.x) ? 1 : 1 - Math.exp(-dt * (3.4 + 16 * view.ease * view.ease)), b = Number.isNaN(cam.x) ? 1 : 1 - Math.exp(-dt * (4 + 16 * view.ease * view.ease));
    if (Number.isNaN(cam.x)) { cam.x = x; cam.y = y; cam.z = z; } cam.x += (x - cam.x) * a; cam.y += (y - cam.y) * a; cam.z += (z - cam.z) * a;
    const T = 3.2; cam.tx += (p[0] + s * cp * T - k * view.side * 0.55 - cam.tx) * b; cam.ty += (eye - 0.16 - sp * T - cam.ty) * b; cam.tz += (p[2] + k * cp * T + s * view.side * 0.55 - cam.tz) * b;
    cam.y = Math.max(cam.y, map.hardHeight(cam.x, cam.z) + 0.3); c.position.set(cam.x, cam.y, cam.z); c.lookAt(cam.tx, cam.ty, cam.tz);
  }
  /* Wischen: waagerecht frei, senkrecht begrenzt. Doppeltipp schaut wieder geradeaus */
  walkLook((dx, dy) => { view.yaw -= dx * 0.0062; view.pitch = clamp(view.pitch + dy * 0.0046, LOOK.min, LOOK.max); }, () => { view.pitch = 0.12; });

  initStick(); hold(act, v => { touch.act = v; if (v) poke = true; }); onRelease(() => { poke = false; });   // poke: auch ein Tipp, der kürzer als ein Bild ist, zählt
  tap($('bOut'), leave); tap($('bEnter'), () => board());
  addEventListener('keydown', e => { if (e.code === 'Enter' && !e.repeat && !map.home && $('garage').hidden && document.activeElement?.tagName !== 'BUTTON') player.on ? board() : leave(); });

  let ready = null;
  return {
    player, view, hear, leave, board, step, camera,
    get on() { return player.on; }, get work() { return work; },
    /* Knopf „Aussteigen“: hervorgehoben, sobald das Fahrzeug ruhig steht */
    button() { const on = calm(); if (on === ready) return; ready = on; const b = $('bOut'); b.setAttribute('aria-disabled', !on); b.classList.toggle('ready', on); },
    /* Mitte für Schatten und Wald: beim Spieler, solange er in der Nähe ist mit dem Fahrzeug im Bild */
    middle(out) { const d = Math.hypot(player.p[0] - car.p[0], player.p[2] - car.p[2]), k = 0.45 * (1 - smooth(5, 15, d)); for (let n = 0; n < 3; n++) out[n] = player.p[n] + (car.p[n] - player.p[n]) * k; return out; }
  };
}
