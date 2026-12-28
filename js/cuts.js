/* =====================================================================
   Plätze für den Holzeinschlag je Karte: reine Daten, hängen als map.cuts an der Karte (maps.js).
   Hier stehen nur fällbare Bäume. Die Anker der Winde (ANCHORS in track.js, anchors in taiga.js) sind davon getrennt
   und stehen mindestens 6 m entfernt, damit man sich im Schlamm nie die Winde nimmt (tests/holz.mjs).
   ===================================================================== */
/* Baum eines Einschlags. Größe, Drehung und Farbton kommen fest aus der Lage, damit jede Fahrt gleich aussieht */
const mix = (a, b, k) => { const s = Math.sin(a * 12.9898 + b * 78.233 + k * 37.719) * 43758.5453; return s - Math.floor(s); };
const plot = (name, sign, trees) => ({ name, sign, trees: trees.map(([x, z, kind]) => ({ x, z, kind, s: 0.94 + 0.14 * mix(x, z, 1), yaw: mix(x, z, 2) * 6.28, tint: 0.92 + 0.16 * mix(x, z, 3), near: true, lift: kind === 'spruce' ? 1.7 : 0.6 })) });   // lift: hoch aufgeastet, damit unter den Zweigen Platz für Spieler und Kamera ist
/* Je Karte zwei bis drei Plätze an vorhandenen Lichtungen und Ausweichstellen, außerhalb des Fahrkorridors. sign = Schild [x, z, Blickrichtung] */
export const FORST_CUTS = [
  plot('Startwiese', [-7.4, 15.6, 0.35], [[-10.4, 5.8, 'spruce'], [-12.4, 8.2, 'pine'], [-10.0, 9.6, 'spruce'], [-9.2, 12.6, 'spruce'], [-8.6, 15.4, 'pine']]),
  plot('Gabelung', [-11.0, 79.4, 0.2], [[-14.2, 74.4, 'pine'], [-13.2, 77.6, 'spruce'], [-11.6, 81.6, 'spruce'], [-11.6, 85.2, 'pine'], [-11.6, 88.4, 'spruce']]),
  plot('Hüttenwiese', [13.4, 359.6, -0.5], [[15.0, 361.8, 'spruce'], [17.2, 364.4, 'pine'], [15.4, 367.4, 'spruce'], [16.8, 370.6, 'spruce'], [15.6, 373.6, 'pine']])
];
export const TAIGA_CUTS = [
  plot('Lagerwald', [9.8, 21.6, -0.4], [[12.0, 8.0, 'birch'], [13.8, 11.6, 'spruce'], [11.6, 14.6, 'birch'], [13.6, 18.0, 'pine'], [13.0, 21.6, 'spruce']]),
  plot('Am Knüppeldamm', [7.6, 404.4, -0.6], [[3.2, 403.2, 'birch'], [6.0, 405.4, 'spruce'], [9.2, 407.6, 'birch'], [11.8, 409.4, 'pine'], [9.0, 410.6, 'spruce']]),
  plot('Depotwald', [76.6, 476.4, 1.2], [[72.8, 477.4, 'birch'], [75.8, 480.0, 'spruce'], [79.6, 481.6, 'pine'], [83.0, 480.4, 'birch'], [86.2, 482.4, 'spruce']])
];
