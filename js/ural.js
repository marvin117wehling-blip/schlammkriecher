/* =====================================================================
   Modell des Taiga 6x6: Hauben-Lastwagen mit Leiterrahmen, Tandemachse und leerer Pritsche.
   Koordinaten wie in vehicles.js: Ursprung = Schwerpunkt aus CARS.ural (0,98 m über dem Boden), x = links, y = oben, z = vorn.
   Lackiert sind nur Haube, Kotflügel und Fahrerhaus. Rahmen, Stoßstange, Pritsche und Unterboden gehören zum matten Kunststoff-Material ganz ohne Klarlack.
   ===================================================================== */
import { lerp, smooth, rgb } from './config.js';
import { Build, roundPoly } from './geo.js';
import { SIDES, BLACK, CABIN, LINER, STEEL, CHROME, WARM, REFLECT, RED, AMBER, SEAT, list, eye, plate, seat, steering, seam, fairlead, carcass, wheelRim, tyreBuild } from './parts.js';

const OLIVE = 0x444d2c, IRON = 0x1f201f, RUST = 0x3a2a20, WOOD = 0x3a2e23, WOOD2 = 0x453729;
/* Kante des Kotflügels von vorn unten über das Rad bis zum Trittbrett [z, y], bei x = innen bis außen */
const WING = [[2.50, 0.02], [2.49, 0.16], [2.42, 0.29], [2.28, 0.375], [2.05, 0.405], [1.80, 0.405], [1.58, 0.38], [1.40, 0.29], [1.27, 0.13], [1.17, -0.06], [1.07, -0.22], [0.94, -0.30]];
export const STACK = [-0.79, 1.46, -0.32];                   // Auspuffende hinter dem Fahrerhaus, von hier kommt der Rauch (effects.js)

