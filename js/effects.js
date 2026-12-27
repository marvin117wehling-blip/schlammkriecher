/* =====================================================================
   Partikel: Erdbrocken an durchdrehenden Rädern und dunkler Auspuffstoß.
   Zwei feste Töpfe. Alle Zahlen liegen in einmal angelegten Feldern, lebende Partikel
   stehen immer vorn (0 … n − 1), ein voller Topf nimmt einfach nichts mehr an.
   ===================================================================== */
import { CARS, clamp, lerp, rgb } from './config.js';

export const MUD_MAX = 110, SMOKE_MAX = 24;
/* Anteil der Partikel je Qualitätsstufe (level in main.js) */
const LEVELS = [{ mud: 1, smoke: 1 }, { mud: 0.45, smoke: 0.5 }, { mud: 0, smoke: 0 }];
/* Auspuffende im Fahrzeugmodell: hinten rechts, knapp über dem Unterboden */
export function tailpipe(key) {
  const s = CARS[key], zr = -s.wheelBase * s.frontShare;
  return key === 'starter' ? [-0.48, s.clear - s.comH + 0.09, zr - 0.6] : [-0.55, s.clear - s.comH + 0.14, zr - 0.76];
}
const TAIL = { starter: tailpipe('starter'), fourby: tailpipe('fourby') };
const WET = rgb(0x3d2e20), DUST = rgb(0x8a7350);

const SMOKE_VERT = `
attribute float size; attribute float alpha; uniform float px; varying float vA;
void main() { vA = alpha; vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_PointSize = size * px * projectionMatrix[1][1] / gl_Position.w; }`;
const SMOKE_FRAG = `
uniform vec3 color; varying float vA;
void main() { float d = 2.0 * length(gl_PointCoord - 0.5); gl_FragColor = vec4(color, vA * (1.0 - smoothstep(0.15, 1.0, d)));
#include <colorspace_fragment>
}`;

