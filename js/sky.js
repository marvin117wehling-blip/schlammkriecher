/* =====================================================================
   Himmel und Licht: Himmelkuppel, gebackene Umgebung für Spiegelungen, Sonne mit mitgeführtem Schatten.
   Farben, Nebel, Sonnenstand und Sichtweite gibt die Karte vor (biome in maps.js). Alles prozedural, THREE kommt von außen.
   ===================================================================== */

/* Farbe des Horizonts (biome.horizon) = Nebelfarbe. Three.js mischt Nebel erst nach dem Tone-Mapping ein,
   deshalb gibt auch die Kuppel ihre Farben ohne Tone-Mapping aus: beide treffen sich ohne Kante.
   biome.dome = Radius der Kuppel, knapp vor der hinteren Sichtgrenze biome.far. biome.sun = Richtung zur Sonne: tief und schräg von vorn, nasser Schlamm glänzt so der Kamera entgegen. */
/* Schatten je Qualitätsstufe: Kantenlänge der Karte, Ausschnitt in m, Versatz in Blickrichtung in m,
   wer wirft (2 = Wald und Boden, 1 = Wald und Schlamm, 0 = nur das Auto, dafür enger Ausschnitt) */
const SHADOW = [{ size: 2048, span: 42, ahead: 5, cast: 2 }, { size: 1024, span: 36, ahead: 5, cast: 1 }, { size: 512, span: 13, ahead: 0, cast: 0 }];

