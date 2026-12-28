/* =====================================================================
   Aussehen der Holzarbeit: Farbband am markierten Baum, fallender Stamm, Stumpf, Kurzholz, Schild am Platz und der Waldarbeiter.
   Alles sind wenige InstancedMesh für die ganze Karte. Was noch nicht vorkommt (kein Stumpf, kein Kurzholz), ist unsichtbar und kostet nichts.
   Regeln und Lagen stehen in harvest.js und player.js, THREE kommt von außen.
   ===================================================================== */
import { rgb, clamp, lerp, smooth } from './config.js';
import { map } from './maps.js';
import { Build } from './geo.js';
import { STEM, SCALE, trunkRing, cutFace } from './forest.js';
import { labels, post, OLD } from './props.js';
import { CUT, LOG, LOG_R } from './harvest.js';
import { BED_SLOTS, logSet, growing } from './vehicles.js';
import { UNLOAD } from './yard.js';

const BAND = 0x9c4b2a, list = (n, f) => Array.from({ length: n }, (_, i) => f(i));

export function createWoodLook(THREE, scene, mats, forest, wood) {
  const trees = (map.cuts || []).flatMap(p => p.trees), N = trees.length; if (!N) return { step() {}, meshes: [], pile: map.home ? makePile(THREE, scene, mats, wood) : null };
  const m = new THREE.Matrix4(), t = new THREE.Matrix4(), col = new THREE.Color(), P = new THREE.Vector3(), Q = new THREE.Quaternion(), R = new THREE.Quaternion(), S = new THREE.Vector3(), AX = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), O = new THREE.Vector3(), NONE = new THREE.Matrix4().makeScale(0, 0, 0);
  const pale = o => o.kind === 'birch', white = rgb(0xc9c7bd), tones = Object.fromEntries(Object.keys(STEM).map(k => [k, rgb(STEM[k].hex)]));
  /* n Plätze, am Anfang alle leer. tint färbt je Platz */
  const pool = (geo, mat, n, tint, cast) => {
    const im = new THREE.InstancedMesh(geo, mat, n); im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.frustumCulled = false; im.visible = false; im.receiveShadow = true;
    for (let i = 0; i < n; i++) { im.setMatrixAt(i, NONE); const c = tint(i); im.setColorAt(i, col.setRGB(c[0], c[1], c[2])); }
    scene.add(im); if (cast) wood.push(im); return im;
  };
  const one = [1, 1, 1], bark = i => { const o = trees[i], c = pale(o) ? white : tones[o.kind]; return [c[0] * o.tint, c[1] * o.tint, c[2] * o.tint]; };

  /* Stamm ab dem Schnitt und Stumpf darunter: dieselben Ringe wie die stehenden Bäume, damit beim Umschalten nichts springt */
  const sb = new Build(SCALE.bark); sb.round('y', 0, 0, 2).loft([trunkRing(9, CUT, 0.203, 0.12), trunkRing(9, 1.53, 0.168, 0), trunkRing(9, 4.5, 0.112, 0), trunkRing(9, 9, 0.05, 0)], 0xffffff, false);
  const ub = new Build(SCALE.bark); ub.round('y', 0, 0, 2).loft([trunkRing(9, -0.3, 0.25, 0.7), trunkRing(9, 0.05, 0.224, 0.45), trunkRing(9, CUT, 0.203, 0.12)], 0xffffff, false);
  const cx = 0.05 * Math.sin(CUT * 0.9), cz = 0.05 * Math.cos(CUT * 0.7), foot = new Build(), top = new Build(); cutFace(foot, 'y', cx, CUT, cz, 0.212, 11, -1, 0xc4a67a);
  cutFace(top, 'y', cx, CUT + 0.004, cz, 0.212, 11, 1, 0xc4a67a);
  /* Fallkerbe: ein schmaler, dunkler Bruch quer über der Schnittfläche */
  top.box(cx + 0.03, CUT + 0.012, cz, 0.035, 0.026, 0.36, 0x7a5c38);
  const band = new Build(SCALE.bark); band.round('y', 0, 0, 2).loft([trunkRing(9, 1.22, 0.189, 0), trunkRing(9, 1.46, 0.182, 0)], BAND, false);
  // Kurzholz um den Mittelpunkt, längs z
  const lb = new Build(SCALE.bark), lc = new Build(), turn = p => [-p[2], p[1], p[0]], a = new Build(SCALE.bark), b = new Build();
  a.round('x', 0, 0, 1).loft([-1, -0.4, 0.25, 1].map(k => list(10, i => { const g = i / 10 * Math.PI * 2, r = LOG_R * (1 - 0.035 * k); return [k * LOG / 2, Math.cos(g) * r, Math.sin(g) * r]; })), 0xffffff, false);
  for (const e of [1, -1]) cutFace(b, 'x', e * (LOG / 2 + 0.001), 0, 0, LOG_R * (1 - 0.035 * e) * 0.985, 10, e, 0xc4a67a); lb.add(a, turn); lc.add(b, turn);

  const bands = pool(band.geo(0.5), mats.bark, N, () => one, false), stems = pool(sb.geo(0.5), mats.bark, N, bark, true), feet = pool(foot.geo(), mats.cut, N, () => one, false), stumps = pool(ub.geo(0.5), mats.bark, N, bark, true), tops = pool(top.geo(), mats.cut, N, () => one, false);
  const K = 3 * N, logs = pool(lb.geo(0.5), mats.bark, K, i => bark(Math.floor(i / 3)), true), ends = pool(lc.geo(), mats.cut, K, () => one, false), all = [bands, stems, feet, stumps, tops, logs, ends];
  bands.visible = true; trees.forEach((o, i) => bands.setMatrixAt(i, forest.stem(o)));

  // Holzschild je Platz: klein, neben der Einfahrt
  const sign = new Build(SCALE.wood), text = [];
  for (const p of map.cuts) { const [x, z, yaw] = p.sign, y = map.hardHeight(x, z); post(sign, x, y, z, 0.045, 0.98, OLD, BAND); text.push({ text: 'EINSCHLAG', x: x - Math.sin(yaw) * 0.062, y: y + 0.74, z: z - Math.cos(yaw) * 0.062, w: 0.62, h: 0.17, yaw }, { text: 'EINSCHLAG', x: x + Math.sin(yaw) * 0.062, y: y + 0.74, z: z + Math.cos(yaw) * 0.062, w: 0.62, h: 0.17, yaw: yaw + Math.PI }); }
  const posts = new THREE.Mesh(sign.geo(0.6), mats.wood); posts.castShadow = posts.receiveShadow = true; scene.add(posts); wood.push(posts); labels(THREE, scene, text);

  const crown = new THREE.Matrix4(), seen = new Int8Array(N).fill(0);
  /* Lage eines gefällten Baums: um die Schnittkante gekippt */
  function lay(tr) {
    const o = tr.o, i = tr.n; AX.set(tr.dz, 0, -tr.dx); R.setFromAxisAngle(AX, tr.a); Q.setFromAxisAngle(UP, o.yaw).premultiply(R); O.set(0, -tr.cut, 0).applyQuaternion(R); const k = STEM[o.kind], sr = o.s * k.r / 0.2;
    P.set(tr.x + O.x, tr.y + tr.cut + O.y, tr.z + O.z); m.compose(P, Q, S.set(sr, tr.sy, sr)); stems.setMatrixAt(i, m); feet.setMatrixAt(i, m); bands.setMatrixAt(i, m);
    // Am Boden drücken sich die Äste der Krone zusammen
    const flat = smooth(1.1, 1.5, tr.a); O.set(0, o.lift - tr.cut, 0).applyQuaternion(R); P.set(tr.x + O.x, tr.y + tr.cut + O.y + 0.12 * flat, tr.z + O.z); S.setScalar(o.s); crown.compose(P, Q, S);
    if (flat > 0) { t.makeTranslation(-P.x, -P.y, -P.z); crown.premultiply(t); t.makeScale(1, 1 - 0.6 * flat, 1); crown.premultiply(t); t.makeTranslation(P.x, P.y, P.z); crown.premultiply(t); }
    forest.pose(o, false, crown);
  }
  /* Reisig: die Krone schrumpft zur Spitze hin zusammen und bleibt als kleiner Haufen liegen */
  function heap(tr) {
    const o = tr.o, f = Math.sin(tr.a), at = tr.len * 0.82, x = tr.x + tr.dx * f * at, z = tr.z + tr.dz * f * at; AX.set(tr.dz, 0, -tr.dx); R.setFromAxisAngle(AX, 1.5); Q.setFromAxisAngle(UP, o.yaw).premultiply(R);
    const s = o.s * 0.34, back = 5.6 * s; P.set(x - tr.dx * back, map.hardHeight(x, z) + 0.16, z - tr.dz * back); crown.compose(P, Q, S.setScalar(s)); forest.pose(o, false, crown);
  }
  const show = (tr, h) => {
    const i = tr.n, o = tr.o;
    if (tr.state === 0) { if (seen[i]) { forest.pose(o, true, null); bands.setMatrixAt(i, forest.stem(o)); for (const im of [stems, feet, stumps, tops]) im.setMatrixAt(i, NONE); } }
    else { if (!seen[i]) { const s = forest.stem(o); stumps.setMatrixAt(i, s); tops.setMatrixAt(i, s); } if (tr.state < 3) lay(tr); else if (seen[i] !== 3) { stems.setMatrixAt(i, NONE); feet.setMatrixAt(i, NONE); bands.setMatrixAt(i, NONE); heap(tr); } }
    seen[i] = tr.state;
  };
  /* Kurzholz am Boden und der Stamm, der gerade in den Stapel gehoben wird */
  function lie(p) { Q.setFromAxisAngle(UP, p.yaw); R.setFromAxisAngle(AX.set(1, 0, 0), -p.pitch); Q.multiply(R); m.compose(P.set(p.x, p.y, p.z), Q, S.set(p.r / LOG_R, p.r / LOG_R, 1)); }
  const Qa = new THREE.Quaternion(), Pa = new THREE.Vector3(), rows = [[5, 0], [4, 5], [3, 9]];
  function hoist(p, car, h) {
    lie(p); Qa.copy(Q); const k = clamp(p.t, 0, 1), e = k * k * (3 - 2 * k), b = p.bed ? car : h, M = b.m; let x, y, z;
    if (p.bed) { [x, y] = BED_SLOTS[Math.min(p.slot, BED_SLOTS.length - 1)]; z = car.bed.z; } else { let r = 0; while (r < 2 && p.slot >= rows[r + 1][1]) r++; x = (p.slot - rows[r][1] - (rows[r][0] - 1) / 2) * 0.229; y = 0.535 + LOG_R + r * 0.197 - h.comH; z = h.spec.com - 2.12; }
    Pa.set(b.p[0] + M[0] * x + M[1] * y + M[2] * z, b.p[1] + M[3] * x + M[4] * y + M[5] * z, b.p[2] + M[6] * x + M[7] * y + M[8] * z); R.set(b.q[0], b.q[1], b.q[2], b.q[3]); if (Qa.dot(R) < 0.7 && Qa.dot(R) > -0.7) Qa.multiply(Q.setFromAxisAngle(UP, Math.PI));   // kürzerer Weg: Stamm darf mit jedem Ende voran liegen
    Q.slerpQuaternions(Qa, R, smooth(0.1, 0.9, k)); const g = lerp(p.r / LOG_R, 1, e); P.set(lerp(p.x, Pa.x, e), lerp(p.y, Pa.y, e) + Math.sin(Math.PI * k) * (1.1 + Math.max(0, Pa.y - p.y) * 0.4), lerp(p.z, Pa.z, e)); m.compose(P, Q, S.set(g, g, 1));
  }

  const man = makeWorker(THREE, scene, mats, wood);
  let tick = -1, falling = false;
  return {
    meshes: all, man,
    /* Rechnet nur neu, was sich geändert hat */
    step(h, car, player, dt, work) {
      man.step(player, dt, work, h);
      if (h.tick !== tick || h.moving) {
        let cut = 0, pieces = 0; for (const tr of h.trees) { if (tr.state !== seen[tr.n] || tr.state === 1) show(tr, h); if (tr.state) cut++; }
        for (const p of h.pieces) { if (p.state === 1) { lie(p); logs.setMatrixAt(p.n, m); ends.setMatrixAt(p.n, m); pieces++; } else if (p.state !== 2) { logs.setMatrixAt(p.n, NONE); ends.setMatrixAt(p.n, NONE); } }
        stems.visible = feet.visible = stumps.visible = tops.visible = cut > 0; logs.visible = ends.visible = pieces > 0 || h.lift !== null; for (const im of all) im.instanceMatrix.needsUpdate = true; tick = h.tick;
      }
      if (h.lift) { hoist(h.lift, car, car.trailer); logs.setMatrixAt(h.lift.n, m); ends.setMatrixAt(h.lift.n, m); logs.instanceMatrix.needsUpdate = ends.instanceMatrix.needsUpdate = true; }
    }
  };
}

