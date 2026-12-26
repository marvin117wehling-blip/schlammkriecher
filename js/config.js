/* =====================================================================
   Einstellungen und kleine Rechenhelfer (ohne Abhängigkeiten).
   Achsen: y = oben, z = vorwärts, x = links. Einheiten: m, kg, s, N.
   ===================================================================== */
/* ---------- Stellschrauben für das Fahrgefühl ---------- */
export const TUNE = {
  sinkFrac: 0.53,     // Anteil der Schlammdicke, den ein Reifen bei 100 kPa eindrückt
  sinkTau: 0.04,      // s – wie zäh der Schlamm nachgibt
  creep: 0.018,       // zusätzliches langsames Absacken im Stand (Anteil/s)
  dig: 0.032,         // Graben pro m/s Schlupfgeschwindigkeit
  bulge: 0.62,        // Anteil des verdrängten Volumens, der als Wulst wieder auftaucht
  resist: 340000,     // Bulldozing-Widerstand (N/m² je m Reifenbreite)
  bellyMud: 11000,    // N/m pro Unterboden-Punkt im Schlamm
  slump: 0.125        // m – maximale Stufe zwischen zwei Zellen, danach rutscht Schlamm nach
};

/* ---------- Fahrzeuge ---------- */
export const CARS = {
  starter: {
    label: 'Starter', mass: 1050, comH: 0.50, clear: 0.15, wheelBase: 2.45, frontShare: 0.61, track: 1.50,
    R: 0.29, W: 0.18, contact: [0.17, 0.27], bar: ['2,2 bar', '1,2 bar'],
    k: [26000, 19000], c: [2100, 1700], arb: 5000, travel: 0.19, steer: 0.56,
    torque: 1080, power: 38000, vmax: 8, brake: 1500, canLow: false, canLock: false,
    muDirt: 0.74, muMud: 0.42, fade: 0.62, digMul: 1, tread: 0, size: [1.62, 3.75, 1.45]
  },
  fourby: {
    label: '4x4', mass: 1520, comH: 0.74, clear: 0.28, wheelBase: 2.5, frontShare: 0.53, track: 1.56,
    R: 0.39, W: 0.25, contact: [0.22, 0.33], bar: ['2,0 bar', '1,0 bar'],
    k: [27000, 26000], c: [2700, 2600], arb: 2500, travel: 0.27, steer: 0.58,
    torque: 1900, power: 62000, vmax: 9.5, brake: 2600, canLow: true, canLock: true,
    muDirt: 0.84, muMud: 0.60, fade: 0.22, digMul: 1.15, tread: 1, size: [1.74, 3.9, 1.85]
  }
};

/* ---------- Seilwinde (eigener Block, unabhängig von TUNE und CARS) ---------- */
export const WINCH = {
  range: 18,          // m – bis hierhin lässt sich ein Anker einhängen
  maxRope: 21,        // m – weiter reicht das Seil nicht, danach löst es sich
  minDist: 1.6,       // m – näher zieht die Winde das Auto nicht an den Anker
  pull: 0.8,          // größte Zugkraft als Anteil des Fahrzeuggewichts
  speed: 0.5,         // m/s – Einholen ohne Last, unter Last langsamer
  takeUp: 1.4,        // m/s – loses Seil aufwickeln
  k: 40000, c: 6000,  // N/m und Ns/m – Dehnung und Dämpfung des Seils
  rampUp: 0.9,        // s – bis die volle Zugkraft anliegt
  rampDown: 0.12,     // s – bis nach dem Loslassen keine Kraft mehr da ist
  mount: { starter: [-0.10, 0.74], fourby: [-0.19, 0.84] }   // Abschlepppunkt: Höhe zum Schwerpunkt, Abstand vor der Vorderachse
};

export const LOW_RATIO = 2.5;
export const G = 9.81;

/* ---------- Rechenhelfer ---------- */
export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/* ---------- Farbhelfer: sRGB-Hex → lineares RGB (0–1) ---------- */
const lin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
export const rgb = hex => [lin(hex >> 16 & 255), lin(hex >> 8 & 255), lin(hex & 255)];