const VERT = `
varying vec3 vDir;
void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FRAG = `
uniform sampler2D cloud; uniform vec3 horizon, zenith, glow, sun; uniform float light; varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir); float up = max(d.y, 0.0);
  float k = texture2D(cloud, d.xz / (up + 0.32) * 0.21 + 0.13).r, k2 = texture2D(cloud, d.zx / (up + 0.22) * 0.47).r;
  float c = clamp(k * 0.8 + k2 * 0.35 - 0.1, 0.0, 1.0) * smoothstep(0.02, 0.35, up);
  vec3 col = mix(horizon, zenith, smoothstep(0.0, 0.62, up));
  col = mix(col, mix(zenith * 0.72, horizon * 1.18, k2), c * 0.62);
  float s = max(dot(d, sun), 0.0); col += glow * (0.34 * pow(s, 5.0) + 0.5 * pow(s, 42.0) + 0.55 * pow(s, 600.0)) * (1.0 - 0.45 * c);
  gl_FragColor = vec4(light > 0.0 ? col * col * light * (1.0 + 2.2 * c * k2) : col, 1.0);
  #include <colorspace_fragment>
}`;

/* Zwei Änderungen am Schattenbaustein von Three.js, vor dem ersten Übersetzen:
   - Am Rand des Ausschnitts weich ausblenden, sonst liefe dort eine sichtbare Kante mit dem Auto mit.
   - 9 statt 17 Abtastungen je Punkt: die 8 Zwischenschritte treffen meist dieselben Texel und kosten auf dem Handy nur Zeit.
   Fehlt eine Stelle in einer anderen Three.js-Version, bleibt sie einfach unverändert. */
export function tuneShadows(THREE) {
  const S = THREE.ShaderChunk, from = 'return mix( 1.0, shadow, shadowIntensity );', k = 'shadowmap_pars_fragment';
  if (!S[k].includes('edgeFade')) S[k] = S[k].replace(from, 'vec2 edgeFade = abs( shadowCoord.xy - 0.5 ); shadow = mix( shadow, 1.0, smoothstep( 0.4, 0.49, max( edgeFade.x, edgeFade.y ) ) );\n\t\t' + from);
  const half = /^.*vec2\( (dx2|dx3|0\.0), (dy2|dy3|0\.0) \).*\n/gm;
  if (S[k].match(half)?.length === 8 && S[k].includes('1.0 / 17.0')) S[k] = S[k].replace(half, '').replace('1.0 / 17.0', '1.0 / 9.0');
}

export function createSky(THREE, scene, renderer, tex, biome) {
  const dir = new THREE.Vector3(...biome.sun).normalize();
  const dome = light => new THREE.ShaderMaterial({
    uniforms: { cloud: { value: tex.cloud.detail }, horizon: { value: new THREE.Color(biome.horizon) }, zenith: { value: new THREE.Color(biome.zenith) }, glow: { value: new THREE.Color(biome.glow) }, sun: { value: dir }, light: { value: light } },
    vertexShader: VERT, fragmentShader: FRAG, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, toneMapped: false
  });
  const geo = new THREE.SphereGeometry(biome.dome, 24, 16), sky = new THREE.Mesh(geo, dome(0)); sky.frustumCulled = false; sky.renderOrder = -10; scene.add(sky);
  scene.background = new THREE.Color(biome.horizon); scene.fog = new THREE.FogExp2(biome.horizon, biome.fog[0]);

  /* ---------- Umgebung für Spiegelungen: Himmel, dunkle Baumreihen, Waldboden. Wird einmal gebacken. ---------- */
  function bake() {
    const s = new THREE.Scene(), junk = [], own = o => (junk.push(o), o), basic = (r, g, b) => own(new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), fog: false }));
    const mat = own(dome(5)); s.add(new THREE.Mesh(geo, mat));
    const floor = new THREE.Mesh(own(new THREE.CircleGeometry(70, 24)), basic(...biome.bake.floor)); floor.rotation.x = -Math.PI / 2; floor.position.y = -1.3; s.add(floor);
    const trees = new THREE.InstancedMesh(own(new THREE.ConeGeometry(1, 1, 6)), basic(...biome.bake.trees), biome.bake.count), m = new THREE.Matrix4(); let n = 0;
    for (let i = 0; i < biome.bake.count; i++) {                           // Schneise in Fahrtrichtung bleibt frei: dort läuft das Himmelslicht über Haube und Flanken
      const a = i * 2.399, r = 11 + (i * 7.3) % 17, x = Math.cos(a) * r, z = Math.sin(a) * r, h = 3.2 + (i * 3.7) % 6; if (Math.abs(x) < 5) continue;
      trees.setMatrixAt(n++, m.makeScale(0.8 + (i % 4) * 0.25, h, 0.8 + (i % 4) * 0.25).setPosition(x, h / 2 - 1.3, z));
    }
    trees.count = n; s.add(trees);
    const gen = new THREE.PMREMGenerator(renderer), rt = gen.fromScene(s, 0.012, 0.1, biome.dome + 22);
    gen.dispose(); trees.dispose(); for (const o of junk) o.dispose();
    return rt;
  }
  let env = bake(); scene.environment = env.texture; scene.environmentIntensity = biome.env;

  scene.add(new THREE.HemisphereLight(biome.light.sky, biome.light.ground, biome.light.power));     // kühler Himmel, warmer Widerschein vom Boden
  const sun = new THREE.DirectionalLight(biome.light.sun, biome.light.sunPower); sun.castShadow = true; sun.shadow.normalBias = 0.035; sun.shadow.bias = -0.0005; scene.add(sun, sun.target);
  /* Feste Lichtachsen: right und up spannen die Schattenkarte auf */
  const right = new THREE.Vector3(0, 1, 0).cross(dir).normalize(), up = new THREE.Vector3().crossVectors(dir, right), at = new THREE.Vector3();
  let texel = 1, ahead = 0; const shiny = [];

  return {
    sun,
    /* Eigene Spiegelstärke: gilt in Three.js nur für ein Material mit eigener envMap */
    glossy(m, k) { m.envMap = env.texture; m.envMapIntensity = k; shiny.push(m); return m; },
    /* Nach einem verlorenen WebGL-Kontext ist die gebackene Umgebung leer */
    rebake() { env.dispose(); env = bake(); scene.environment = env.texture; for (const m of shiny) m.envMap = env.texture; },
    /* Kuppel auf die Sichtweite der Stufe verkleinern, damit sie die Kamera nicht abschneidet */
    resize(far) { sky.scale.setScalar(Math.min(1, (far - 8) / biome.dome)); },
    setLevel(level) {
      scene.fog.density = biome.fog[level];                    // niedrige Stufe: dichterer Dunst, dafür darf die Kamera früher abschneiden
      const { size, span, cast } = SHADOW[level], s = sun.shadow, h = span / 2;
      if (s.mapSize.x !== size) { s.mapSize.set(size, size); if (s.map) { s.map.dispose(); s.map = null; } }
      Object.assign(s.camera, { left: -h, right: h, top: h, bottom: -h, near: 1, far: 96 }); s.camera.updateProjectionMatrix(); texel = span / size; ahead = SHADOW[level].ahead;
      return cast;
    },
    dispose() { env.dispose(); if (sun.shadow.map) sun.shadow.map.dispose(); },
    /* Ausschnitt folgt dem Auto nur in ganzen Schatten-Texeln: dadurch flimmern die Kanten beim Fahren nicht */
    update(p, camera, still = false) {
      sky.position.copy(camera.position); if (still) return;   // auf dem ruhigen Hof bleibt das Schattenbild stehen
      let fx = p[0] - camera.position.x, fz = p[2] - camera.position.z; const l = Math.sqrt(fx * fx + fz * fz) || 1; fx /= l; fz /= l;
      at.set(p[0] + fx * ahead, p[1], p[2] + fz * ahead);
      const a = at.dot(right), b = at.dot(up);
      at.addScaledVector(right, Math.round(a / texel) * texel - a).addScaledVector(up, Math.round(b / texel) * texel - b);
      sun.target.position.copy(at); sun.position.copy(at).addScaledVector(dir, 48);
    }
  };
}
