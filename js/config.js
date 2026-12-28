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
  },
  /* Dreiachser: wheelBase reicht bis zur Mitte der Tandemachse, tandem = Abstand der beiden Hinterachsen, frontShare gilt ebenso.
     swing = Ausschlag des Balanciers (m), turn = Lenktempo (rad/s), hoops = Kreise für Hindernisse, sill = Reihen am Unterboden, driveMin 1 = Allrad fest, ford = Wattiefe, ab der die Anzeige warnt (m),
     hold = Tempo, unter dem die Bremse ohne Gas von selbst hält (m/s, sonst 0,2) */
  ural: {
    label: 'Taiga 6x6', mass: 4200, comH: 0.98, clear: 0.40, wheelBase: 3.3, tandem: 1.2, frontShare: 0.42, track: 1.62,
    R: 0.52, W: 0.36, contact: [0.32, 0.46], bar: ['2,4 bar', '0,9 bar'],
    k: [76000, 60000], c: [6000, 4200], arb: 7000, travel: 0.31, swing: 0.12, steer: 0.47, turn: 0.72,
    torque: 5400, power: 92000, vmax: 7.6, brake: 5600, canLow: true, canLock: true, driveMin: 1, hoops: 5, sill: 7, ford: 1.0, hold: 0.5,
    muDirt: 0.84, muMud: 0.62, fade: 0.20, digMul: 1.1, tread: 1, size: [2.02, 5.6, 2.32]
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
  mount: { starter: [-0.10, 0.74], fourby: [-0.19, 0.84], ural: [-0.36, 0.90] }   // Abschlepppunkt: Höhe zum Schwerpunkt, Abstand vor der Vorderachse
};

/* ---------- Ladung: wählbar in der Garage, der Bonus kommt nur mit angekuppeltem Anhänger an der Hütte dazu ----------
   mass = Anhänger samt Holz (kg), logs = Stämme, comH = Höhe des Schwerpunkts, sag = Einfederung in Ruhe (m) */
export const CARGO = {
  none: { label: 'Leer', bonus: 0, info: 'Ohne Anhänger' },
  light: { label: 'Holz leicht', bonus: 80, info: 'Halbe Ladung, 6 schlanke Stämme', mass: 320, logs: 6, comH: 0.62, sag: 0.05 },
  heavy: { label: 'Holz schwer', bonus: 180, info: 'Volle Ladung, 12 dicke Stämme', mass: 720, logs: 12, comH: 0.76, sag: 0.07 }
};
/* Der Anhänger selbst, für beide Ladungen gleich. Längen ab Kugelkopf nach hinten. */
export const TRAILER = {
  hitch: { starter: [-0.13, 0.72], fourby: [-0.26, 0.81], ural: [-0.51, 0.86] },   // Kugelkopf am Auto: Höhe zum Schwerpunkt, Abstand hinter der letzten Achse
  coupler: 0.44,      // m – Höhe der Kupplung am gerade stehenden Anhänger
  axle: 2.15, com: 2.0,   // m – Achse und Schwerpunkt. Der Schwerpunkt liegt davor, daraus entstehen rund 7 % Stützlast
  track: 1.5, R: 0.33, W: 0.17, contact: 0.17, travel: 0.17, clear: 0.37,   // schmale, hart gepumpte Reifen, gekröpfte Achse
  muDirt: 0.72, muMud: 0.42, brake: 0.55,   // Haftung, Bremskraft als Anteil der Radlast (bremst mit dem Auto mit)
  bend: 0.9,          // rad – ab diesem Knickwinkel (52°) drückt der Anschlag dagegen
  twist: 0.45,        // rad – so weit darf sich der Anhänger gegen das Auto verdrehen
  steady: 260         // Nm – Reibung der Kupplung, hält ihn beim Rückwärtsfahren ruhig
};

export const LOW_RATIO = 2.5;
export const G = 9.81;

/* ---------- Selbst geschlagenes Holz: Fällen, Ablängen, Aufladen, Verkaufen (harvest.js). Unabhängig von CARGO und BASE ----------
   Ein Baum gibt pieces Stämme. Verkauft wird je Stamm zum festen Preis, das Sägewerk (BASE.saw) schlägt denselben Anteil auf wie beim Holz-Bonus. */
