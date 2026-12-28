/* =====================================================================
   Betrieb auf dem eigenen Hof: Fuhrpark auf den Stellplätzen, ruhige Kamera, Auswahl unten,
   Seitenblatt „Auf Tour“ (Strecke und Ladung) und „Hof ausbauen“, Waschen.
   Zwei Zustände: Ansicht (die Kamera kreist um den Hof, keine Fahrt) und Rangieren (normale Steuerung).
   Plan des Hofs: yard.js, Aussehen: yardlook.js, Preise: BASE in config.js.
   ===================================================================== */
import { BASE, CARS, LUMBER, PAYS, clamp, lerp, buildSpec, cargoOf, woodSale } from './config.js';
import { map, MAPS, HOME } from './maps.js';
import { MudField, refreshPatch } from './mudpatch.js';
import { Vehicle } from './physics.js';
import { drawCar } from './vehicles.js';
import { yard, spot, BAYS, TRAILER_BAY, SHOP, SAW, WASH, UNLOAD } from './yard.js';
import { $, tap, cr, bill, toast, release, readInput, snapCam, LOADS } from './ui.js';

/* Blickziele: Mitte (x, y, z), Abstand, Richtung (0 = von vorn) und Neigung. near = im Hochformat so viel weiter weg */
const VIEW = {
  all: [0.2, 1.1, 5.4, 19.5, 0.1, 0.24], place: [-0.6, 0, 1.5, 19, 0.12, 0.52], shop: [SHOP.x - 0.3, 1.7, SHOP.z - 2, 8.6, -0.2, 0.17], saw: [SAW.x + 1.2, 0.9, SAW.z - 2, 12.5, 0.42, 0.24], wash: [WASH.x, 0.5, WASH.z, 10, -0.3, 0.34],
  starter: [BAYS.starter.x, 0.6, BAYS.starter.z, 8.6, 0.5, 0.2], fourby: [BAYS.fourby.x, 0.8, BAYS.fourby.z, 9, 0.42, 0.2], ural: [BAYS.ural.x, 1, BAYS.ural.z, 10.8, 0.5, 0.2]
};
const FLEET = Object.keys(CARS), IDLE = { draw() {} }, CENTRE = [0, 0, 3];
const RINSE = 1.4;                                           // s – so lange läuft das Abspritzen

/* Vor dem Laden der Karte: Ausbau und Auto aus dem Spielstand übernehmen */
export function prepareYard(save) { yard.base = { ...save.base }; yard.car = save.car; }

/* Matsch an den Autos bleibt beim Wechsel zwischen Strecke und Hof dran. Nur Optik, nichts davon steht im Spielstand */
export function takeDirt(world) { const out = {}, copy = d => ({ body: d.body.slice(), tyre: d.tyre.slice() }); for (const k in world.models) out[k] = copy(world.models[k].dirt); out.trailer = copy(world.trailer.dirt); return out; }
export function giveDirt(world, kept) { for (const k in kept) { const d = k === 'trailer' ? world.trailer.dirt : world.models[k].dirt; d.body.set(kept[k].body); d.tyre.set(kept[k].tyre); } }

