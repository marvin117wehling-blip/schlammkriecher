/* Prüft Wald, Unterholz und Fahrzeugräder ohne Browser: node tests/wald.mjs
   Freier Fahrkorridor, freier Blick der Verfolgerkamera durch die echten Zweige, Räder in den Radhäusern. */
import { CROWNS, scatter, trees } from '../js/forest.js';
import { ARCH, tyreBuild } from '../js/vehicles.js';
import { Build } from '../js/geo.js';
import { CARS, SHOP, buildSpec } from '../js/config.js';
import { MudField } from '../js/mudpatch.js';
import { Vehicle, blocker } from '../js/physics.js';
import { createAnchors, anchorObstacles } from '../js/world.js';
import * as T from '../js/track.js';

let bad = 0;
const check = (ok, text, info = '') => { if (!ok) bad++; console.log(`  ${ok ? 'ok  ' : 'FEHL'} ${text}${info ? '  – ' + info : ''}`); };
const beyond = (x, z) => Math.max(x - T.edgeL(z), T.edgeR(z) - x), way = z => z > 60 && z < 123 ? T.bypassX(z) : T.pathX(z), crest = z => z > 230 ? T.at(z, T.crestU(z)) : way(z);

/* ---------- Bewuchs ---------- */
console.log('Bewuchs');
const plants = scatter(), wood = trees();
{
  const min = (l, f) => l.reduce((m, o) => Math.min(m, f(o)), 99), again = scatter();
  check(JSON.stringify(again) === JSON.stringify(plants), 'jedes Mal derselbe Wald', `${plants.grass.length} Grasbüschel, ${plants.fern.length} Farne, ${plants.log.length} liegende Stämme`);
  check(plants.grass.length > 2000 && plants.fern.length > 400 && plants.log.length > 10, 'genug Bewuchs gefunden');
  check(min(plants.grass, o => T.trailDist(o.x, o.z)) > 2.3 && min(plants.fern, o => T.trailDist(o.x, o.z)) > 2.9, 'Fahrspuren bleiben frei', `Gras ab ${min(plants.grass, o => T.trailDist(o.x, o.z)).toFixed(2)} m, Farn ab ${min(plants.fern, o => T.trailDist(o.x, o.z)).toFixed(2)} m neben der Spurmitte`);
  check([...plants.grass, ...plants.fern].every(o => T.pitDepth(o.x, o.z) === 0 && T.mudDepth(o.x, o.z) === 0), 'nichts wächst im Schlamm');
  // Das Auto kommt bis OFFROAD über den Korridor hinaus und ist dort noch halb so breit wie lang
  let near = 99; for (const o of plants.log) for (let t = -1; t <= 1; t += 0.1) near = Math.min(near, beyond(o.x + o.dx * t, o.z + o.dz * t)); check(near > T.OFFROAD + 1, 'liegende Stämme ohne Hindernis sind unerreichbar', `nächster ${near.toFixed(1)} m außerhalb, Auto kommt bis ${T.OFFROAD} m`);
  const kinds = wood.reduce((n, o) => (n[o.kind] = (n[o.kind] || 0) + 1, n), {}); check(wood.length === T.SCENERY.pine.length + T.SCENERY.spruce.length && kinds.birch > 50 && kinds.pine > kinds.birch, 'jeder Baum steht auf seinem Platz aus track.js', Object.entries(kinds).map(([k, n]) => `${n} ${k}`).join(', '));
}

