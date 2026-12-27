/* =====================================================================
   Bootstrapping, Spielschleife, adaptive Qualität
   ===================================================================== */
import { MudField, refreshPatch } from './mudpatch.js';
import { MUD_TILES, ANCHORS, Trip } from './track.js';
import { Vehicle } from './physics.js';
import { Progress } from './progress.js';
import { loadThree, createRenderer, createWorld } from './world.js';
import { drawCar } from './vehicles.js';
import { Sound } from './audio.js';
import { Haptics } from './haptics.js';
import { $, cam, touch, toast, showGas, readInput, hud, snapCam, moveCam, release, initUI, checkTrip, inGarage } from './ui.js';

const STEP = 1 / 240;
/* Obergrenze der Pixel-Ratio je Qualitätsstufe (hoch, mittel, niedrig) */
const MAX_DPR = [1.5, 1.1, 0.85];
let dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR[0]);
let renderer, world, mud, car, trip, save, sound, haptics;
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
function setLevel(n) { level = n; slowT = 0; dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR[n]); resize(); world.setLevel(n); }
function watch(dt) {
  slowT = dt > 1 / 38 ? slowT + dt : Math.max(0, slowT - dt * 0.6);
  if (slowT > 3 && level < 2) setLevel(level + 1);
}
/* Mit Anhänger rückt der Ausschnitt nach hinten, sonst endet der Schatten in der niedrigen Stufe mitten auf der Ladung */
function centre() { const t = car.trailer; if (!t.on) return car.p; for (let n = 0; n < 3; n++) focus[n] = car.p[n] * 0.55 + t.p[n] * 0.45; return focus; }
function advance(dt) {
  if (inGarage()) return;                                    // in der Garage steht die Fahrt still
  readInput(car); acc += dt; let n = 0;
  while (acc >= STEP && n < 16) { car.step(STEP); acc -= STEP; n++; }
  if (n === 16) acc = 0;
  mud.relax(dt);
  for (const p of mud.tiles) if (p.dirty) refreshPatch(mud, p);
  world.effects.step(car, dt); drawCar(world, car, dt); moveCam(world.camera, car, dt); world.sky.update(centre(), world.camera); world.forest.update(car.p); world.rope(car, dt); showGas(car.input.gas);
  const hit = car.hit, rub = car.rub, bump = car.bump; car.hit = car.rub = car.bump = 0;   // Aufprall, Schleifen, Durchschlag seit dem letzten Bild
  sound.update(car, dt, hit, rub, bump); if (hit > 0.6) haptics.buzz('hit');
  if ((hudT += dt) > 0.1) { hudT = 0; hud(car); checkTrip(trip, car, save, haptics); }
}
const render = () => renderer.render(world.scene, world.camera);
function frame(t) {
  requestAnimationFrame(frame);
  if (inGarage() && !sizeDirty) { lastT = t; return; }
  if (sizeDirty) resize();
  const real = lastT ? (t - lastT) / 1000 : 1 / 60; lastT = t;
  if (real < 0.5) watch(real);
  advance(Math.min(real, 0.066));
  render();
}

const storage = () => { try { return window.localStorage; } catch (_) { return null; } };   // kann im privaten Modus gesperrt sein

async function boot() {
  const t0 = performance.now(); let t1 = t0, fail = 'Three.js konnte nicht geladen werden. Bitte Internetverbindung prüfen und die Seite neu laden.';
  try {
    await loadThree();
    fail = 'Dieser Browser stellt kein WebGL bereit. Bitte in Chrome oder Safari öffnen.';
    t1 = performance.now(); renderer = createRenderer($('view'));
    fail = 'Beim Start ist ein Fehler aufgetreten. Bitte die Seite neu laden.';
    mud = new MudField(MUD_TILES);
    world = createWorld(mud, renderer, { anchors: ANCHORS });
    $('view').addEventListener('webglcontextrestored', () => world.sky.rebake());
    if (navigator.deviceMemory <= 3) setLevel(1);            // schwache Android-Geräte beginnen gleich eine Stufe tiefer
    car = new Vehicle(mud, world.obstacles, world.anchors);
    trip = new Trip(); save = new Progress(storage()); sound = new Sound(storage()); haptics = new Haptics(storage());
    initUI({ car, mud, trip, models: world.models, trailer: world.trailer, save, sound, haptics }); sound.listen(window);
  } catch (e) { $('msg').textContent = fail; throw e; }

  const quiet = on => sound.pause('hidden', on);
  addEventListener('pagehide', () => quiet(true)); addEventListener('pageshow', () => quiet(document.hidden));
  document.addEventListener('visibilitychange', () => { quiet(document.hidden); release(); car.winch.detach(); car.halt(); hud(car); lastT = 0; });
  // Nur vormerken: Größe direkt vor dem nächsten Bild ändern, sonst blitzt die Fläche leer auf
  new ResizeObserver(() => { sizeDirty = true; }).observe($('view'));
  resize(); snapCam(car); hud(car);
  for (const p of mud.tiles) refreshPatch(mud, p);
  moveCam(world.camera, car, 0); drawCar(world, car, 0); world.sky.update(centre(), world.camera); world.forest.update(car.p);
  // Alle Shader auf einmal anstoßen und im Hintergrund übersetzen lassen, solange noch der Ladehinweis steht. Meldet der Treiber nichts, geht es nach 6 s trotzdem weiter.
  const t2 = performance.now();
  if (renderer.extensions.has('KHR_parallel_shader_compile')) await Promise.race([renderer.compileAsync(world.scene, world.camera).catch(() => {}), new Promise(r => setTimeout(r, 6000))]);
  else renderer.compile(world.scene, world.camera);
  render();
  Object.assign(world.boot, { first: performance.now() - t2, total: performance.now() - t0 });
  $('msg').hidden = true;
  toast(save.notice || 'Folge dem Forstweg zur Hütte. Kein Zeitdruck.', 5000);
  if (location.hash === '#test') window.__t = { car, mud, trip, save, sound, haptics, world, renderer, advance, touch, cam, render, setLevel };
  else requestAnimationFrame(frame);
}
boot();