export const LUMBER = {
  price: 24,          // Cr je Stamm. Zum Vergleich: eine Fuhre CARGO.heavy bringt 15 Cr je Stamm auf dem Forstweg, 19 Cr auf der Taiga
  mass: 45,           // kg je Stamm, 2 m lang
  pieces: 3,          // Stämme je Baum
  fell: 2.6, cut: 1.2, load: 0.8,   // s – Säge halten zum Fällen und Ablängen, Hub beim Aufladen
  reach: 13,          // m – so nah muss das Fahrzeug an den Stämmen stehen
  /* Leerer Holzanhänger als eigene Wahl neben CARGO. mass, comH, sag gelten ohne Stamm, full bei maxLogs: dann ist er genau so schwer wie mit CARGO.heavy */
  empty: { label: 'Leerer Anhänger', bonus: 0, info: 'Startet mit 0 Stämmen, für eigenes Holz', mass: 180, maxLogs: 12, comH: 0.5, sag: 0.04, full: { comH: 0.76, sag: 0.07 } },
  /* Ladefläche je Auto: Schwerpunkt der Stämme zum Schwerpunkt des Autos (Höhe leer und voll, Länge). Ohne Eintrag hat das Auto keine */
  bed: { ural: { maxLogs: 14, y: [0.56, 0.64], z: -1.72 } }
};
/* Eintrag zu einer gewählten Ladung: aus CARGO oder der leere Anhänger */
export const cargoOf = key => key === 'empty' ? LUMBER.empty : Object.hasOwn(CARGO, key) ? CARGO[key] : CARGO.none;

/* ---------- Rechenhelfer ---------- */
export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const lerp = (a, b, t) => a + (b - a) * t;
/* Untergrund einer Karte, siehe floor() in maps.js */
export const FLOOR = { earth: 0, gravel: 1, wood: 2, rock: 3 };
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/* =====================================================================
   Garage: Ausbaustufen, Preise und Verdienst.
   CARS, TUNE und WINCH bleiben unangetastet. Eine Stufe überschreibt nur die Werte in "set":
   - CARS.starter ist der Starter ab Werk, seine Stufen gehen von dort nach oben.
   - CARS.fourby, CARS.ural und WINCH sind der VOLLE Ausbau. Beide ab Werk und die Start-Winde liegen
     darunter, ihre letzte Stufe hat ein leeres "set" und ergibt genau CARS bzw. WINCH.
   Stufe 0 ist immer ab Werk dabei. Gekauft wird der Reihe nach, eingebaut werden darf jede eigene Stufe.
   ===================================================================== */
