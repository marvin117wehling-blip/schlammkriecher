/* =====================================================================
   Bodenmaterialien: festes Gelände, Schlamm (nass bis matt) und Pfützenwasser.
   Beide Böden rechnen mit demselben Shader-Baustein, dadurch gibt es am Kachelrand keinen Unterschied.

   Eingaben je Punkt:  color    absolute Grundfarbe (linear), bei Schlammkacheln zusätzlich a = Schlammanteil
                       splat    0 = feste Spur, 1 = Waldboden (nur Textur, die Farbe steckt schon in color)
   Eingaben je Kachel: wet      64 × 64, RGB = Nässe, A = Wassertiefe (schreibt refreshPatch in mudpatch.js)
   ===================================================================== */
import { GAIN } from './textures.js';

const VERT_HEAD = `
attribute float splat; varying float vSplat; varying vec2 vGround;
#ifdef MUD
varying vec2 vCell;
#endif
`;
const VERT_BODY = `
vSplat = splat; vGround = position.xz;
#ifdef MUD
vCell = uv;
#endif
`;
const FRAG_HEAD = `
uniform sampler2D tForest, tTrack, nForest, nTrack; varying float vSplat; varying vec2 vGround;
#ifdef MUD
uniform sampler2D tMud, nMud, tWet; varying vec2 vCell;
#endif
`;
/* Ersetzt color_fragment: Texturen mischen, Nässe bestimmen */
const FRAG_COLOR = `
vec2 uvF = vGround * 0.37, uvT = vGround * 0.43;
vec3 cF = texture2D(tForest, uvF).rgb, cT = texture2D(tTrack, uvT).rgb;
float gMix = smoothstep(0.28, 0.72, vSplat + (cF.g - cT.g) * 0.55);          // Übergang folgt der Struktur statt einer glatten Linie
vec3 gCol = mix(cT, cF, gMix); float wetK = 0.0, gRough = 0.94; vec2 gTilt = vec2(0.0);
#ifndef PLAIN
vec3 dF = texture2D(nForest, uvF).xyz, dT = texture2D(nTrack, uvT).xyz, dG = mix(dT, dF, gMix);
gTilt = dG.xy * 2.0 - 1.0; gRough = dG.z;
float patches = 0.62 + 1.27 * texture2D(tForest, vGround.yx * 0.041).r; gCol *= patches;   // große, langsame Flecken gegen sichtbare Wiederholung
#else
float patches = 1.0;
#endif
#ifdef MUD
vec4 wet = texture2D(tWet, vCell); vec2 uvM = vGround * 0.56 + 0.3 * sin(vGround.yx * vec2(0.71, 0.53) + 0.8 * sin(vGround * 0.37)); float mudK = smoothstep(0.1, 0.75, vColor.a + (cT.g - 0.3) * 0.5) * step(0.01, vColor.a);
vec3 cM = texture2D(tMud, uvM).rgb; float lump = 0.5;
#ifndef PLAIN
vec3 dM = texture2D(nMud, uvM).xyz; lump = dM.z;
#endif
wetK = smoothstep(0.3, 0.66, wet.r + (0.52 - lump) * 0.55);                  // Nässe steht zuerst in den Vertiefungen, Klumpen trocknen ab
wetK = max(wetK, smoothstep(0.0, 0.12, wet.a)) * mudK;
gCol = mix(gCol, cM * mix(1.0, patches, 0.7) * mix(1.12, 0.6, wetK), mudK);
#ifndef PLAIN
gTilt = mix(gTilt, (dM.xy * 2.0 - 1.0) * mix(1.1, 0.5, wetK), mudK);
#endif
gRough = mix(mix(gRough, 0.97, mudK), 0.3, wetK);
#endif
diffuseColor.rgb *= vColor.rgb * gCol * ${GAIN.toFixed(4)};
`;
const FRAG_ROUGH = 'float roughnessFactor = gRough;';
/* Der Boden ist von oben texturiert (u = x, v = z), die Tangenten sind also die Weltachsen: kein Ableiten nötig */
const FRAG_NORMAL = `
#ifndef PLAIN
normal = normalize(normal + (viewMatrix * vec4(gTilt.x, 0.0, gTilt.y, 0.0)).xyz * 0.85);
#endif
`;
const FRAG_COAT_NORMAL = `
#include <clearcoat_normal_fragment_begin>
#ifdef USE_CLEARCOAT
clearcoatNormal = normalize(mix(nonPerturbedNormal, normal, 0.42));           // Wasserfilm glättet das Relief, ebnet es aber nicht ganz ein
#endif
`;
const FRAG_COAT = `
#include <lights_physical_fragment>
#ifdef USE_CLEARCOAT
material.clearcoat *= wetK;
#endif
`;
/* Mal ausgetauscht, mal nicht gefunden: dann soll es beim Prüfen auffallen und nicht still flach aussehen */
export function patch(src, list) { for (const [from, to] of list) { if (!src.includes(from)) console.warn('Shader-Baustein fehlt:', from); src = src.replace(from, to); } return src; }

