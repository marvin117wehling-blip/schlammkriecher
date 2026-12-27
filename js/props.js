/* =====================================================================
   Kleinteile, die jede Karte brauchen kann: Schilder, Rundpfosten, einfache Einzelkörper.
   THREE kommt von außen, weil world.js es erst zur Laufzeit lädt.
   ===================================================================== */

export const WOOD = 0x86684a, DARK = 0x5a4430, OLD = 0x6f5a44, AMBER = 0xd99a3a, WHITE = 0xd8d2c2;
/* Alle Beschriftungen in einem Bild untereinander, alle Schilder in einem Mesh. yaw dreht ein Schild (0 = zeigt nach −z), das Bild wächst mit der Anzahl. */
export function labels(THREE, scene, items) {
  const H = 48, TALL = items.length > 10 ? 1024 : 512, c = document.createElement('canvas'); c.width = 256; c.height = TALL; const g = c.getContext('2d'), pos = [], uv = [], nor = [], idx = [];
  g.fillStyle = '#cdb48a'; g.fillRect(0, 0, 256, TALL); g.fillStyle = '#2f2114'; g.textAlign = 'center'; g.textBaseline = 'middle';
  items.forEach(({ text, x, y, z, w, h, yaw = 0 }, i) => {
    g.font = `700 ${text.length > 9 ? 32 : 38}px sans-serif`; g.fillText(text, 128, (i + 0.5) * H + 1, 244); const k = i * 4, v0 = i * H / TALL, v1 = (i + 1) * H / TALL;
    const a = Math.cos(yaw) * w / 2, s = Math.sin(yaw) * w / 2, nx = -Math.sin(yaw), nz = -Math.cos(yaw);
    pos.push(x + a, y - h / 2, z - s, x - a, y - h / 2, z + s, x - a, y + h / 2, z + s, x + a, y + h / 2, z - s); uv.push(0, v1, 1, v1, 1, v0, 0, v0); for (let n = 0; n < 4; n++) nor.push(nx, 0, nz); idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  });
  const geo = new THREE.BufferGeometry(); for (const [n, d, s] of [['position', pos, 3], ['normal', nor, 3], ['uv', uv, 2]]) geo.setAttribute(n, new THREE.BufferAttribute(new Float32Array(d), s)); geo.setIndex(idx);
  const t = new THREE.CanvasTexture(c); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: t })); m.receiveShadow = true; scene.add(m);
}
/* Rundholz mit gefaster Spitze */
export function post(b, x, y, z, r, h, hex, band) {
  b.disc('y', x, y + h / 2 - 0.15, z, r * 1.06, r, h + 0.3, 9, hex).disc('y', x, y + h + r * 0.35, z, r, r * 0.35, r * 0.7, 9, WOOD);
  if (band) b.disc('y', x, y + h - 0.16, z, r * 1.07, r * 1.06, 0.13, 9, band).disc('y', x, y + h - 0.27, z, r * 1.07, r * 1.07, 0.05, 9, WHITE);
}
/* Wegschild: Brett mit Spitze nach rechts im Bild (−x), hinter dem Pfosten */
export const board = (b, x, y, z, w, h, tip, hex) => b.flat(0).loft([-0.02, 0.02].map(d => [[x + w / 2, y - h / 2, z + d], [x + w / 2, y + h / 2, z + d], [x - w / 2, y + h / 2, z + d], [x - w / 2 - tip, y, z + d], [x - w / 2, y - h / 2, z + d]]), hex);