/* game wie in ui.js (mud, world, trip). go(key) lädt eine Karte, fit() baut das gewählte Auto ein, credits() frischt den Kontostand im Garagenknopf auf */
export function createHub(game, { car, save, sound, haptics, go, fit, credits }) {
  const parked = {}, stage = { models: null, shade: null, trailer: IDLE }, eye = { x: 0, y: 1, z: 5, d: 24, yaw: 0, pitch: 0.3, pan: 0 }, hand = { yaw: 0, pitch: 0, zoom: 1 };
  let view = true, goal = 'all', sheet = '', awake = 0, clock = 0, rinse = 0, hauled = null, shades = {}, still = matchMedia('(prefers-reduced-motion: reduce)');
  const owned = key => !!save.now.cars[key], wake = (t = 0.6) => { awake = Math.max(awake, t); };

  /* ---------- Fuhrpark ---------- */
  /* Geparkte Autos stehen wirklich auf ihren Federn: Sie sacken kurz mit der echten Fahrphysik ein und werden dann nur noch gezeichnet */
  function rest(v, bay) { v.mud = game.mud; v.place(bay.x, bay.z, bay.yaw); for (let n = 0; n < 420; n++) v.step(1 / 240); }
  function arrange() {
    const { world, mud } = game, { models } = world; yard.car = car.key;
    for (const key of FLEET) {
      const M = models[key], mine = owned(key); M.grp.visible = mine; const here = mine && key !== car.key, S = shades[key] ||= world.contact(); S.mesh.visible = here; if (!here) continue;
      const v = parked[key] ||= new Vehicle(mud, [], []); v.setCar(key, save.loadout(key)); M.setTyre(v.spec.tread); rest(v, BAYS[key]); drawCar({ models, shade: S, trailer: IDLE }, v, 0);
    }
    // Der Anhänger steht mit der gewählten Ladung auf seinem Platz. Ein unsichtbares Auto hält ihn waagerecht
    if (save.cargo === 'none') { if (hauled) hauled.hitch('none'); }
    else { hauled ||= new Vehicle(mud, [], []); hauled.parked = true; hauled.setCar('starter'); hauled.mud = mud; const s = hauled.spec, z = TRAILER_BAY.z - 2 - s.wheelBase * s.frontShare - 0.72; hauled.place(TRAILER_BAY.x, z, TRAILER_BAY.yaw); hauled.hitch(save.cargo); hauled.trailer.stow(save.wood.stock); for (let n = 0; n < 420; n++) hauled.step(1 / 240); }
    world.trailer.draw(hauled || car, 0);
    const heap = save.wood.stock - (hauled ? hauled.trailer.logs : 0); world.lumber.pile(heap);   // eigenes Holz: was nicht auf den leeren Anhänger passt, liegt auf der Abladefläche
    // Hindernisse: Bauten der Karte, dazu alles, was gerade parkt
    const list = world.obstacles, block = (o, r, h, kind, us) => { for (const u of us) { const p = spot(o, 0, u); list.push({ x: p.x, z: p.z, r, top: map.groundHeight(p.x, p.z) + h, kind, anchor: null }); } };
    list.length = 0; list.push(...map.obstacles()); for (const key of FLEET) if (owned(key) && key !== car.key) { const [w, l, h] = CARS[key].size; block(BAYS[key], w * 0.5, h, buildSpec(key).label, [-l * 0.33, 0, l * 0.33]); }
    if (heap > 0) block({ ...UNLOAD, yaw: 0.5 }, 0.8, 0.45, 'Holzstapel', [-0.6, 0.6]);
    if (save.cargo !== 'none') block(TRAILER_BAY, 0.72, 1.1, 'Anhänger', [-0.9, 0.9]);
    for (const p of mud.tiles) if (p.dirty) refreshPatch(mud, p);
    wake(1.2);
  }
  function redraw(dt) {                                      // alle Autos neu zeichnen, solange der Matsch abläuft
    for (const key of FLEET) if (owned(key) && key !== car.key) drawCar({ models: game.world.models, shade: shades[key], trailer: IDLE }, parked[key], dt);
    game.world.trailer.draw(hauled || car, 0);
  }

  /* ---------- Waschen ---------- */
  const dirts = () => { const { models, trailer } = game.world, l = FLEET.filter(owned).map(k => models[k].dirt); if (save.cargo !== 'none') l.push(trailer.dirt); return l; };
  function wash() {
    if (!save.base.wash) return toast(`Erst den Waschplatz bauen (${cr(BASE.wash.stages[1].price)}).`, 3000);
    if (dirts().every(d => d.clean)) return toast('Alle Autos sind schon sauber'); rinse = RINSE; for (const w of car.wheels) w.clog = 0; sound.event('spray', 0.5, 1); if (view) aim('all'); toast('Alle Autos werden abgespritzt');
  }
  const fade = (d, dt) => { const f = Math.exp(-dt * 3.4); let left = 0; for (const a of [d.body, d.tyre]) for (let n = 0; n < a.length; n++) left = Math.max(left, a[n] *= f); if (left < 0.02) d.wash(); };
  function rinsing(dt) {
    // Wer mit dem Auto auf dem Gitterrost steht, wird auch ohne Knopf sauber
    if (!view && save.base.wash && rinse <= 0) { const dx = car.p[0] - WASH.x, dz = car.p[2] - WASH.z, d = game.world.models[car.key].dirt; if (dx * dx + dz * dz < 4 && Math.abs(car.speed) < 0.4 && !d.clean) { rinse = RINSE; sound.event('spray', 0.5, 1); toast('Das Auto wird abgespritzt'); } }
    if (rinse <= 0) return; rinse -= dt; wake(0.3);
    if (view) for (const d of dirts()) { fade(d, dt); if (rinse <= 0) d.wash(); } else { const d = game.world.models[car.key].dirt; fade(d, dt); if (rinse <= 0) d.wash(); for (const w of car.wheels) w.clog = 0; }
    redraw(0); if (rinse <= 0) bar();
  }

  /* ---------- Kamera ---------- */
  function aim(key) { goal = key; hand.yaw = hand.pitch = 0; hand.zoom = 1; }
  function look(camera, dt) {
    const g = VIEW[goal], k = dt > 0 ? 1 - Math.exp(-dt * 2.6) : 1, wide = camera.aspect > 1, sway = still.matches ? 0 : 0.055 * Math.sin(clock * 0.16), low = goal === 'all' ? 1 : 1.12;
    eye.x += (g[0] - eye.x) * k; eye.y += (g[1] - eye.y) * k; eye.z += (g[2] - eye.z) * k; eye.d += (g[3] * hand.zoom * (wide ? clamp(2.1 / camera.aspect, 1, 1.2) : 1.35) - eye.d) * k;
    eye.yaw += (clamp(g[4] + hand.yaw, -1.2, 1.2) - eye.yaw) * (dt > 0 ? 1 - Math.exp(-dt * 7) : 1) * (Math.abs(hand.yaw) > 0 ? 1 : 0.4); eye.pitch += (clamp(g[5] + hand.pitch, 0.07, 0.85) - eye.pitch) * (dt > 0 ? 1 - Math.exp(-dt * 5) : 1);
    eye.pan += ((sheet && wide ? 0.42 : 0) - eye.pan) * k;   // offenes Seitenblatt: das Ziel rückt in die freie linke Hälfte
    const a = eye.yaw + sway, c = Math.cos(eye.pitch), fx = -Math.sin(a), fz = Math.cos(a), s = eye.pan * eye.d * Math.tan(camera.fov * Math.PI / 360) * camera.aspect, tx = eye.x - fz * s, tz = eye.z + fx * s;
    let x = clamp(tx - fx * eye.d * c, -21.5, 21.5), z = clamp(tz - fz * eye.d * c, -20.6, 15); const y = Math.max(eye.y + Math.sin(eye.pitch) * eye.d, map.groundHeight(x, z) + 0.8 * low);
    camera.position.set(x, y, z); camera.lookAt(tx, eye.y, tz);
  }
  /* Ein Finger dreht und neigt, zwei Finger holen den Hof heran, ein Tipp auf ein Auto wählt es */
  function gestures() {
    const el = $('view'), on = new Map(); let gap = 0, moved = 0;
    const spread = () => { const [a, b] = [...on.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    el.addEventListener('pointerdown', e => { if (!map.home || !view) return; if (!on.size) moved = 0; on.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (on.size === 2) { gap = spread(); moved = 99; } });
    el.addEventListener('pointermove', e => {
      const p = on.get(e.pointerId); if (!p) return; const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; moved += Math.abs(dx) + Math.abs(dy);
      if (on.size === 1) { hand.yaw = clamp(hand.yaw + dx * 0.005, -1.3, 1.3); hand.pitch = clamp(hand.pitch + dy * 0.004, -0.4, 0.6); }
      else if (on.size === 2) { const d = spread(); if (gap > 0) hand.zoom = clamp(hand.zoom * gap / d, 0.5, 1.2); gap = d; }
    });
    const up = e => { if (!on.delete(e.pointerId)) return; if (e.type === 'pointerup' && moved < 9 && !sheet) pick(e.clientX, e.clientY); };
    for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(n, up);
  }
  function pick(x, y) {
    const { camera, models } = game.world, r = $('view').getBoundingClientRect(); let best = null, near = 0.13;
    for (const key of FLEET) { if (!owned(key)) continue; const p = models[key].grp.position.clone().project(camera), d = Math.hypot((p.x + 1) / 2 * r.width - (x - r.left), (1 - p.y) / 2 * r.height - (y - r.top)) / r.width; if (p.z < 1 && d < near) { near = d; best = key; } }
    if (best) choose(best);
  }

  /* ---------- Auswahl unten ---------- */
  function choose(key) {
    if (key !== car.key) { if (!save.useCar(key)) return; fit(); const b = BAYS[key]; car.place(b.x, b.z, b.yaw); arrange(); }
    aim(goal === key ? 'all' : key); bar();
  }
  function bar() {
    if (!map.home) return; credits(); $('yCredits').textContent = save.sandbox ? 'Sandbox' : cr(save.credits); const f = BASE.saw.stages[save.base.saw].bonus; $('yInfo').textContent = f ? `Sägewerk: +${Math.round(f * 100)} % auf Holz` : 'Sägewerk bringt Holz-Bonus';
    $('yCars').innerHTML = FLEET.filter(owned).map(k => `<button data-k="${k}" class="${k === car.key ? 'in' : ''}" aria-pressed="${k === car.key}">${buildSpec(k).label}</button>`).join('');
    $('bWash').hidden = !save.base.wash; $('yRoute').textContent = MAPS[save.map].name;
    const n = save.wood.stock, s = woodSale(n, save.base.saw); $('ySell').hidden = !n; document.body.classList.toggle('stock', n > 0); if (n) { $('ySellT').textContent = `${n} ${n === 1 ? 'Stamm' : 'Stämme'} verkaufen`; $('ySellS').textContent = save.sandbox ? 'Sandbox: ohne Verdienst' : `${n} × ${LUMBER.price} Cr${s.extra ? ` + ${s.extra} Cr Sägewerk` : ''}`; }
  }
  /* Eigenes Holz am Sägewerk abladen und verkaufen */
  function sell() {
    const s = save.sellStock(); if (!s) return; arrange(); aim('saw'); bar(); haptics.buzz('goal'); sound.event('log', 1); sound.event('log', 0.7, 0.88);
    toast(save.sandbox ? `${s.logs} Stämme abgeladen. Sandbox: ohne Verdienst.` : bill(s), 6000);
  }

  /* ---------- Ansicht und Rangieren ---------- */
  function setView(on) {
    view = on; document.body.classList.toggle('view', on && map.home === true); if (!map.home) return; release(); readInput(car);
    if (on) { car.v.fill(0); car.w.fill(0); for (const w of car.wheels) w.om = 0; aim('all'); wake(1.2); } else { shut(); snapCam(car); }
    sound.setScene(true, on); bar();
  }
  const drive = () => { setView(false); toast('Rangieren: Fahr durchs Tor, wenn du auf die Strecke willst.', 3500); };

  /* ---------- Seitenblatt ---------- */
  const btn = (act, text, small = '', cls = '', off = false) => `<button data-h="${act}" class="${cls}" aria-disabled="${off}">${text}${small ? `<small>${small}</small>` : ''}</button>`;
  const pay = key => PAYS[key].cp.reduce((a, b) => a + b, PAYS[key].goal);
  const SHEETS = {
    tour: () => {
      const f = save.loadout(), raw = save.car === 'starter' && !f.drive && !f.tyre && !f.low;
      return ['Auf Tour', `<div class="maps">${Object.keys(MAPS).map(k => btn('go ' + k, MAPS[k].name, `${MAPS[k].info}<br><i>rund ${MAPS[k].length} m · ${cr(pay(k))}</i>`, k === save.map ? 'last' : '')).join('')}</div>
        ${raw ? '<p class="text">Tipp: Die Taiga ist hart für den Starter ab Werk.</p>' : ''}
        <h3>Ladung</h3><div class="haul">${LOADS.map(k => btn('cargo ' + k, cargoOf(k).label, k === 'empty' ? `${LUMBER.price} Cr je Stamm` : cargoOf(k).mass ? `+${save.bonus(k, PAYS.forst)} / +${save.bonus(k, PAYS.taiga)} Cr` : 'ohne Anhänger', k === save.cargo ? 'in' : '')).join('')}</div>
        <p class="text">Holz-Bonus am Ziel: Forstweg / Taiga${save.base.saw ? `, Sägewerk mit +${Math.round(BASE.saw.stages[save.base.saw].bonus * 100)} % eingerechnet` : ''}.</p>
        <div class="more">${btn('start', 'Auf dem Hof starten: ' + (save.startHome ? 'an' : 'aus'), '', save.startHome ? 'in' : '')}${btn('sandbox', 'Sandbox: ' + (save.sandbox ? 'an' : 'aus'), '', save.sandbox ? 'in' : '')}</div>`];
    },
    build: () => ['Hof ausbauen', Object.keys(BASE).map(key => {
      const { name, stages } = BASE[key], n = save.base[key], next = stages[n + 1], gain = key === 'saw' && next ? ` <i>+${Math.round(next.bonus * 100)} % auf Holz-Bonus</i>` : '';
      return `<section class="card" data-f="${key}"><h2>${name}<span>${stages.map((_, i) => `<i class="${i <= n && i ? 'on' : i ? '' : 'none'}"></i>`).join('')}</span></h2><p class="now">Jetzt: ${stages[n].name}</p>${next ? `<div class="stage"><p><b>${next.name}</b>${next.info}.${gain}</p>${btn('build ' + key, 'Bauen', cr(next.price), save.credits >= next.price ? 'buy' : 'buy poor')}</div>` : '<p class="done">Fertig ausgebaut</p>'}</section>`;
    }).join('')]
  };
  function show(name) {
    const box = $('sheet'), body = $('sBody'), same = sheet === name, top = same ? body.scrollTop : 0; if (!view) setView(true); sheet = name; const [title, html] = SHEETS[name](); $('sTitle').textContent = title; $('sCredits').textContent = save.sandbox ? 'alles frei' : cr(save.credits); body.innerHTML = html; box.hidden = false; body.scrollTop = top; document.body.classList.add('sheet');
    if (!same) aim(name === 'tour' ? car.key : 'all');
  }
  function shut() { if (!sheet) return; sheet = ''; $('sheet').hidden = true; document.body.classList.remove('sheet'); if (view) aim('all'); }
  async function leave(key) { if (!save.setMap(key)) return; shut(); await go(key); toast(map.intro, 5000); }
  const ACT = {
    go: leave,
    cargo: key => { if (save.setCargo(key)) { arrange(); show('tour'); } },
    start: () => { save.startHome = !save.startHome; show('tour'); toast(save.startHome ? 'Das Spiel beginnt auf dem Hof' : 'Das Spiel beginnt gleich auf der Strecke'); },
    sandbox: async () => { save.setSandbox(!save.sandbox); await go(HOME); show('tour'); toast(save.sandbox ? 'Sandbox an: alles gebaut, ohne Verdienst' : 'Sandbox aus, dein Spielstand ist wieder aktiv', 3500); },
    build: async key => {
      const n = save.base[key] + 1, s = BASE[key].stages[n]; if (!s) return; if (!save.build(key, n)) return toast(`Dafür fehlen noch ${cr(s.price - save.credits)}. Fahr eine Tour, am besten mit Holz.`, 3500);
      haptics.buzz('hook'); sound.event('build', 0.75, 1);
      if (key === 'place') await go(HOME, 'Der Hofplatz wird umgebaut …');   // neuer Boden: Gelände und Schlamm entstehen neu
      else { yard.base[key] = n; game.world.rebuild(key); arrange(); }
      show('build'); aim(key); bar(); toast(s.name + ' ist fertig');
    }
  };
  let opened = 0;
  $('sheet').addEventListener('click', e => {
    if (performance.now() - opened < 350) return; if (e.target.closest('#sClose')) return shut();   // derselbe Tipp darf im frisch geöffneten Blatt nichts auslösen
    const b = e.target.closest('[data-h]'); if (b) { if (b.getAttribute('aria-disabled') !== 'true') { const [act, arg] = b.dataset.h.split(' '); ACT[act](arg); } return; }
    const c = e.target.closest('[data-f]'); if (c) aim(c.dataset.f);
  });
  const flip = name => { opened = performance.now(); if (sheet === name) shut(); else show(name); };
  tap($('yTour'), () => flip('tour')); tap($('bBuild'), () => flip('build')); tap($('yDrive'), drive); tap($('ySell'), sell); tap($('bView'), () => setView(true)); tap($('bWash'), wash);
  tap($('yCars'), e => { const b = e?.target.closest?.('[data-k]'); if (b) choose(b.dataset.k); }); gestures();
  addEventListener('keydown', e => { if (e.code === 'Escape' && sheet) shut(); });

  return {
    stage, wake, arrange, bar, wash, aim, choose,
    get viewing() { return map.home === true && view; },
    /* Nach jedem Kartenwechsel, sobald das Auto steht */
    enter() {
      document.body.classList.toggle('home', map.home === true); shades = {}; stage.models = game.world.models; stage.shade = game.world.shade; for (const k in parked) delete parked[k]; hauled = null; rinse = 0;
      if (map.home) { arrange(); if (save.wood.stock) toast('Dein Holz liegt am Sägewerk bereit zum Verkauf', 4500); setView(true); look(game.world.camera, 0); clock = 0; } else { view = false; shut(); document.body.classList.remove('view'); sound.setScene(false, false); }
    },
    tour() { opened = performance.now(); show('tour'); },
    /* Ansicht: Auto kurz nachfedern lassen, danach bewegt sich nur noch die Kamera. Liefert, ob sich etwas im Bild geändert hat, das Schatten wirft */
    step(dt) {
      clock += dt; const busy = awake > 0; if (busy) { awake -= dt; for (let n = Math.min(16, Math.round(dt * 240)); n > 0; n--) car.step(1 / 240); for (const p of game.mud.tiles) if (p.dirty) refreshPatch(game.mud, p); drawCar(stage, car, dt); }
      rinsing(dt); look(game.world.camera, dt); game.world.sky.update(CENTRE, game.world.camera, !busy); return busy;
    },
    /* Rangieren: läuft zusätzlich zur normalen Fahrt */
    drive(dt) { rinsing(dt); if (game.trip.update(car.p[0], car.p[2]) === 'gate') { this.tour(); toast('Wohin soll es gehen?'); } }
  };
}