const WATER_HEAD = 'uniform sampler2D tWet, nMud; varying vec2 vCell; varying vec2 vGround;\n';
/* glossy: setzt die Umgebungsspiegelung mit eigener Stärke, siehe sky.js */
export function createGround(THREE, tex, glossy) {
  const maps = { tForest: { value: tex.forest.color }, nForest: { value: tex.forest.detail }, tTrack: { value: tex.track.color }, nTrack: { value: tex.track.detail }, tMud: { value: tex.mud.color }, nMud: { value: tex.mud.detail } };
  /* plain = niedrige Stufe: nur Farbbilder, kein Relief, kein Klarlack-Durchgang */
  function ground({ wet = null, plain = false }) {
    const base = { vertexColors: true, roughness: 1, metalness: 0 };
    const m = wet && !plain ? new THREE.MeshPhysicalMaterial({ ...base, clearcoat: 1, clearcoatRoughness: 0.13 }) : new THREE.MeshStandardMaterial(base);
    if (wet) glossy(m, plain ? 0.5 : 0.62);
    m.defines = { ...m.defines, ...(wet ? { MUD: '' } : {}), ...(plain ? { PLAIN: '' } : {}) };
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, maps); if (wet) s.uniforms.tWet = { value: wet };
      s.vertexShader = patch(s.vertexShader, [['#include <common>', '#include <common>' + VERT_HEAD], ['#include <begin_vertex>', '#include <begin_vertex>' + VERT_BODY]]);
      s.fragmentShader = patch(s.fragmentShader, [['#include <common>', '#include <common>' + FRAG_HEAD], ['#include <color_fragment>', FRAG_COLOR], ['#include <roughnessmap_fragment>', FRAG_ROUGH],
        ['#include <normal_fragment_maps>', FRAG_NORMAL], ['#include <clearcoat_normal_fragment_begin>', FRAG_COAT_NORMAL], ['#include <lights_physical_fragment>', FRAG_COAT]]);
    };
    m.customProgramCacheKey = () => 'boden' + (wet ? 'M' : '') + (plain ? 'P' : '');
    return m;
  }
  /* Ruhiges Wasser: die Fläche liegt fest, sichtbar wird sie nur, wo die Kachel Wassertiefe meldet. Der Rand läuft mit der Tiefe weich aus. */
  function water(wet) {
    const m = glossy(new THREE.MeshStandardMaterial({ color: 0x1d160f, roughness: 0.05, metalness: 0, transparent: true, depthWrite: false }), 1);
    m.onBeforeCompile = s => {
      s.uniforms.tWet = { value: wet }; s.uniforms.nMud = maps.nMud;
      s.vertexShader = patch(s.vertexShader, [['#include <common>', '#include <common>\nvarying vec2 vCell; varying vec2 vGround;'], ['#include <begin_vertex>', '#include <begin_vertex>\nvCell = uv; vGround = position.xz;']]);
      s.fragmentShader = patch(s.fragmentShader, [['#include <common>', '#include <common>\n' + WATER_HEAD],
        ['#include <map_fragment>', 'float depth = texture2D(tWet, vCell).a; if (depth < 0.004) discard; diffuseColor.a = smoothstep(0.0, 0.3, depth) * 0.86; diffuseColor.rgb *= mix(2.2, 1.0, smoothstep(0.05, 0.6, depth));'],
        ['#include <normal_fragment_maps>', 'vec2 ripple = texture2D(nMud, vGround * 0.23).xy - 0.5; normal = normalize(normal + (viewMatrix * vec4(ripple.x, 0.0, ripple.y, 0.0)).xyz * 0.05);']]);
    };
    m.customProgramCacheKey = () => 'wasser';
    return m;
  }
  return { ground, water };
}
