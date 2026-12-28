/* =====================================================================
   Matsch am Auto: wie viel sich wo ansammelt (reine Rechnung) und wie er aussieht (Shader-Zusatz).

   Aufbau: Die Karosserie besteht aus vielen kleinen Körpern ohne sinnvolle Lack-UVs. Der Dreck richtet sich
   deshalb nach der Lage am Auto (Abstand zum Radlauf, Höhe über dem Schweller), nicht nach UVs. Das Muster der
   Spritzer liegt auf einer Kastenprojektion in Metern (Attribut uv, siehe Build in geo.js), dadurch verzerrt nichts.
   Der Zusatz braucht nur eine Textur, keine Ableitungen und keine Erweiterungen. Er liest den Stand aus Uniforms,
   gerechnet wird je Bild also nur mit acht Zahlen.
   ===================================================================== */
import { clamp, rgb } from './config.js';
import { patch } from './ground.js';

/* Stand eines Autos. body und tyre: je Rad 0–1 in der Reihenfolge der Physik (vorn links, vorn rechts, hinten links, hinten rechts, beim Dreiachser dazu die letzte Achse) */
export class Dirt {
  constructor(wheels = 4) { this.body = new Float32Array(wheels); this.tyre = new Float32Array(wheels); this.fresh = 0; }
  wash() { this.body.fill(0); this.tyre.fill(0); this.fresh = 0; }
  get clean() { let s = 0; for (let n = 0; n < this.body.length; n++) s += this.body[n] + this.tyre[n]; return s < 0.02; }
  step(car, dt) {
    const R = car.spec.R, v = Math.abs(car.speed); let wet = 0;
    for (let n = 0; n < this.body.length; n++) {
      const w = car.wheels[n], roll = Math.abs(w.om * R), slip = Math.abs(w.vs || 0), deep = clamp(w.sink / 0.25, 0, 1);
      if (w.mud > 0.3 && w.N > 50) {
        // Rollen schmiert den Reifen ein, erst Durchdrehen wirft Matsch an die Karosserie: mehr Schlupf und tiefer eingesunken = schneller
        const spin = w.mud * Math.min(slip, 4) * (0.3 + 0.7 * deep), fling = 0.026 * spin + 0.004 * w.mud * Math.min(roll, 4) * (0.4 + deep);
        this.tyre[n] += (1 - this.tyre[n]) * Math.min(1, dt * (0.22 * Math.min(roll, 3) + 0.1 * spin));
        this.body[n] += (1 - this.body[n]) * Math.min(1, dt * fling);
        wet = Math.max(wet, Math.min(1, roll + slip));
      } else {
        // Auf festem Weg läuft sich der Reifen langsam frei, schneller geht es mit Tempo. Am Blech bröckelt nur wenig ab.
        this.tyre[n] = Math.max(0, this.tyre[n] - dt * 0.012 * Math.min(roll, 8) * (1 + 0.25 * Math.max(0, v - 2)));
        if (v > 2) this.body[n] = Math.max(0, this.body[n] - dt * 0.0012 * (v - 2));
      }
    }
    this.fresh = wet > 0.1 ? Math.min(1, this.fresh + dt * wet * 0.6) : Math.max(0, this.fresh - dt / 45);   // trocknet in einer Dreiviertelminute
  }
}