const ALL_TERRAIN = { muDirt: 0.79, muMud: 0.50, fade: 0.42, digMul: 1.06, tread: 0.5 };
const MUD_TERRAIN = { muDirt: 0.84, muMud: 0.60, fade: 0.22, digMul: 1.15, tread: 1 };
export const CAR_PARTS = ['tyre', 'lift', 'drive', 'low'], SHARED_PARTS = ['air', 'winch'];
export const PART_NAMES = { tyre: 'Reifen', lift: 'Fahrwerk', drive: 'Antrieb', low: 'Getriebe', air: 'Reifendruck', winch: 'Seilwinde' };
export const SHOP = {
  starter: {
    price: 0, rear: false, info: 'Leichtes Alltagsauto mit Frontantrieb',
    tyre: [
      { name: 'Straßenreifen', info: 'Schmiert im Lehm schnell zu' },
      { name: 'All-Terrain', price: 120, info: 'Mehr Grip im Lehm, Profil setzt sich langsamer zu', set: ALL_TERRAIN },
      { name: 'Mud-Terrain', price: 260, info: 'Bester Lehmgrip, Stollen reinigen sich beim Drehen selbst', set: MUD_TERRAIN }
    ],
    lift: [
      { name: 'Serienfahrwerk', info: '15 cm Bodenfreiheit' },
      { name: 'Höherlegung', price: 180, info: '+6 cm Bodenfreiheit, +4 cm Federweg', set: { clear: 0.21, comH: 0.56, travel: 0.23 } }
    ],
    drive: [
      { name: 'Frontantrieb', info: 'Offenes Differential, ein Rad dreht leicht durch', set: { driveMax: 0 } },
      { name: 'Allrad-Umbau', price: 280, info: 'Alle vier Räder ziehen, zuschaltbar', set: { driveMax: 1 } },
      { name: 'Sperren', price: 240, info: 'Alle Räder drehen gleich schnell, auch wenn eines in der Luft hängt', set: { driveMax: 2, canLock: true } }
    ],
    low: [
      { name: 'Straßengetriebe', info: 'Nur der normale Gang' },
      { name: 'Low-Range', price: 200, info: '2,5-fache Kraft im Kriechgang, feiner dosierbar am Steilhang', set: { canLow: true } }
    ]
  },
  fourby: {
    price: 900, rear: true, info: 'Große Räder, Allrad und Low-Range ab Werk',
    tyre: [
      { name: 'All-Terrain', info: 'Solider Allrounder, im tiefen Lehm am Limit', set: ALL_TERRAIN },
      { name: 'Mud-Terrain', price: 320, info: 'Bester Lehmgrip, Stollen reinigen sich beim Drehen selbst', set: {} }
    ],
    lift: [
      { name: 'Serienfahrwerk', info: '22 cm Bodenfreiheit', set: { clear: 0.22, comH: 0.68, travel: 0.23 } },
      { name: 'Höherlegung', price: 300, info: '+6 cm Bodenfreiheit, +4 cm Federweg', set: {} }
    ],
    drive: [
      { name: 'Allrad, offen', info: 'Heck- oder Allradantrieb, offene Differentiale', set: { driveMax: 1, canLock: false } },
      { name: 'Sperren', price: 360, info: 'Alle Räder drehen gleich schnell, auch wenn eines in der Luft hängt', set: { driveMax: 2 } }
    ],
    low: [{ name: 'Low-Range', info: 'Kriechgang mit 2,5-facher Kraft, ab Werk dabei' }]
  },
  ural: {
    price: 2500, rear: true, info: 'Schwerer Dreiachser: 6x6 und Low-Range ab Werk, weiter Wendekreis',
    tyre: [
      { name: 'Taiga-Ballonreifen', info: 'Breit und weich, trägt gut, im tiefen Torf am Limit', set: { muDirt: 0.81, muMud: 0.55, fade: 0.34, digMul: 1.02, tread: 0.5 } },
      { name: 'Moor-Stollen', price: 480, info: 'Tiefe Stollen für Torf und Lehm, reinigen sich beim Drehen selbst', set: {} }
    ],
    lift: [
      { name: 'Serien-Blattfedern', info: '34 cm Bodenfreiheit', set: { clear: 0.34, comH: 0.92, travel: 0.26, swing: 0.10 } },
      { name: 'Blattfeder-Paket', price: 440, info: '+6 cm Bodenfreiheit, +5 cm Federweg, Tandem pendelt weiter', set: {} }
    ],
    drive: [
      { name: '6x6, offen', info: 'Alle drei Achsen ziehen fest, Achsdiffs offen', set: { driveMax: 1, canLock: false } },
      { name: 'Tandemsperre', price: 300, info: 'Sperrt die vier Hinterräder, vorn lenkt er frei', set: { driveMax: 2, rearLock: true } },
      { name: 'Volle Achssperren', price: 380, info: 'Alle sechs Räder drehen gleich schnell', set: { driveMax: 2 } }
    ],
    low: [{ name: 'Low-Range', info: 'Kriechgang mit 2,5-facher Kraft, ab Werk dabei' }]
  }
};
/* Gilt für alle Fahrzeuge. air: Anteil auf dem Weg vom Straßen- zum Geländedruck aus CARS (bar, contact) */
export const SHARED = {
  air: [
    { name: 'Straßendruck', info: 'Luft ablassen geht noch nicht', air: 0 },
    { name: 'Ventilausdreher', price: 60, info: 'Etwas Luft ablassen: größere Auflage, sinkt weniger ein', air: 0.5 },
    { name: 'Kompressor', price: 140, info: 'Voller Geländedruck: größte Auflage, sinkt am wenigsten ein', air: 1 }
  ],
  winch: [
    { name: 'Start-Winde', info: '15 m Reichweite, zieht ruhig und langsam', set: { range: 15, maxRope: 17.5, pull: 0.62, speed: 0.4 } },
    { name: 'Verstärkte Winde', price: 220, info: '18 m Reichweite, rund 30 % mehr Zugkraft, holt schneller ein', set: {} }
  ]
};
/* Ausbau, der genau CARS und WINCH entspricht (Vorgabe ohne Garage, z. B. in tests/strecke.mjs, und Sandbox) */
export const FULL = { starter: { tyre: 0, lift: 0, drive: 0, low: 0, air: 2, winch: 1 }, fourby: { tyre: 1, lift: 1, drive: 1, low: 0, air: 2, winch: 1 }, ural: { tyre: 1, lift: 1, drive: 2, low: 0, air: 2, winch: 1 } };
/* Fahrzeugwerte aus Grundwerten + eingebauten Stufen. Nur beim Umbau aufrufen, nicht in der Hauptschleife. */
export function buildSpec(key, fit = FULL[key]) {
  const s = { ...CARS[key], rear: SHOP[key].rear, air: SHARED.air[fit.air].air };
  for (const c of CAR_PARTS) Object.assign(s, SHOP[key][c][fit[c]].set);
  if (s.air < 1) {
    const bar = CARS[key].bar.map(b => parseFloat(b.replace(',', '.')));
    s.contact = [s.contact[0], lerp(s.contact[0], s.contact[1], s.air)];
    s.bar = [s.bar[0], lerp(bar[0], bar[1], s.air).toFixed(1).replace('.', ',') + ' bar'];
  }
  return s;
}
export const buildWinch = (fit = FULL.starter) => ({ ...WINCH, ...SHARED.winch[fit.winch].set });