/* Eigenes Holz auf dem Hof: liegt bis zum Verkauf auf der Abladefläche. pile(n) zeigt n Stämme, höchstens einen vollen Stapel */
function makePile(THREE, scene, mats, wood) {
  const L = logSet(BED_SLOTS.map(([x, y, r]) => [x, y - 0.44, r]), 0), a = new THREE.Mesh(L.bark.geo(0.5), mats.bark), b = new THREE.Mesh(L.cut.geo(), mats.cut), show = growing(a, b, L.bark.marks);
  for (const m of [a, b]) { m.position.set(UNLOAD.x, map.hardHeight(UNLOAD.x, UNLOAD.z) + 0.01, UNLOAD.z); m.rotation.y = 0.5; m.receiveShadow = true; scene.add(m); } a.castShadow = true; wood.push(a); show(0, 0);
  return n => show(Math.min(n, BED_SLOTS.length), 0);
}

/* ---------- Waldarbeiter: 1,82 m, Helm mit Gehörschutz, Jacke mit Reflexstreifen, Schnittschutzhose, kompakte Säge ----------
   Sechs Körper: Rumpf mit Kopf, Beine, Unterschenkel zusammen mit den Beinen steif, Arme mit Säge. Ein Material, sichtbar nur zu Fuß. */
