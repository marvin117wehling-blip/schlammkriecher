/* =====================================================================
   Bootstrapping, Kartenwechsel, Spielschleife, adaptive Qualität
   ===================================================================== */
import { MudField, refreshPatch } from './mudpatch.js';
import { map, useMap, HOME } from './maps.js';
import { Vehicle } from './physics.js';
import { Progress } from './progress.js';
import { loadThree, createRenderer, createWorld } from './world.js';
import { drawCar } from './vehicles.js';
import { Sound } from './audio.js';
import { Haptics } from './haptics.js';
import { $, cam, touch, toast, showGas, readInput, hud, snapCam, moveCam, release, initUI, checkTrip, inGarage } from './ui.js';
import { createHub, prepareYard, takeDirt, giveDirt } from './hub.js';
import { Harvest, unload } from './harvest.js';
import { createFoot } from './foot.js';

const STEP = 1 / 240;
/* Obergrenze der Pixel-Ratio je Qualitätsstufe (hoch, mittel, niedrig) */
const MAX_DPR = [1.5, 1.1, 0.85];
let dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR[0]);
/* game: alles, was zur geladenen Karte gehört und beim Wechsel neu entsteht. ui.js liest daraus. */
const game = { mud: null, world: null, trip: null, harvest: null };
let renderer, world, mud, car, trip, save, sound, haptics, enter, hub, foot, harvest, busy = false;
let lastT = 0, acc = 0, hudT = 0, sizeDirty = false;
const focus = [0, 0, 0];                                     // Mitte des Schattenausschnitts

function resize() {
  sizeDirty = false;
  // Maß ist die Zeichenfläche selbst: innerWidth/innerHeight sind auf iOS nach dem Drehen oft veraltet
  const { camera } = world, w = $('view').clientWidth, h = $('view').clientHeight; if (!w || !h) return;
  renderer.setPixelRatio(dpr); renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.fov = w > h ? 46 : 62; camera.updateProjectionMatrix();
}

/* Qualität automatisch senken, falls das Gerät nicht mithält: erst Auflösung und Schatten, dann Klarlack, Pfützen und Relief.
   Es geht nur abwärts: ein Zurückschalten würde die Shader neu übersetzen und wieder ruckeln. */
let slowT = 0, level = 0;
function setLevel(n) { level = n; slowT = 0; dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR[n]); resize(); world.setLevel(n); hub?.wake(); }
function watch(dt) {
  slowT = dt > 1 / 38 ? slowT + dt : Math.max(0, slowT - dt * 0.6);
  if (slowT > 3 && level < 2) setLevel(level + 1);
}
/* Mit Anhänger rückt der Ausschnitt nach hinten, sonst endet der Schatten in der niedrigen Stufe mitten auf der Ladung */
function centre() { if (foot.on) return foot.middle(focus); const t = car.trailer; if (!t.on) return car.p; for (let n = 0; n < 3; n++) focus[n] = car.p[n] * 0.55 + t.p[n] * 0.45; return focus; }
function advance(dt) {
  if (inGarage() || busy) return;                                    // in der Garage steht die Fahrt still
  const shadow = renderer.shadowMap;
  if (hub.viewing) { shadow.autoUpdate = false; if (hub.step(dt)) shadow.needsUpdate = true; world.forest.update(car.p); sound.update(car, dt, 0, 0); return; }   // Hof: Schatten nur neu, wenn sich etwas bewegt
  shadow.autoUpdate = true;
  readInput(car); acc += dt; let n = 0;
  while (acc >= STEP && n < 16) { car.step(STEP); acc -= STEP; n++; }
  if (n === 16) acc = 0;
  mud.relax(dt);
  for (const p of mud.tiles) if (p.dirty) refreshPatch(mud, p);
  world.effects.step(car, dt); world.river.step(car, dt); drawCar(map.home ? hub.stage : world, car, dt);
  if (foot.on) { foot.step(dt); foot.camera(world.camera, dt); } else moveCam(world.camera, car, dt);
  harvest.step(dt); world.lumber.step(harvest, car, foot.player, dt, foot.work); const at = foot.on ? foot.player.p : car.p;
  world.sky.update(centre(), world.camera); world.forest.update(at); world.trim(at); world.rope(car, dt); showGas(car.input.gas);
  const hit = car.hit, rub = car.rub, bump = car.bump; car.hit = car.rub = car.bump = 0;   // Aufprall, Schleifen, Durchschlag seit dem letzten Bild
  sound.update(car, dt, hit, rub, bump); if (hit > 0.6 && !foot.on) haptics.buzz('hit');
  if ((hudT += dt) > 0.1) { hudT = 0; if (!foot.on) hud(car); if (!map.home) { foot.button(); checkTrip(trip, car, save, haptics, sold); } }
  if (map.home) hub.drive(dt);
}
const sold = () => { sound.event('log', 1); sound.event('log', 0.7, 0.88); };   // eigenes Holz am Ziel abgeladen
const render = () => renderer.render(world.scene, world.camera);
function frame(t) {
  requestAnimationFrame(frame);
  if (busy || inGarage() && !sizeDirty) { lastT = t; return; }
  if (sizeDirty) resize();
  const real = lastT ? (t - lastT) / 1000 : 1 / 60; lastT = t;
  if (real < 0.5) watch(real);
  advance(Math.min(real, 0.066));
  render();
}