/* ---------- Verdienst in Credits ----------
   cp: je Checkpoint in der Reihenfolge aus track.js, goal: Zielprämie an der Hütte.
   Wer ohne Ankunft neu startet, bekommt schon bezahlte Checkpoints nur zum Anteil "again" vergütet.
   Nach einer Ankunft zählt wieder alles voll. */
export const PAY = { start: 0, cp: [10, 10, 15, 15, 30, 15, 35], goal: 120, again: 0.4 };

/* Taiga & Furt: längere und härtere Fahrt, dafür mehr je Checkpoint, am Ziel und für das Holz (haul = Faktor auf CARGO.bonus) */
export const PAY_TAIGA = { start: 0, cp: [20, 30, 25, 45, 25, 45], goal: 230, again: 0.4, haul: 1.25 };
export const PAYS = { forst: PAY, taiga: PAY_TAIGA };        // Karte → Auszahlung
/* Bonus für die Ladung auf einer Karte. saw = Stufe des Sägewerks auf dem Hof (BASE.saw), ohne Angabe bleibt es beim Grundwert */
/* Erlös für n selbst geschlagene Stämme { logs, wood, extra, sum }: Stückzahl × Stammpreis, dazu der Anteil des Sägewerks */
export function woodSale(n, saw = 0) { const wood = n * LUMBER.price, extra = Math.round(wood * BASE.saw.stages[saw].bonus); return { logs: n, wood, extra, sum: wood + extra }; }
export const cargoBonus = (pay, key, saw = 0) => Math.round(cargoOf(key).bonus * (pay.haul || 1) * (1 + BASE.saw.stages[saw].bonus));

/* =====================================================================
   Eigener Hof: Ausbaustufen und Preise, unabhängig von SHOP und SHARED.
   Stufe 0 ist immer da, gebaut wird der Reihe nach und nichts wird wieder abgerissen.
   Gemessen an einer vollen Fahrt (Forstweg 250 Cr, Taiga 420 Cr, dazu das Holz): Stufe 1 nach ein bis zwei Fahrten, Stufe 2 als Sparziel neben dem 6x6.
   bonus: so viel mehr bringt jede Holzlieferung am Ziel (Anteil auf den Holz-Bonus der Karte).
   ===================================================================== */
export const BASE = {
  place: { name: 'Hofplatz', stages: [
    { name: 'Matschige Wiese', info: 'Tiefe Spuren zwischen Haus und Tor' },
    { name: 'Schotterplatz', price: 240, info: 'Verdichteter Schotter: die Autos stehen trocken' },
    { name: 'Befestigter Hof', price: 900, info: 'Pflaster mit Randsteinen, Entwässerungsrinne und Hoflampen' }
  ] },
  shop: { name: 'Werkstatt', stages: [
    { name: 'Plane am Holzbock', info: 'Werkzeugkiste und eine Plane gegen den Regen' },
    { name: 'Holz-Unterstand', price: 300, info: 'Offener Carport mit Werkbank und Regalen' },
    { name: 'Forst-Werkstatt', price: 1200, info: 'Halle mit offenem Tor, Werkzeugwand, Reifenstapel und warmem Licht' }
  ] },
  saw: { name: 'Sägewerk & Holzlager', stages: [
    { name: 'Polterplatz', info: 'Ein paar Stämme und ein Sägebock', bonus: 0 },
    { name: 'Überdachtes Lager', price: 220, info: 'Trockenes Stammholz und ein Sägegestell', bonus: 0.15 },
    { name: 'Blockbandsäge', price: 780, info: 'Eigenes Sägewerk mit Bretterstapeln und Förderbock', bonus: 0.35 }
  ] },
  wash: { name: 'Waschplatz', stages: [
    { name: 'Nur ein Eimer', info: 'Der Matsch bleibt vorerst am Auto' },
    { name: 'Waschplatz', price: 120, info: 'Gitterrost, Wasserfässer und Schlauch: spritzt alle Autos auf dem Hof ab' }
  ] }
};

/* ---------- Farbhelfer: sRGB-Hex → lineares RGB (0–1) ---------- */
const lin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
export const rgb = hex => [lin(hex >> 16 & 255), lin(hex >> 8 & 255), lin(hex & 255)];