/* THREE kommt von außen, weil world.js es erst zur Laufzeit lädt */
export function createEffects(THREE, scene) {
  /* ---------- Erdbrocken ---------- */
  const mp = new Float32Array(MUD_MAX * 3), mv = new Float32Array(MUD_MAX * 3), life = new Float32Array(MUD_MAX), size = new Float32Array(MUD_MAX), ang = new Float32Array(MUD_MAX), spin = new Float32Array(MUD_MAX), yaw = new Float32Array(MUD_MAX);
  const clods = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1, 0), new THREE.MeshLambertMaterial(), MUD_MAX);
  clods.instanceMatrix.setUsage(THREE.DynamicDrawUsage); clods.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MUD_MAX * 3), 3);
  clods.frustumCulled = false; clods.count = 0; clods.visible = false; scene.add(clods);
  const M = clods.instanceMatrix.array, C = clods.instanceColor.array;

  /* ---------- Abgas ---------- */
  const sp = new Float32Array(SMOKE_MAX * 3), sv = new Float32Array(SMOKE_MAX * 3), age = new Float32Array(SMOKE_MAX), dark = new Float32Array(SMOKE_MAX), ss = new Float32Array(SMOKE_MAX), sa = new Float32Array(SMOKE_MAX);
  const geo = new THREE.BufferGeometry(), dyn = (a, n) => new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
  const aPos = dyn(sp, 3), aSize = dyn(ss, 1), aAlpha = dyn(sa, 1);
  geo.setAttribute('position', aPos); geo.setAttribute('size', aSize); geo.setAttribute('alpha', aAlpha);
  const smokeMat = new THREE.ShaderMaterial({ uniforms: { px: { value: 300 }, color: { value: new THREE.Color(0x33302b) } }, vertexShader: SMOKE_VERT, fragmentShader: SMOKE_FRAG, transparent: true, depthWrite: false });
  const smoke = new THREE.Points(geo, smokeMat); smoke.frustumCulled = false; smoke.visible = false; geo.setDrawRange(0, 0); scene.add(smoke);
  smoke.onBeforeRender = renderer => { smokeMat.uniforms.px.value = renderer.domElement.height / 2; };
  const SMOKE_LIFE = 1.5;

  let nMud = 0, nSmoke = 0, mudDebt = 0, smokeDebt = 0, calm = 0, q = LEVELS[0];

  function throwClod(car, w, power, deep) {
    if (nMud >= MUD_MAX * q.mud) return;
    const i = nMud++, k = i * 3, back = Math.sign(w.vs) || 1, R = car.spec.R, side = (Math.random() - 0.5) * car.spec.W * 1.1, sp = power * (0.3 + Math.random() * 0.42), wet = w.mud, f = 0.8 + Math.random() * 0.4;
    const out = (w.left ? 1 : -1) * (0.15 + Math.random() * 0.3) * (0.6 + sp);          // etwas nach außen, sonst verschwindet alles unter dem Auto
    mp[k] = w.wx + w.fx * back * R * 0.75 + w.fz * side; mp[k + 1] = w.gy + 0.07; mp[k + 2] = w.wz + w.fz * back * R * 0.75 - w.fx * side;
    mv[k] = w.fx * back * sp + w.fz * out + (Math.random() - 0.5) * 0.8 + car.v[0] * 0.3; mv[k + 1] = 0.9 + sp * (0.25 + 0.75 * Math.random()); mv[k + 2] = w.fz * back * sp - w.fx * out + (Math.random() - 0.5) * 0.8 + car.v[2] * 0.3;
    life[i] = 1.4; size[i] = lerp(0.014, 0.034 + 0.03 * deep, Math.random() ** 2) * (0.6 + 0.4 * wet) + 0.006; ang[i] = Math.random() * 6.28; spin[i] = (Math.random() - 0.5) * 22; yaw[i] = Math.random() * 6.28;
    for (let c = 0; c < 3; c++) C[k + c] = lerp(DUST[c], WET[c], wet) * f;
    clods.instanceColor.needsUpdate = true;
  }
  function dropClod(i) {                                     // letzter lebender rückt in die Lücke
    const l = --nMud; if (i === l) return; const a = i * 3, b = l * 3;
    for (let c = 0; c < 3; c++) { mp[a + c] = mp[b + c]; mv[a + c] = mv[b + c]; C[a + c] = C[b + c]; }
    life[i] = life[l]; size[i] = size[l]; ang[i] = ang[l]; spin[i] = spin[l]; yaw[i] = yaw[l]; clods.instanceColor.needsUpdate = true;
  }
  function stepMud(car, dt) {
    for (let n = 0; n < 4 && q.mud > 0; n++) {
      const w = car.wheels[n]; if (w.N < 50) continue;
      // Im Schlamm je nach Schlupf und Einsinktiefe, auf festem Boden nur ein paar Krümel bei starkem Durchdrehen
      const slip = Math.abs(w.vs || 0), power = Math.min(6, w.spray + (1 - w.mud) * Math.max(0, slip - 1) * 0.6), deep = clamp(w.sink / 0.25, 0, 1);
      if (power < 0.08) continue;
      mudDebt = Math.min(8, mudDebt + power * dt * q.mud * lerp(3, lerp(9, 20, deep), w.mud));
      while (mudDebt >= 1) { mudDebt--; throwClod(car, w, power, deep); }
    }
    for (let i = nMud - 1; i >= 0; i--) {
      const k = i * 3; life[i] -= dt; mv[k + 1] -= 9.8 * dt;
      mp[k] += mv[k] * dt; mp[k + 1] += mv[k + 1] * dt; mp[k + 2] += mv[k + 2] * dt;
      if (life[i] <= 0 || (mv[k + 1] < 0 && mp[k + 1] < car.surface(mp[k], mp[k + 2]))) dropClod(i);
    }
    clods.count = nMud; clods.visible = nMud > 0; if (!nMud) return;
    for (let i = 0; i < nMud; i++) {
      const k = i * 3, m = i * 16, s = size[i], a = ang[i] += spin[i] * dt, ca = Math.cos(a) * s, sn = Math.sin(a) * s, cy = Math.cos(yaw[i]), sy = Math.sin(yaw[i]);
      M[m] = cy * s * 1.35; M[m + 2] = -sy * s * 1.35; M[m + 4] = sy * sn; M[m + 5] = ca; M[m + 6] = cy * sn; M[m + 8] = sy * ca; M[m + 9] = -sn; M[m + 10] = cy * ca;
      M[m + 12] = mp[k]; M[m + 13] = mp[k + 1]; M[m + 14] = mp[k + 2]; M[m + 15] = 1;
    }
    clods.instanceMatrix.needsUpdate = true;
  }

  function puff(car, strength) {
    if (nSmoke >= SMOKE_MAX * q.smoke) return;
    const i = nSmoke++, k = i * 3, m = car.m, p = car.p, v = car.v, [x, y, z] = TAIL[car.key], out = 0.4 + 0.5 * strength;
    sp[k] = p[0] + m[0] * x + m[1] * y + m[2] * z; sp[k + 1] = p[1] + m[3] * x + m[4] * y + m[5] * z; sp[k + 2] = p[2] + m[6] * x + m[7] * y + m[8] * z;
    sv[k] = v[0] - m[2] * out + (Math.random() - 0.5) * 0.25; sv[k + 1] = v[1] - m[5] * out + 0.35 + Math.random() * 0.35; sv[k + 2] = v[2] - m[8] * out + (Math.random() - 0.5) * 0.25;
    age[i] = 0; dark[i] = 0.12 + 0.18 * strength;
  }
  function stepSmoke(car, dt) {
    // Stoß = Kraft steigt schneller, als der träge Mittelwert folgt: beim Anfahren unter Last, nicht beim Rollen
    const surge = Math.max(0, car.effort - calm); calm += (car.effort - calm) * (1 - Math.exp(-dt / 0.7));
    const strength = clamp(surge * 1.3, 0, 1);
    if (q.smoke > 0) {
      smokeDebt = Math.min(3, smokeDebt + dt * q.smoke * ((surge > 0.12 ? 26 * strength : 0) + 5 * Math.max(0, car.effort - 0.6)));
      while (smokeDebt >= 1) { smokeDebt--; puff(car, strength); }
    }
    for (let i = nSmoke - 1; i >= 0; i--) {
      const k = i * 3, drag = Math.exp(-dt * 2.4); age[i] += dt;
      if (age[i] >= SMOKE_LIFE) {
        const l = --nSmoke, b = l * 3; if (i !== l) { for (let c = 0; c < 3; c++) { sp[k + c] = sp[b + c]; sv[k + c] = sv[b + c]; } age[i] = age[l]; dark[i] = dark[l]; ss[i] = ss[l]; sa[i] = sa[l]; }
        continue;
      }
      sv[k] *= drag; sv[k + 1] = sv[k + 1] * drag + 1.5 * dt; sv[k + 2] *= drag;
      sp[k] += sv[k] * dt; sp[k + 1] += sv[k + 1] * dt; sp[k + 2] += sv[k + 2] * dt;
      const t = age[i] / SMOKE_LIFE; ss[i] = 0.14 + 0.62 * Math.sqrt(t); sa[i] = dark[i] * Math.min(1, t * 12) * (1 - t) ** 1.5;
    }
    smoke.visible = nSmoke > 0; geo.setDrawRange(0, nSmoke); if (nSmoke) aPos.needsUpdate = aSize.needsUpdate = aAlpha.needsUpdate = true;
  }
  return {
    step(car, dt) { stepMud(car, dt); stepSmoke(car, dt); },
    setLevel(n) { q = LEVELS[clamp(n, 0, LEVELS.length - 1)]; },
    get mud() { return nMud; }, get smoke() { return nSmoke; }
  };
}