/* ---------- Blick der Kamera ---------- */
console.log('Blick der Verfolgerkamera');
{
  globalThis.innerWidth = 844; globalThis.innerHeight = 390;
  const { cam, moveCam, snapCam } = await import('../js/ui.js'), eye = { position: { set() {} }, lookAt() {} }, anchors = createAnchors(T.ANCHORS), obst = [...T.trackObstacles(), ...anchorObstacles(anchors)];
  const crown = {}; for (const k in CROWNS) { const b = new Build(); CROWNS[k](b, true); crown[k] = b.pos; }
  /* Kronen als Dreiecke in der Welt, abschnittweise abgelegt */
  const grid = new Map(), low = [];
  for (const o of [...wood.filter(o => o.near), ...anchors.filter(a => a.type === 'tree').map(a => ({ x: a.x, z: a.z, s: 1, yaw: a.x * 1.7 + a.z, kind: 'anchor' }))]) {
    const c = Math.cos(o.yaw) * o.s, s = Math.sin(o.yaw) * o.s, y = T.hardHeight(o.x, o.z) + (o.lift || 0), P = crown[o.kind], W = new Float64Array(P.length); let foot = 99;
    for (let i = 0; i < P.length; i += 3) { W[i] = o.x + P[i] * c + P[i + 2] * s; W[i + 1] = y + P[i + 1] * o.s; W[i + 2] = o.z - P[i] * s + P[i + 2] * c; foot = Math.min(foot, W[i + 1] - y); }
    if (o.kind !== 'spruce') low.push(foot + (o.lift || 0)); const k = Math.floor(o.z / 8); for (let q = k - 1; q <= k + 1; q++) { if (!grid.has(q)) grid.set(q, []); grid.get(q).push({ x: o.x, z: o.z, W }); }
  }
  check(Math.min(...low) > 2.9, 'Kronen am Weg beginnen über der Kamera', `tiefster Zweig ${Math.min(...low).toFixed(1)} m über dem Boden`);
  const cut = (W, a, d) => {                                 // Strecke a → a + d gegen alle Dreiecke (Möller-Trumbore)
    for (let i = 0; i < W.length; i += 9) {
      const e1x = W[i + 3] - W[i], e1y = W[i + 4] - W[i + 1], e1z = W[i + 5] - W[i + 2], e2x = W[i + 6] - W[i], e2y = W[i + 7] - W[i + 1], e2z = W[i + 8] - W[i + 2], px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x, det = e1x * px + e1y * py + e1z * pz; if (Math.abs(det) < 1e-9) continue;
      const tx = a[0] - W[i], ty = a[1] - W[i + 1], tz = a[2] - W[i + 2], u = (tx * px + ty * py + tz * pz) / det; if (u < 0 || u > 1) continue; const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x, v = (d[0] * qx + d[1] * qy + d[2] * qz) / det; if (v < 0 || u + v > 1) continue;
      const t = (e2x * qx + e2y * qy + e2z * qz) / det; if (t > 0 && t < 1) return true;
    }
    return false;
  };
  const bushes = [...T.SCENERY.bush.map(o => ({ x: o.x, z: o.z, r: 0.45 * o.s, top: T.hardHeight(o.x, o.z) + 0.8 * o.s, kind: 'Strauch' })), ...plants.fern.map(o => ({ x: o.x, z: o.z, r: 0.35 * o.s, top: T.hardHeight(o.x, o.z) + 0.4 * o.s, kind: 'Farn' }))];
  const mud = new MudField(T.MUD_TILES), car = new Vehicle(mud, obst, anchors);
  for (const key of ['fourby', 'ural']) for (const cargo of ['none', 'heavy']) for (const [name, line, a, b] of [['ganzer Weg', way, 2, T.GOAL.z], ['Senke', T.pathX, 60, 123], ['Hohlweg, Rillen', T.pathX, 237, 278], ['Hohlweg, Mittelsteg', crest, 237, 278], ['Steilstück', T.pathX, 308, 338], ['Kammlinie', crest, 308, 338]]) {
    if (car.key !== key) car.setCar(key); car.hitch(cargo);
    let rays = 0, leaves = 0, brush = 0, lens = 99; const where = new Set();
    for (let z = a; z < b; z += 0.5) {
      car.place(line(z), z, T.pathYaw(z)); snapCam(car); moveCam(eye, car, 0); const C = [cam.x, cam.y, cam.z], trees = grid.get(Math.floor(z / 8)) || [];
      for (const t of trees) if (Math.hypot(t.x - C[0], t.z - C[2]) < 5) for (let i = 0; i < t.W.length; i += 3) lens = Math.min(lens, Math.hypot(t.W[i] - C[0], t.W[i + 1] - C[1], t.W[i + 2] - C[2]));
      const w = car.wheels, ahead = [line(z + 8), T.hardHeight(line(z + 8), z + 8) + 0.3, z + 8];   // Ziele: Dach, Vorderräder, Spur 8 m voraus
      for (const q of [[car.p[0], car.p[1] + (key === 'ural' ? 1.2 : 0.9), car.p[2]], ...[0, 1].map(i => { const m = car.m, x = w[i].ax, y = w[i].ay - w[i].len, k = w[i].az; return [car.p[0] + m[0] * x + m[1] * y + m[2] * k, car.p[1] + m[3] * x + m[4] * y + m[5] * k, car.p[2] + m[6] * x + m[7] * y + m[8] * k]; }), ahead, ...(car.trailer.on ? [[car.trailer.p[0], car.trailer.p[1] + 0.4, car.trailer.p[2]]] : [])]) {
        const d = [q[0] - C[0], q[1] - C[1], q[2] - C[2]]; rays++; if (trees.some(t => cut(t.W, C, d))) { leaves++; where.add(Math.round(z)); } if (blocker(bushes, ...C, ...q, 0, null)) { brush++; where.add(Math.round(z)); }
      }
    }
    check(leaves === 0 && brush / rays < 0.01 && lens > 0.8, (key === 'ural' ? 'Dreiachser, ' : '') + name + (cargo === 'none' ? '' : ' mit Anhänger'), `${rays} Blicke, durch Zweige ${leaves}, durch Sträucher ${brush}, nächstes Blatt ${lens > 90 ? 'über 5' : lens.toFixed(1)} m vor der Linse${where.size ? ', bei z = ' + [...where].join(' ') : ''}`);
  }
}