const storage = () => { try { return window.localStorage; } catch (_) { return null; } };   // kann im privaten Modus gesperrt sein

/* Baut Schlamm, Welt und Fahrtverlauf der Karte key. Die Texturen gelten für alle Karten und werden nur einmal gerechnet. */
function build(key) {
  const tex = world?.tex; if (key === HOME) prepareYard(save); useMap(key); if (world) { world.dispose(); world = null; }
  mud = game.mud = new MudField(map.tiles); world = game.world = createWorld(mud, renderer, { anchors: map.anchors, tex }); trip = game.trip = new map.Trip(); harvest = game.harvest = new Harvest(world.obstacles, (...a) => foot?.hear(...a));
}
/* Erstes Bild: Schlammflächen füllen und alle Shader auf einmal anstoßen. Sie übersetzen im Hintergrund, solange noch der Ladehinweis steht.
   Meldet der Treiber nichts, geht es nach 6 s trotzdem weiter. */
async function warm() {
  resize(); snapCam(car); hud(car); acc = 0;
  for (const p of mud.tiles) refreshPatch(mud, p);
  renderer.shadowMap.autoUpdate = true; hub.enter(); if (!hub.viewing) moveCam(world.camera, car, 0); drawCar(map.home ? hub.stage : world, car, 0); world.sky.update(centre(), world.camera); world.forest.update(car.p); world.trim(car.p);
  const t = performance.now();
  if (renderer.extensions.has('KHR_parallel_shader_compile')) await Promise.race([renderer.compileAsync(world.scene, world.camera).catch(() => {}), new Promise(r => setTimeout(r, 6000))]);
  else renderer.compile(world.scene, world.camera);
  render(); world.boot.first = performance.now() - t; lastT = 0; slowT = 0;
}
/* Kartenwechsel ohne Neuladen der Seite. Solange steht der Ladehinweis darüber, und die Fahrt ruht. */
async function loadMap(key = save.map, text = key === HOME ? 'Zurück zum Hof …' : 'Karte wird geladen …') {
  if (busy) return; busy = true; const t0 = performance.now(), msg = $('msg'); foot.board(true); release(); car.winch.detach(); car.halt(); save.stock(unload(car));   // eigenes Holz kommt mit auf den Hof
  msg.textContent = text; msg.hidden = false; await new Promise(r => setTimeout(r, 60));   // Hinweis erst zeichnen lassen
  try {
    const kept = key === HOME || map.home ? takeDirt(world) : null;   // vom Hof und zum Hof nimmt das Auto seinen Matsch mit
    build(key); car.enter(mud, world.obstacles, world.anchors); enter(); if (kept) giveDirt(world, kept); if (level) world.setLevel(level);
    await warm(); world.boot.total = performance.now() - t0; msg.hidden = true;
  } catch (e) { msg.textContent = 'Die Karte konnte nicht geladen werden. Bitte die Seite neu laden.'; throw e; } finally { busy = false; }
}

async function boot() {
  const t0 = performance.now(); let t1 = t0, fail = 'Three.js konnte nicht geladen werden. Bitte Internetverbindung prüfen und die Seite neu laden.';
  try {
    await loadThree();
    fail = 'Dieser Browser stellt kein WebGL bereit. Bitte in Chrome oder Safari öffnen.';
    t1 = performance.now(); renderer = createRenderer($('view'));
    fail = 'Beim Start ist ein Fehler aufgetreten. Bitte die Seite neu laden.';
    save = new Progress(storage()); build(save.startHome ? HOME : save.map);
    $('view').addEventListener('webglcontextrestored', () => world.sky.rebake());
    if (navigator.deviceMemory <= 3) setLevel(1);            // schwache Android-Geräte beginnen gleich eine Stufe tiefer
    car = new Vehicle(mud, world.obstacles, world.anchors);
    sound = new Sound(storage()); haptics = new Haptics(storage());
    const ui = initUI(game, { car, save, sound, haptics, onMap: loadMap, onYard: () => hub?.arrange(), onClose: () => hub?.bar(), onWash: () => hub.wash(), onLeave: () => foot?.board(true) }); enter = ui.enter; sound.listen(window);
    foot = createFoot(game, { car, save, sound, haptics });
    hub = createHub(game, { car, save, sound, haptics, go: loadMap, fit: ui.fit, credits: ui.credits });
  } catch (e) { $('msg').textContent = fail; throw e; }

  const quiet = on => sound.pause('hidden', on);
  addEventListener('pagehide', () => quiet(true)); addEventListener('pageshow', () => quiet(document.hidden));
  document.addEventListener('visibilitychange', () => { quiet(document.hidden); release(); car.winch.detach(); car.halt(); hud(car); if (foot.on) sound.saw(1); lastT = 0; });
  // Nur vormerken: Größe direkt vor dem nächsten Bild ändern, sonst blitzt die Fläche leer auf
  new ResizeObserver(() => { sizeDirty = true; }).observe($('view'));
  await warm();
  world.boot.total = performance.now() - t0;
  $('msg').hidden = true;
  toast(save.notice || map.intro, 5000);
  if (location.hash === '#test') window.__t = { hub, foot, car, save, sound, haptics, renderer, advance, touch, cam, render, setLevel, loadMap, get mud() { return mud; }, get trip() { return trip; }, get harvest() { return harvest; }, get world() { return world; }, get map() { return map; } };
  else requestAnimationFrame(frame);
}
boot();