export function buildUral(s, P) {
  const { paint, trim, metal, lamp, glass } = P, zf = s.wheelBase * (1 - s.frontShare), zm = zf - s.wheelBase, zr = zm - s.tandem / 2, fb = -s.comH + s.clear, C = OLIVE, zb = zr - 0.80;

  /* ---------- Haube: gewölbter Rücken, abgeschrägte Schultern, Nase leicht abfallend ---------- */
  const Z0 = 1.0, Z1 = 2.55, w = z => lerp(0.60, 0.475, smooth(Z0, Z1, z)), top = z => 0.735 - 0.12 * ((z - Z0) / (Z1 - Z0)) ** 2 - 0.05 * smooth(Z1 - 0.12, Z1, z), hoodSide = (z, y) => w(z) + 0.012 * smooth(0.5, 0.1, y);
  const ring = z => { const a = w(z), t = top(z), nose = 0.02 * smooth(Z1 - 0.08, Z1, z), half = [[a + 0.012, 0.06], [a + 0.006, 0.26], [a, t - 0.20], [a - 0.012 - nose, t - 0.15], [a - 0.05 - nose, t - 0.095], [a - 0.13 - nose, t - 0.045], [a - 0.26, t - 0.012], [0.09, t], [0.075, t + 0.012], [0, t + 0.014]]; return [...half.map(([x, y]) => [x, y, z]), ...half.slice(0, -1).reverse().map(([x, y]) => [-x, y, z])]; };
  paint.flat(1).loft([Z0, 1.1, 1.4, 1.75, 2.1, 2.35, 2.47, 2.52, Z1].map(ring), C, true, true);
  for (const e of SIDES) {
    // Lüftungsschlitze: schräg ausgestellte Kiemen über dunklem Grund
    trim.flat(1).loft([1.045, 1.65].map(z => [[-0.004, 0.27], [0.006, 0.27], [0.006, 0.475], [-0.004, 0.475]].map(([d, y]) => [e * (hoodSide(z, 0.4) + d), y, z])), BLACK);
    for (let k = 0; k < 7; k++) { const z = 1.115 + k * 0.084, x = hoodSide(z, 0.4); paint.flat(1).loft([[0, 0.004], [0.045, 0.042], [0.052, 0.036]].map(([d, o]) => [[e * (x + o), 0.29, z - d], [e * (x + o), 0.455, z - d], [e * (x - 0.004), 0.465, z - d], [e * (x - 0.004), 0.28, z - d]]), C); }
    seam(trim, hoodSide, e, [[1.02, 0.50], [2.5, 0.42]], 0.004); trim.box(e * (hoodSide(1.35, 0.5) + 0.01), 0.482, 1.32, 0.022, 0.05, 0.035, BLACK); trim.box(e * (hoodSide(2.2, 0.45) + 0.01), 0.44, 2.2, 0.022, 0.05, 0.035, BLACK);   // Teilung der Haube mit Spannverschlüssen
    metal.disc('y', e * 0.36, 0.735, Z0 + 0.05, 0.018, 0.018, 0.03, 8, STEEL);
  }
  trim.tube([1.02, 1.3, 1.6, 1.9, 2.2, 2.44].map(z => [0, top(z) + 0.014, z]), 0.007, 5, BLACK);                                                         // Scharnierleiste in der Mitte

  /* ---------- Kotflügel: gezogenes Blech mit Wulst außen, vorn steil, hinten lang zum Trittbrett auslaufend ---------- */
  const nrm = i => { const a = WING[Math.max(0, i - 1)], b = WING[Math.min(WING.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l].map(v => -v); };
  const fine = []; for (let i = 0; i + 1 < WING.length; i++) for (const t of [0, 0.5]) { const p = k => WING[Math.max(0, Math.min(WING.length - 1, i + k))], f = q => 0.5 * (2 * p(0)[q] + (p(1)[q] - p(-1)[q]) * t + (2 * p(-1)[q] - 5 * p(0)[q] + 4 * p(1)[q] - p(2)[q]) * t * t + (3 * p(0)[q] - p(-1)[q] - 3 * p(1)[q] + p(2)[q]) * t ** 3), n0 = nrm(i), n1 = nrm(i + 1), n = [lerp(n0[0], n1[0], t), lerp(n0[1], n1[1], t)]; fine.push([f(0), f(1), ...n]); }
  fine.push([...WING.at(-1), ...nrm(WING.length - 1)]);
  const PROF = [[0.40, 0], [0.62, 0.012], [0.80, 0.012], [0.90, -0.004], [0.96, -0.028], [0.995, -0.066], [1.004, -0.105], [0.99, -0.112], [0.965, -0.075], [0.92, -0.045], [0.80, -0.022], [0.40, -0.022]];
  for (const e of SIDES) {
    paint.flat(0).loft(fine.map(([z, y, nz, ny]) => PROF.map(([x, d]) => [e * x, y + ny * d, z + nz * d])), C);
    // Dunkle Verkleidung unter dem Blech und Wand zum Motorraum
    trim.flat(0).loft(fine.map(([z, y, nz, ny]) => [[0.42, -0.026], [0.95, -0.05], [0.95, -0.054], [0.42, -0.030]].map(([x, d]) => [e * x, y + ny * d, z + nz * d])), LINER);
    trim.extrude([[2.48, -0.06], [2.46, 0.15], [2.3, 0.33], [1.5, 0.33], [1.2, 0.0], [1.0, -0.22], [1.0, 0.33], [1.0, 0.5], [2.5, 0.42]], [], 0.02, 0, LINER, (z, y, d) => [e * (0.44 - d), y, z]);
    // Stirnseite mit rundem Scheinwerfer in einem Topf, davor zwei Schutzbügel
    paint.extrude(roundPoly([[0.47, -0.15], [0.965, -0.15], [0.965, 0.10], [0.90, 0.215], [0.47, 0.235]], [0, 0.03, 0.09, 0.09, 0]), [], 0.09, 0.016, C, (x, y, d) => [e * x, y, 2.425 + d], 2);
    const x = e * 0.735, y = 0.035, z = 2.512; trim.lathe('z', [x, y, z], [[0.10, -0.02], [0.135, -0.005], [0.137, 0.045], [0.122, 0.055], [0.116, 0.03]], 20, BLACK); metal.lathe('z', [x, y, z], [[0.092, 0.012], [0.098, 0.05], [0.110, 0.06], [0.120, 0.045]], 20, CHROME);
    lamp.lathe('z', [x, y, z], [[0, 0.006], [0.05, 0.010], [0.096, 0.032]], 20, REFLECT); lamp.disc('z', x, y, z + 0.022, 0.034, 0.026, 0.012, 12, WARM); glass.lathe('z', [x, y, z], [[0, 0.066], [0.055, 0.061], [0.094, 0.044]], 20, 0x9aa1a1);
    for (const q of [-0.045, 0.045]) trim.tube([[x + q, y - 0.14, z - 0.01], [x + q, y - 0.11, z + 0.085], [x + q, y + 0.11, z + 0.085], [x + q, y + 0.14, z - 0.01]], 0.007, 5, IRON);
    lamp.box(e * 0.885, 0.14, 2.525, 0.07, 0.05, 0.03, AMBER); trim.box(e * 0.885, 0.14, 2.512, 0.09, 0.07, 0.02, BLACK);
    lamp.box(e * 1.004, 0.10, 2.33, 0.014, 0.03, 0.06, AMBER);
    trim.tube([[e * 0.93, 0.36, 2.40], [e * 0.94, 0.62, 2.42]], 0.007, 5, BLACK); trim.disc('y', e * 0.94, 0.63, 2.42, 0.016, 0.016, 0.03, 8, AMBER);   // Peilstab zum Rangieren
  }

  /* ---------- Kühler: Maske mit senkrechten Rippen, davor Schutzbügel ---------- */
  trim.extrude(roundPoly([[-0.45, -0.17], [0.45, -0.17], [0.43, 0.50], [-0.43, 0.50]], [0.02, 0.02, 0.08, 0.08]), [], 0.05, 0.012, IRON, (x, y, d) => [x, y, 2.522 + d]);
  paint.extrude(roundPoly([[-0.475, -0.20], [0.475, -0.20], [0.452, 0.545], [-0.452, 0.545]], [0.02, 0.02, 0.09, 0.09], 4), [roundPoly([[-0.40, -0.12], [0.40, -0.12], [0.385, 0.45], [-0.385, 0.45]], [0.02, 0.02, 0.05, 0.05], 3)], 0.05, 0.014, C, (x, y, d) => [x, y, 2.545 + d], 2);
  for (let k = 0; k < 11; k++) { const x = -0.345 + k * 0.069; trim.box(x, 0.165, 2.582, 0.022, 0.56, 0.03, 0x323531); }
  for (const y of [0.0, 0.33]) trim.box(0, y, 2.60, 0.76, 0.022, 0.014, 0x323531); metal.box(0, 0.39, 2.612, 0.23, 0.045, 0.012, STEEL);

  /* ---------- Fahrerhaus: gerade Flanken, oben eingezogen, steile geteilte Scheibe ---------- */
  const X = 0.90, belt = 0.72, roof = 1.255, zc = 1.0, zh = -0.13, wx = y => X - 0.09 * Math.max(0, y - belt) / 0.5, front = y => lerp(0.985, 0.80, (y - belt) / 0.53), back = y => lerp(zh, zh + 0.03, (y - belt) / 0.53), door = (z, y) => y > belt ? wx(y) : X;
  const winF = roundPoly([[0.845, 0.775], [0.735, 1.165], [0.10, 1.175], [0.10, 0.775]], [0.03, 0.04, 0.04, 0.03]);
  for (const e of SIDES) {
    paint.extrude(roundPoly([[zc, 0.70], [zc, -0.16], [zh, -0.16], [zh, 0.70]], [0, 0.02, 0.05, 0]), [], 0.06, 0.012, C, (z, y, d) => [e * (X - 0.06 + d), y, z], 2);
    paint.extrude([[0.985, belt - 0.03], [front(roof), roof], [back(roof), roof], [zh, belt - 0.03]], [winF], 0.05, 0.008, C, (z, y, d) => [e * (wx(y) - 0.05 + d), y, z]);
    glass.extrude(winF, [], 0.006, 0, 0x46504c, (z, y, d) => [e * (wx(y) - 0.03 + d), y, z]);
    trim.box(e * (wx(0.97) - 0.012), 0.97, 0.60, 0.02, 0.40, 0.022, BLACK);                                               // Steg des Ausstellfensters
    seam(paint, () => X, e, [[zc - 0.01, belt - 0.025], [zh + 0.01, belt - 0.025]], 0.012, C, 0.006);                      // Sicke unter den Fenstern
    seam(trim, door, e, [[0.90, belt - 0.03], [0.90, 0.16], [0.80, -0.10], [0.03, -0.10], [0.03, 1.215], [0.755, 1.205], [0.905, belt - 0.03]], 0.005);
    seam(trim, door, e, [[0.86, 0.36], [0.07, 0.36]], 0.003);
    trim.box(e * (X + 0.006), 0.545, 0.16, 0.014, 0.05, 0.20, BLACK); metal.box(e * (X + 0.024), 0.552, 0.155, 0.014, 0.022, 0.15, STEEL);   // Türgriff
    for (const y of [0.05, 0.56]) trim.box(e * (X + 0.008), y, 0.915, 0.026, 0.075, 0.035, BLACK);
    // Spiegel an langen Bügeln
    trim.tube([[e * 0.89, 0.78, 0.955], [e * 1.06, 0.80, 0.99], [e * 1.08, 0.98, 0.99], [e * 1.06, 1.17, 0.985], [e * 0.86, 1.19, 0.85]], 0.011, 5, BLACK);
    trim.extrude(roundPoly([[-0.085, 0.84], [0.085, 0.84], [0.085, 1.14], [-0.085, 1.14]], 0.03, 3), [], 0.05, 0.012, BLACK, (a, b, d) => [e * (1.09 + a), b, 0.955 + d]); metal.box(e * 1.09, 0.99, 0.953, 0.14, 0.255, 0.004, 0xd8dcde);
    // Tritte und Haltegriff
    for (const [y, x] of [[-0.31, 0.93], [-0.53, 0.90]]) { trim.box(e * x, y, 0.60, 0.17, 0.03, 0.42, IRON); for (const z of [0.42, 0.78]) trim.box(e * (x - 0.05), y + 0.12, z, 0.022, 0.24, 0.03, IRON); }
    metal.tube([[e * 0.905, 0.75, -0.02], [e * 0.945, 0.77, -0.02], [e * 0.925, 1.12, -0.02], [e * 0.86, 1.14, -0.02]], 0.010, 5, STEEL);
  }
  // Stirnwand, Scheibenrahmen mit Mittelsteg, Rückwand mit kleinem Fenster
  paint.extrude([[-X + 0.01, -0.12], [X - 0.01, -0.12], [X - 0.01, belt], [-X + 0.01, belt]], [], 0.04, 0.012, C, (x, y, d) => [x, y, 0.955 + d]);
  const pane = e => roundPoly([[e * 0.03, 0.80], [e * 0.80, 0.80], [e * 0.735, 1.185], [e * 0.03, 1.185]], 0.035), zs = y => front(y) - 0.03;
  paint.extrude([[-X + 0.012, belt - 0.03], [X - 0.012, belt - 0.03], [wx(roof) - 0.012, roof], [-wx(roof) + 0.012, roof]], [pane(1), pane(-1)], 0.045, 0.008, C, (x, y, d) => [x, y, zs(y) - 0.02 + d]);
  for (const e of SIDES) {
    glass.extrude(pane(e), [], 0.006, 0, 0x46504c, (x, y, d) => [x, y, zs(y) - 0.002 + d]);
    trim.extrude(pane(e).map(([x, y]) => [x, y]), [pane(e).map(([x, y]) => { const cx = e * 0.41, cy = 0.99; return [cx + (x - cx) * 0.965, cy + (y - cy) * 0.935]; })], 0.012, 0, BLACK, (x, y, d) => [x, y, zs(y) + 0.018 + d]);
    trim.tube([[e * 0.42, 0.785, zs(0.785) + 0.05], [e * 0.20, 0.98, zs(0.98) + 0.036]], 0.007, 4, BLACK); trim.tube([[e * 0.10, 0.88, zs(0.88) + 0.036], [e * 0.30, 1.09, zs(1.09) + 0.036]], 0.010, 4, BLACK);   // Scheibenwischer
  }
  const hatch = roundPoly([[-0.42, 0.82], [0.42, 0.82], [0.40, 1.12], [-0.40, 1.12]], 0.04);
  paint.extrude([[-X + 0.012, -0.16], [X - 0.012, -0.16], [X - 0.012, belt], [wx(roof) - 0.012, roof], [-wx(roof) + 0.012, roof], [-X + 0.012, belt]], [hatch], 0.04, 0.008, C, (x, y, d) => [x, y, back(Math.max(y, belt)) + 0.035 - d]); glass.extrude(hatch, [], 0.006, 0, 0x3f4845, (x, y, d) => [x, y, back(y) + 0.02 - d]);
  // Dach: gewölbt, mit Regenrinne und kurzem Schirm über der Scheibe
  paint.flat(0).loft([[front(roof) + 0.085, 0, 0.98], [front(roof) + 0.06, 0.6, 1], [front(roof) - 0.05, 1, 1], [0.35, 1, 1], [zh + 0.09, 1, 1], [zh + 0.005, 0.55, 1], [zh - 0.012, 0, 0.98]].map(([z, h, k]) => [...[-1, -0.985, -0.92, -0.75, -0.4, 0, 0.4, 0.75, 0.92, 0.985, 1].map((u, i) => [u * 0.845 * k, roof + [0, 0.022, 0.045, 0.06, 0.07, 0.074, 0.07, 0.06, 0.045, 0.022, 0][i] * lerp(0.35, 1, h), z]), [0.82, roof - 0.018, z], [-0.82, roof - 0.018, z]]), C);
  for (const x of [-0.62, -0.13, 0, 0.13, 0.62]) { const y = roof + 0.055 - 0.02 * (Math.abs(x) > 0.5 ? 1 : 0); trim.box(x, y, 0.79, 0.085, 0.022, 0.06, BLACK); lamp.flat(1).loft([[0, 1], [0.022, 0.9], [0.034, 0.5]].map(([h, k]) => list(8, i => { const a = i / 8 * Math.PI * 2; return [x + Math.cos(a) * 0.034 * k, y + 0.010 + h, 0.795 + Math.sin(a) * 0.024 * k]; })), 0xd9771a); }   // Positionsleuchten: glimmen nur, werfen kein Licht

  /* Innenraum: dunkle Ebene unter den Fenstern, Armaturenbrett, Lenkrad, Sitzbank */
  trim.box(0, 0.665, 0.42, 1.72, 0.012, 1.08, CABIN); trim.box(0, roof - 0.012, 0.36, 1.56, 0.008, 0.86, CABIN);
  trim.flat(0).loft([[0.95, 0.66, 0.745], [0.78, 0.66, 0.78], [0.66, 0.66, 0.77], [0.63, 0.66, 0.70]].map(([z, a, c]) => [[-0.83, a, z], [0.83, a, z], [0.80, c, z], [-0.80, c, z]]), CABIN); trim.box(0.40, 0.80, 0.74, 0.34, 0.06, 0.12, CABIN);
  steering(trim, 0.40, 0.80, 0.54, 0.21); seat(trim, 0.40, 0.36, 0.28, 0.48); seat(trim, -0.42, 0.36, 0.28, 0.48); trim.box(-0.05, 0.75, 0.13, 0.30, 0.36, 0.09, SEAT, 0, 0.94); trim.tube([[0.05, 0.66, 0.5], [0.07, 0.86, 0.46]], [0.008, 0.02], 6, BLACK);   // Schalthebel

  /* ---------- Rahmen, Stoßstange, Federn, Tanks: alles matt ---------- */
  for (const e of SIDES) {
    trim.box(e * 0.36, -0.06, (2.66 + zb) / 2, 0.075, 0.16, 2.66 - zb, IRON); trim.box(e * 0.345, 0.025, (2.66 + zb) / 2, 0.11, 0.014, 2.66 - zb, BLACK);
    // Blattfeder vorn am Rahmen, hinten der Balancier mit umgedrehter Feder zwischen beiden Achsen
    for (let k = 0; k < 4; k++) trim.flat(2).loft(list(7, i => { const t = i / 3 - 1, l = 0.60 - k * 0.12; return [[-0.035, 0], [0.035, 0], [0.035, 0.018], [-0.035, 0.018]].map(([x, y]) => [e * 0.47 + x, -0.24 + 0.09 * (t * l / 0.6) ** 2 - k * 0.02 + y, zf + t * l]); }), RUST);
    for (const z of [zf - 0.6, zf + 0.6]) trim.box(e * 0.45, -0.12, z, 0.07, 0.13, 0.07, IRON);
    for (let k = 0; k < 6; k++) trim.flat(2).loft(list(7, i => { const t = i / 3 - 1, l = 0.60 - k * 0.075; return [[-0.045, 0], [0.045, 0], [0.045, 0.02], [-0.045, 0.02]].map(([x, y]) => [e * 0.50 + x, -0.35 - 0.05 * (t * l / 0.6) ** 2 + k * 0.022 + y, zm + t * l]); }), RUST);
    trim.box(e * 0.47, -0.17, zm, 0.13, 0.12, 0.17, IRON); trim.disc('x', e * 0.50, -0.27, zm, 0.085, 0.085, 0.16, 14, IRON); metal.disc('x', e * 0.585, -0.27, zm, 0.045, 0.04, 0.015, 12, STEEL);
    // Schmutzlappen hinter dem Tandem
    trim.box(e * 0.80, -0.19, zr - 0.62, 0.36, 0.56, 0.012, BLACK); trim.box(e * 0.80, 0.11, zr - 0.62, 0.40, 0.05, 0.03, IRON);
    // Schwere Stoßstange: U-Profil mit Abschlepphaken
    trim.box(e * 0.42, -0.24, 2.60, 0.09, 0.20, 0.22, IRON); metal.tube([[e * 0.55, -0.335, 2.735], [e * 0.55, -0.30, 2.80], [e * 0.55, -0.335, 2.84], [e * 0.55, -0.39, 2.835], [e * 0.55, -0.405, 2.79]], [0.022, 0.021, 0.019, 0.017, 0.012], 7, 0x9a4a26); metal.box(e * 0.55, -0.34, 2.76, 0.075, 0.10, 0.02, STEEL);
  }
  const bar = [[-0.115, -0.09], [-0.115, 0], [-0.095, 0.018], [0.095, 0.018], [0.115, 0], [0.115, -0.09]], B0 = -0.36;
  trim.flat(0).loft([[-1.0, 0.10], [-0.985, 0.035], [-0.93, 0], [0.93, 0], [0.985, 0.035], [1.0, 0.10]].map(([x, b]) => bar.map(([y, d]) => [x, B0 + y, 2.735 + d - b])), 0x232422); plate(trim, -0.76, B0 + 0.01, 2.752, 1, 0.33, 0.09);
  for (const z of [2.35, 1.15, 0.2, -0.55, -1.386, -2.1, zb + 0.05]) trim.box(0, -0.06, z, 0.70, 0.12, 0.07, IRON);
  trim.box(0, fb + 0.20, 0.25, 0.42, 0.30, 0.62, IRON); trim.box(0, fb + 0.055, 0.25, 0.34, 0.10, 0.44, LINER); trim.box(0, fb + 0.26, 1.35, 0.52, 0.32, 1.10, LINER); trim.box(0, fb + 0.10, 1.10, 0.36, 0.06, 0.5, IRON);   // Verteilergetriebe, Motor, Ölwanne
  for (const [a, b] of [[0.60, zf - 0.1], [-0.08, zm + 0.70], [zm + 0.5, zm - 0.5]]) metal.tube([[0.06, fb + 0.20, a], [0.06, fb + 0.16, b]], 0.036, 8, 0x4a4844);      // Gelenkwellen
  // Tank links, Werkzeugkasten und Druckluft rechts, zwischen Trittbrett und erstem Hinterrad
  metal.disc('z', 0.72, -0.30, 0.05, 0.165, 0.165, 0.46, 18, 0x5a5c50); for (const z of [-0.08, 0.18]) trim.disc('z', 0.72, -0.30, z, 0.172, 0.172, 0.035, 18, BLACK); metal.disc('y', 0.80, -0.13, 0.12, 0.035, 0.035, 0.05, 10, STEEL);
  trim.box(-0.72, -0.27, 0.08, 0.32, 0.26, 0.40, 0x262825); metal.box(-0.884, -0.22, 0.08, 0.012, 0.035, 0.05, STEEL); for (const y of [-0.45]) trim.disc('z', -0.70, y, 0.08, 0.065, 0.065, 0.42, 12, IRON);

  /* ---------- Zwischen Haus und Pritsche: Reserverad, Auspuff rechts, Ansaugrohr links ---------- */
  const SZ = -0.40, sp = new Build(), sr = new Build(), up = p => [p[1], 0.60 + p[2], SZ + p[0]]; const tyre = tyreBuild(s.W * 0.86, s.R * 0.96, 0.5); sp.add(tyre, p => p); trim.add(sp, up); wheelRim(sr, 'truck', s.W * 0.86, s.R * 0.96); trim.add(sr, p => up([-p[0], -p[1], p[2]]));
  for (const x of [-0.26, 0.26]) trim.tube([[x, 0.0, SZ - 0.16], [x, 0.98, SZ - 0.20]], 0.022, 6, IRON); trim.box(0, 0.06, SZ, 0.66, 0.06, 0.34, IRON); trim.box(0, 0.60, SZ - 0.20, 0.56, 0.05, 0.03, IRON);
  const [ex, ey, end] = STACK, ez = end + 0.05; metal.tube([[-0.40, -0.18, 0.55], [-0.62, -0.10, 0.10], [ex + 0.02, -0.04, ez + 0.04], [ex, 0.12, ez], [ex, 1.30, ez], [ex, 1.40, ez - 0.012], [ex, ey, ez - 0.05]], 0.040, 10, 0x4c4741); trim.disc('y', ex, 0.62, ez, 0.078, 0.078, 0.62, 14, IRON);
  for (let k = 0; k < 7; k++) trim.box(ex - 0.080, 0.38 + k * 0.08, ez, 0.012, 0.045, 0.075, BLACK); trim.disc('y', ex, ey - 0.03, ez - 0.032, 0.032, 0.032, 0.05, 8, 0x0c0b0a); trim.box(ex + 0.06, 1.0, ez + 0.05, 0.05, 0.03, 0.10, IRON);
  trim.disc('y', 0.78, 0.58, ez, 0.058, 0.058, 1.10, 12, BLACK); trim.disc('y', 0.78, 1.16, ez, 0.115, 0.125, 0.10, 16, IRON); trim.disc('y', 0.78, 1.235, ez, 0.125, 0.055, 0.05, 16, BLACK); trim.disc('y', 0.78, 0.40, ez, 0.10, 0.10, 0.36, 14, IRON);

  /* ---------- Pritsche: Dielen auf Querträgern, niedrige Bordwände, Rungen. Leer, die Ladung liegt auf dem Anhänger ---------- */
  const F = 0.44, L0 = zb, L1 = -0.66, len = L1 - L0, mid = (L0 + L1) / 2;
  for (let k = 0; k < 9; k++) trim.box(-0.872 + k * 0.218, F - 0.02, mid, 0.208, 0.036, len, k % 2 ? WOOD : WOOD2);
  for (const z of [-0.74, -1.386, -2.0, zb + 0.06]) { trim.box(0, F - 0.055, z, 1.90, 0.035, 0.08, IRON); for (const e of SIDES) trim.box(e * 0.36, 0.20, z, 0.09, 0.34, 0.07, IRON); }
  for (const e of SIDES) {
    trim.box(e * 0.975, F - 0.02, mid, 0.05, 0.10, len + 0.04, IRON);
    for (const y of [0.07, 0.175]) trim.box(e * 0.972, F + y, mid, 0.034, 0.092, len - 0.02, y > 0.1 ? WOOD2 : WOOD);
    trim.box(e * 0.972, F + 0.232, mid, 0.05, 0.022, len, IRON);
    for (const z of [L1 - 0.05, mid + 0.34, mid - 0.34, L0 + 0.05]) { trim.box(e * 1.0, F + 0.10, z, 0.036, 0.30, 0.075, IRON); trim.disc('y', e * 0.972, F + 0.42, z, 0.030, 0.026, 0.52, 8, IRON); metal.disc('y', e * 0.972, F + 0.686, z, 0.031, 0.024, 0.014, 8, 0xb9b8b2); }
    // Heck: einfache Leuchten in Blechkästen, Rückstrahler, Zugösen
    trim.box(e * 0.72, 0.20, zb - 0.015, 0.36, 0.12, 0.05, BLACK); lamp.box(e * 0.81, 0.20, zb - 0.044, 0.13, 0.085, 0.016, RED); lamp.box(e * 0.69, 0.20, zb - 0.044, 0.08, 0.085, 0.016, AMBER); lamp.box(e * 0.60, 0.20, zb - 0.044, 0.06, 0.085, 0.016, 0x8d8a84); trim.box(e * 0.72, 0.30, zb + 0.02, 0.05, 0.12, 0.03, IRON);
    lamp.box(e * 1.004, F - 0.02, -1.386, 0.01, 0.035, 0.08, AMBER); eye(metal, e * 0.36, -0.08, zb - 0.05, 0.04, 0.014, 0x9a4a26);
  }
  for (const [z, h] of [[L1 + 0.005, 0.34], [L0 - 0.005, 0.23]]) { for (let y = 0.07; y < h; y += 0.105) trim.box(0, F + y, z, 1.92, 0.092, 0.034, y > 0.1 && y < 0.2 ? WOOD2 : WOOD); trim.box(0, F + h + 0.02, z, 1.97, 0.03, 0.05, IRON); for (const x of [-0.62, 0, 0.62]) trim.box(x, F + h / 2, z + (h > 0.3 ? 0.025 : -0.025), 0.06, h + 0.06, 0.02, IRON); }
  // Tiefer Zugbock: trägt den Kugelkopf auf Höhe der Anhängerdeichsel
  for (const x of [-0.13, 0.13]) trim.extrude([[zb + 0.42, -0.10], [zb - 0.02, -0.10], [zb - 0.02, -0.66], [zb + 0.08, -0.66]], [], 0.03, 0.004, IRON, (z, y, d) => [x - 0.015 + d, y, z]);
  trim.box(0, -0.585, zb + 0.03, 0.30, 0.13, 0.05, IRON); trim.box(0, -0.12, zb, 1.30, 0.13, 0.04, IRON); plate(trim, 0.34, 0.03, zb - 0.02, -1, 0.34, 0.10);
  return { zf, zr, fb, arch: { y: s.R - s.comH, r: 0.62 }, rise: 0.42, zm };
}

/* Anbauteile: verstärkte Winde mit Schutzbügel, Blattfeder-Paket mit zusätzlichen Lagen, Dämpfern und Unterlagen */
export function buildUralKit(s, B, { trim, metal }, [ty, tz], strong, lifted) {
  const z = B.zf + tz;
  if (strong) {
    trim.extrude(roundPoly([[-0.36, ty - 0.145], [0.36, ty - 0.145], [0.33, ty + 0.155], [-0.33, ty + 0.155]], 0.03), [roundPoly([[-0.15, ty - 0.05], [0.15, ty - 0.05], [0.15, ty + 0.05], [-0.15, ty + 0.05]], 0.012)], 0.035, 0.007, BLACK, (x, y, d) => [x, y, z - 0.066 + d]);
    fairlead(metal, ty, z - 0.022, 0.25, 0.075); metal.disc('x', 0, ty, z - 0.115, 0.065, 0.065, 0.30, 12, 0xa9a08a); trim.box(0, ty + 0.185, z - 0.14, 0.60, 0.075, 0.17, 0x1c1d1c); trim.disc('x', 0.36, ty + 0.15, z - 0.14, 0.075, 0.075, 0.16, 12, BLACK);
    for (const e of SIDES) { for (const y of [-0.11, 0.11]) metal.disc('z', e * 0.29, ty + y, z - 0.028, 0.016, 0.014, 0.014, 6, CHROME); trim.tube([[e * 0.46, ty + 0.08, z - 0.06], [e * 0.46, 0.46, z - 0.10], [e * 0.40, 0.55, z - 0.115], [0, 0.56, z - 0.115]], 0.026, 7, IRON); }
    for (const y of [0.05, 0.31]) trim.tube([[0.46, y, z - 0.08], [-0.46, y, z - 0.08]], 0.017, 6, IRON);
  } else {
    trim.box(0, ty, z - 0.055, 0.34, 0.17, 0.045, BLACK); fairlead(metal, ty, z - 0.026, 0.16, 0.05);
  }
  metal.disc('z', 0, ty, z - 0.05, 0.018, 0.018, 0.03, 8, STEEL); eye(metal, 0, ty, z, 0.036, 0.012, 0xb3502c);            // Abschleppöse: Mittelpunkt = Seilanfang der Physik
  if (lifted) for (const e of SIDES) {
    for (let k = 0; k < 3; k++) { trim.flat(2).loft(list(7, i => { const t = i / 3 - 1, l = 0.62 - k * 0.05; return [[-0.04, 0], [0.04, 0], [0.04, 0.02], [-0.04, 0.02]].map(([x, y]) => [e * 0.47 + x, -0.215 + 0.09 * (t * l / 0.6) ** 2 + k * 0.022 + y, B.zf + t * l]); }), 0x6d3a1e); trim.flat(2).loft(list(7, i => { const t = i / 3 - 1, l = 0.63 - k * 0.04; return [[-0.05, 0], [0.05, 0], [0.05, 0.02], [-0.05, 0.02]].map(([x, y]) => [e * 0.50 + x, -0.375 - 0.05 * (t * l / 0.6) ** 2 - k * 0.022 + y, B.zm + t * l]); }), 0x6d3a1e); }
    for (const d of [-0.05, 0.05]) metal.tube([[e * 0.55, -0.44, B.zm + d], [e * 0.55, -0.16, B.zm + d]], 0.011, 5, STEEL);
    metal.tube([[e * 0.52, -0.40, B.zf + 0.20], [e * 0.40, 0.10, B.zf + 0.28]], 0.028, 8, 0xb0781c); metal.tube([[e * 0.44, -0.08, B.zf + 0.245], [e * 0.38, 0.20, B.zf + 0.295]], 0.036, 8, 0x3a3c3b);
  }
}