const HEAD = `
uniform sampler2D tSplat; uniform vec3 mudWet, mudDry; uniform float fresh; varying vec3 vCar; varying vec2 vDirt;
#ifdef WHEEL
uniform float smear; uniform float wheelR;
#else
uniform vec4 fling, place; uniform vec2 rise;
#ifdef TANDEM
uniform vec3 tail;
#endif
#endif
float mudM = 0.0, mudEdge = 0.0;
float mudCover(vec3 splat) {
#ifdef WHEEL
  float r = length(vCar.yz) / wheelR;
  return smear * mix(0.74, 1.0, smoothstep(0.55, 0.98, r)) + smear * 0.1 * (splat.b - 0.5);
#else
  // place = Vorderachse z, Hinterachse z, Achshöhe y, Radius des Radlaufs. fling = Matsch je Rad
  float left = smoothstep(-0.35, 0.35, vCar.x), f = mix(fling.y, fling.x, left), r = mix(fling.w, fling.z, left);
  vec2 a = vec2(vCar.z - place.x, (vCar.y - place.z) * 1.1), b = vec2(vCar.z - place.y, a.y);
  a.x *= a.x < 0.0 ? 0.62 : 1.15; b.x *= b.x < 0.0 ? 0.62 : 1.15;             // Räder werfen nach hinten
  float arch = max(f * (1.0 - smoothstep(place.w * 0.95, place.w + 0.6, length(a))), r * (1.0 - smoothstep(place.w * 0.95, place.w + 0.6, length(b))));
  float low = 1.0 - smoothstep(rise.x, rise.y, vCar.y), all = max(f, r * 0.85), rearZ = place.y;
#ifdef TANDEM
  // letzte Achse: tail = Matsch links, rechts, Lage z
  float t = mix(tail.y, tail.x, left); vec2 c = vec2(vCar.z - tail.z, a.y); c.x *= c.x < 0.0 ? 0.62 : 1.15;
  arch = max(arch, t * (1.0 - smoothstep(place.w * 0.95, place.w + 0.6, length(c)))); all = max(all, t * 0.85); r = max(r, t); rearZ = tail.z;
#endif
  float back = smoothstep(rearZ - 0.3, rearZ - 0.52, vCar.z) * max(r, f * 0.5) * (1.0 - smoothstep(rise.y - 0.1, rise.y + 0.5, vCar.y)) * 0.8;
  float film = all * 0.13 * (1.0 - smoothstep(rise.y, rise.y + 0.9, vCar.y));   // vereinzelte Tropfen auch weiter oben
  return max(max(arch * 0.98, all * low * 0.92), max(back, film)) + 0.16 * all * low * (splat.b - 0.5);
#endif
}
`;
const COLOR = `
#include <color_fragment>
vec3 splat = texture2D(tSplat, vDirt).rgb; float cover = clamp(mudCover(splat), 0.0, 0.97);
mudM = smoothstep(1.0 - cover - 0.05, 1.0 - cover + 0.05, splat.r) * step(0.004, cover);
mudEdge = mudM * (1.0 - smoothstep(0.03, 0.16, splat.r + cover - 1.0));          // dünner Rand jedes Flecks: dort bleibt es am längsten nass
float haze = clamp(cover * 0.55, 0.0, 0.42) * (0.5 + splat.b);                   // Staubschleier zwischen den Spritzern
vec3 mudCol = mix(mudDry, mudWet, clamp(fresh * 0.75 + mudEdge * 0.4 * fresh, 0.0, 1.0)) * (0.62 + 0.76 * splat.g);
diffuseColor.rgb = mix(mix(diffuseColor.rgb, mudDry, haze), mudCol, mudM);
float mudMatte = max(mudM, haze * 0.8);
`;
const ROUGH = `
#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, mix(0.97, mix(0.6, 0.22, mudEdge), fresh), mudMatte);
`;
const METAL = `
#include <metalnessmap_fragment>
metalnessFactor *= 1.0 - mudMatte;
`;
/* Unter dem Matsch gibt es keinen Klarlack: Glanz und Spiegelung verschwinden mit der Deckung */
const COAT = `
#include <lights_physical_fragment>
#ifdef USE_CLEARCOAT
material.clearcoat *= (1.0 - mudM) * (1.0 - haze * 0.9);
material.clearcoatRoughness = min(1.0, material.clearcoatRoughness + haze * 0.5);
#endif
`;

/* Leuchten glimmen in ihrer eigenen Farbe (Standlicht, ohne echte Lichtquelle). Matsch darüber dunkelt sie ab. */
const LAMP = `
#include <emissivemap_fragment>
totalEmissiveRadiance += vColor.rgb * vColor.rgb * 1.5 * (1.0 - 0.92 * mudMatte);
`;
/* Scheiben: getönt durchsichtig. Spiegelung und Matsch decken, sonst wirkte beides mit ausgeblendet. */
const GLASS = `
diffuseColor.a = max(clamp(diffuseColor.a + dot(outgoingLight, vec3(0.4, 0.8, 0.3)), 0.0, 0.96), mudMatte);
#include <opaque_fragment>
`;

/* Setzt den Dreck auf ein Standard- oder Physical-Material. shared: Uniforms des Autos, wheel: eigene Uniforms des Rades, kind: 'LAMP' oder 'GLASS' */
export function dirty(material, shared, wheel = null, kind = '') {
  if (wheel) material.defines = { ...material.defines, WHEEL: '' };
  else if (shared.tail) material.defines = { ...material.defines, TANDEM: '' };
  material.onBeforeCompile = s => {
    Object.assign(s.uniforms, shared, wheel);
    s.vertexShader = patch(s.vertexShader, [['#include <common>', '#include <common>\nvarying vec3 vCar; varying vec2 vDirt;'], ['#include <begin_vertex>', '#include <begin_vertex>\nvCar = position; vDirt = uv * 0.8;']]);
    s.fragmentShader = patch(s.fragmentShader, [['#include <common>', '#include <common>' + HEAD], ['#include <color_fragment>', COLOR], ['#include <roughnessmap_fragment>', ROUGH], ['#include <metalnessmap_fragment>', METAL], ['#include <lights_physical_fragment>', COAT],
      ...(kind === 'LAMP' ? [['#include <emissivemap_fragment>', LAMP]] : kind === 'GLASS' ? [['#include <opaque_fragment>', GLASS]] : [])]);
  };
  material.customProgramCacheKey = () => 'dreck' + (wheel ? 'R' : shared.tail ? 'T' : '') + kind;
  return material;
}
/* Gemeinsame Uniforms eines Autos. place und rise beschreiben die Maße des Modells (siehe HEAD), last = Lage der dritten Achse */
export function dirtUniforms(THREE, tex, place, rise, last = null) {
  return {
    tSplat: { value: tex.splat.detail }, fresh: { value: 0 }, fling: { value: new THREE.Vector4() },
    mudWet: { value: new THREE.Vector3(...rgb(0x35291d)) }, mudDry: { value: new THREE.Vector3(...rgb(0x75644e)) },
    place: { value: new THREE.Vector4(...place) }, rise: { value: new THREE.Vector2(...rise) }, ...(last === null ? {} : { tail: { value: new THREE.Vector3(0, 0, last) } })
  };
}
