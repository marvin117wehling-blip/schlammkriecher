/* =====================================================================
   Bootstrapping, Spielschleife, adaptive Qualität
   ===================================================================== */
import { MudField, refreshPatch } from './mudpatch.js';
import { MUD_TILES, ANCHORS, Trip } from './track.js';
import { Vehicle } from './physics.js';
import { loadThree, createRenderer, createWorld, drawCar } from './world.js';
import { $, cam, touch, toast, showGas, readInput, hud, snapCam, moveCam, release, initUI, progress } from './ui.js';

const STEP = 1 / 240;
const MAX_DPR = 1.5;
let dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
let renderer, world, mud, car, trip;
let lastT = 0, acc = 0, hudT = 0, sizeDirty = false;

function resize() {
  sizeDirty = false;
  // Maß ist die Zeichenfläche selbst: innerWidth/innerHeight sind auf iOS nach dem Drehen oft veraltet
  const { camera } = world, w = $('view').clientWidth, h = $('view').clientHeight; if (!w || !h) return;
  renderer.setPixelRatio(dpr); renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.fov = w > h ? 46 : 62; camera.updateProjectionMatrix();
}

/* Qualität automatisch senken, falls das Gerät nicht mithält */
let slowT = 0, level = 0;
function watch(dt) {
  slowT = dt > 1 / 38 ? slowT + dt : Math.max(0, slowT - dt * 0.6);
  if (slowT > 3 && level < 2) { level++; slowT = 0; if (level === 1) { dpr = Math.min(dpr, 1); resize(); } else world.sun.castShadow = false; }
}
function advance(dt) {
  readInput(car); acc += dt; let n = 0;
  while (acc >= STEP && n < 16) { car.step(STEP); acc -= STEP; n++; }
  if (n === 16) acc = 0;
  mud.relax(dt);
  for (const p of mud.tiles) if (p.dirty) refreshPatch(mud, p);
  world.spray(car, dt); drawCar(world, car, dt); moveCam(world.camera, car, dt); world.rope(car, dt); showGas(car.input.gas);
  if ((hudT += dt) > 0.1) { hudT = 0; hud(car); progress(trip, car); }
}
const render = () => renderer.render(world.scene, world.camera);
function frame(t) {
  requestAnimationFrame(frame);
  if (sizeDirty) resize();
  const real = lastT ? (t - lastT) / 1000 : 1 / 60; lastT = t;
  if (real < 0.5) watch(real);
  advance(Math.min(real, 0.066));
  render();
}

async function boot() {
  let fail = 'Three.js konnte nicht geladen werden. Bitte Internetverbindung prüfen und die Seite neu laden.';
  try {
    await loadThree();
    fail = 'Dieser Browser stellt kein WebGL bereit. Bitte in Chrome oder Safari öffnen.';
    renderer = createRenderer($('view'));
    fail = 'Beim Start ist ein Fehler aufgetreten. Bitte die Seite neu laden.';
    mud = new MudField(MUD_TILES);
    world = createWorld(mud, { anchors: ANCHORS });
    car = new Vehicle(mud, world.obstacles, world.anchors);
    trip = new Trip();
    initUI({ car, mud, trip, models: world.models });
  } catch (e) { $('msg').textContent = fail; throw e; }

  document.addEventListener('visibilitychange', () => { release(); car.winch.detach(); hud(car); lastT = 0; });
  // Nur vormerken: Größe direkt vor dem nächsten Bild ändern, sonst blitzt die Fläche leer auf
  new ResizeObserver(() => { sizeDirty = true; }).observe($('view'));
  resize(); snapCam(car); hud(car);
  $('msg').hidden = true;
  toast('Folge dem Forstweg zur Hütte. Kein Zeitdruck.', 5000);
  if (location.hash === '#test') window.__t = { car, mud, trip, world, renderer, advance, touch, cam, render };
  else requestAnimationFrame(frame);
}
boot();