const COAT = 0x3f4a38, VEST = 0x9a4a22, PANTS = 0x2e3130, BOOT = 0x1f1a16, SKIN = 0xb98d6e, HELM = 0xb4541e, BLACK = 0x191a1a, GREY = 0x8d8f8d, STRIPE = 0xb9b8a6, SAW = 0xa34a1c;
function makeWorker(THREE, scene, mats, wood) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0 }), grp = new THREE.Group(), part = (b, crease = 0.4) => { const x = new THREE.Mesh(b.geo(crease), mat); x.castShadow = x.receiveShadow = true; wood.push(x); return x; };
  const oval = (y, w, d, z = 0, n = 12) => list(n, i => { const a = i / n * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); return [Math.sign(c) * Math.abs(c) ** 0.8 * w, y, z + Math.sign(s) * Math.abs(s) ** 0.8 * d]; });
  const body = new Build(); body.flat(1);
  body.loft([oval(0.9, 0.165, 0.115), oval(0.98, 0.18, 0.125)], PANTS, true).loft([oval(0.95, 0.19, 0.135), oval(1.08, 0.185, 0.13), oval(1.3, 0.215, 0.145, 0.005), oval(1.45, 0.2, 0.125, 0), oval(1.52, 0.1, 0.085, 0.005), oval(1.55, 0.07, 0.07, 0.01)], COAT, true);
  body.loft([oval(1.1, 0.193, 0.138), oval(1.155, 0.198, 0.141)], STRIPE, true).loft([oval(1.3, 0.222, 0.151, 0.005), oval(1.46, 0.207, 0.131, 0.002)], VEST, true);   // Schulterkoller in gedecktem Orange
  body.loft([oval(1.52, 0.055, 0.06, 0.012), oval(1.62, 0.058, 0.064, 0.02)], SKIN, true).loft([oval(1.58, 0.05, 0.062, 0.03), oval(1.63, 0.071, 0.087, 0.025), oval(1.71, 0.078, 0.093, 0.018), oval(1.76, 0.074, 0.088, 0.012)], SKIN, true);
  body.loft([oval(1.715, 0.104, 0.128, 0.022), oval(1.728, 0.104, 0.126, 0.02), oval(1.735, 0.094, 0.11, 0.008), oval(1.79, 0.086, 0.1, 0.004), oval(1.822, 0.055, 0.066, 0.002), oval(1.83, 0.02, 0.024, 0)], HELM, true);   // Helm mit Krempe
  body.box(0, 1.723, 0.142, 0.13, 0.012, 0.05, HELM); for (const e of [1, -1]) { body.disc('x', e * 0.094, 1.665, 0.012, 0.036, 0.03, 0.034, 10, BLACK); body.box(e * 0.1, 1.71, 0.012, 0.012, 0.07, 0.018, GREY); }
  body.loft([oval(0.985, 0.191, 0.137), oval(1.02, 0.192, 0.137)], BLACK, true);            // Gürtel
  const leg = e => { const b = new Build(); b.flat(1).loft([oval(0.04, 0.084, 0.095, 0), oval(-0.2, 0.076, 0.085, 0.005), oval(-0.44, 0.062, 0.068, 0.008), oval(-0.62, 0.064, 0.066, -0.004), oval(-0.72, 0.066, 0.07, -0.006)], PANTS, true); b.loft([oval(-0.66, 0.06, 0.066, -0.004), oval(-0.8, 0.052, 0.062, 0), oval(-0.83, 0.054, 0.12, 0.05), oval(-0.92, 0.056, 0.138, 0.055)], BOOT, true); const x = part(b); x.position.set(e * 0.095, 0.93, 0); return x; };
  // Beide Arme greifen nach vorn an die Säge, deshalb sind sie ein Teil
  const arms = new Build(); arms.tube([[0.22, 0.02, 0], [0.265, -0.2, 0.03], [0.17, -0.33, 0.24]], [0.062, 0.052, 0.04], 8, COAT); arms.tube([[-0.22, 0.02, 0], [-0.27, -0.22, -0.04], [-0.2, -0.37, 0.14]], [0.062, 0.052, 0.04], 8, COAT);
  for (const [x, y, z] of [[0.155, -0.345, 0.27], [-0.19, -0.385, 0.165]]) arms.disc('z', x, y, z, 0.04, 0.034, 0.085, 8, BLACK);                                   // Handschuhe
  const saw = new Build(); saw.flat(2).box(0, 0, 0, 0.1, 0.115, 0.23, SAW).box(0.002, 0.062, -0.01, 0.084, 0.03, 0.17, BLACK).box(0.055, -0.012, 0.045, 0.02, 0.085, 0.11, BLACK).box(-0.053, 0.0, 0.0, 0.014, 0.07, 0.1, GREY);
  saw.tube([[0, 0.03, -0.1], [0, 0.055, -0.2], [0, 0.0, -0.25], [0, -0.052, -0.2], [0, -0.052, -0.08]], 0.015, 6, BLACK).tube([[-0.066, -0.03, 0.05], [-0.07, 0.09, 0.075], [0.0, 0.125, 0.085], [0.066, 0.09, 0.075], [0.066, -0.03, 0.05]], 0.012, 6, BLACK);   // hinterer Griff, Bügel
  saw.flat(2).loft([-0.006, 0.006].map(x => [[x, -0.042, 0.1], [x, 0.03, 0.1], [x, 0.03, 0.46], [x, 0.016, 0.5], [x, -0.012, 0.512], [x, -0.034, 0.495], [x, -0.044, 0.46]].map(([a, y, z]) => [0.03 + a, y, z])), GREY); saw.box(0.03, 0.031, 0.28, 0.009, 0.007, 0.36, BLACK).box(0.03, -0.044, 0.28, 0.009, 0.007, 0.36, BLACK);
  const torso = new THREE.Group(), hands = new THREE.Group(), tool = part(saw, 1), trunk = part(body), arm = part(arms), L = leg(1), R = leg(-1); tool.position.set(0.0, -0.36, 0.29); hands.position.set(0, 1.42, 0); hands.add(arm, tool); torso.add(trunk, hands); grp.add(torso, L, R); grp.visible = false; scene.add(grp);
  let pose = 0, sway = 0;
  return {
    grp, tool,
    /* work = 0 Ruhe, 1 stehender Baum (Säge flach, tief), 2 liegender Stamm (Säge nach unten). Schrittlänge folgt dem Weg, die Füße rutschen dadurch nicht */
    step(p, dt, work) {
      grp.visible = p.on; if (!p.on) return; const k = clamp(p.pace / 1.2, 0, 1), w = p.way * 4.3, s = Math.sin(w) * 0.5 * k; pose += ((work ? 1 : 0) - pose) * (1 - Math.exp(-dt * 7)); sway += dt;
      L.rotation.x = -s - pose * 0.32; R.rotation.x = s + pose * 0.28; const low = pose * (work === 2 || tool.userData.low ? 0.2 : 0.12); if (work) tool.userData.low = work === 2;
      torso.position.y = Math.abs(Math.cos(w)) * 0.025 * k - low; torso.rotation.x = 0.03 + 0.05 * k + pose * 0.5; torso.rotation.y = Math.sin(w) * 0.07 * k; torso.position.z = -pose * 0.1; L.position.y = R.position.y = 0.93 - low * 0.35;
      hands.rotation.x = 0.12 + Math.sin(sway * 1.6) * 0.012 * (1 - k) + pose * 0.18; tool.rotation.z = pose * (tool.userData.low ? 0.2 : 1.45); tool.rotation.x = 0.18 + pose * (tool.userData.low ? 0.45 : -0.4); if (work) { tool.position.x = Math.sin(sway * 71) * 0.0025; tool.position.z = 0.29 + Math.sin(sway * 5) * 0.02; }
      grp.position.set(p.p[0], p.p[1], p.p[2]); grp.rotation.y = p.yaw;
    }
  };
}