/* ---------- Räder ---------- */
console.log('Räder');
{
  for (const key in CARS) {
    const { R, W } = CARS[key], out = []; for (const tread of [0, 0.5, 1]) { const P = tyreBuild(W, R, tread).pos; let r = 0, x = 0; for (let i = 0; i < P.length; i += 3) { r = Math.max(r, Math.hypot(P[i + 1], P[i + 2])); x = Math.max(x, Math.abs(P[i])); } out.push([r, x, P.length / 9]); }
    check(out.every(([r, x]) => Math.abs(r - R) < 0.002 && x < W * 0.58), `${key}: jedes Profil misst genau den Radius der Physik`, out.map(([r, , n]) => `${(r * 100).toFixed(1)} cm/${n} Dreiecke`).join(', '));
    // Volle Einfederung und voller Einschlag, jede Fahrwerksstufe: das Rad bleibt im Radhaus 
    const A = { ...ARCH[key], y: R - CARS[key].comH + ARCH[key].up }; let room = 9;
    SHOP[key].lift.forEach((_, lift) => { const s = buildSpec(key, { tyre: 0, lift, drive: 0, low: 0, air: 0 }); for (const front of [true, false]) {
      const load = s.mass * 9.81 * (front ? s.frontShare : (1 - s.frontShare) / (s.tandem ? 2 : 1)) / 2, H = front ? A.h : ARCH[key].rear || A.h, stat = 0.06 + s.comH - s.R, top = 0.06 - Math.max(0.02, stat + load / s.k[front ? 0 : 1] - s.travel) + (front ? 0 : s.swing || 0);
      for (const st of front ? [0, s.steer] : [0]) for (let a = 0; a <= Math.PI; a += 0.05) { const z = Math.abs(Math.cos(a) * R * Math.cos(st)) + W / 2 * Math.sin(st), y = top + Math.sin(a) * R - A.y; if (y > 0) room = Math.min(room, 1 - ((z / A.r) ** A.p + (y / H) ** A.p) ** (1 / A.p)); }
    } });
    check(room > 0, `${key}: Rad bleibt auch ganz eingefedert und eingeschlagen im Radhaus`, `engste Stelle ${(room * A.r * 100).toFixed(1)} cm Luft`);
  }
}
console.log(bad ? `\n${bad} Prüfung(en) fehlgeschlagen` : '\nAlles in Ordnung'); process.exit(bad ? 1 : 0);
