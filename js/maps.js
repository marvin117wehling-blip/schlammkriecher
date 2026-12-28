/* =====================================================================
   Karten: Eine Schnittstelle für alle Strecken, ohne Three.js und ohne DOM.
   Physik, Schlamm, Ton, Wald und Anzeige fragen nur noch `map` und kennen keine Strecke mehr beim Namen.
   useMap(key) wechselt die Karte. Danach müssen MudField, Welt und Trip neu entstehen (siehe loadMap in main.js).

   Jede Karte liefert:
     key, name, info, goalName, start, intro      Texte für Garage und Anzeige
     hardHeight(x, z), groundHeight(x, z)         feste Höhe mit und ohne Wurzeln, Steine, Stämme
     pitDepth(x, z), mudDepth(x, z), tiles        Eintiefung, unberührte Schlammdicke, Kacheln für MudField
     tone(tile)                                   Schlammfarben { fresh, deep, high } oder null (Lehm)
     trailDist(x, z)                              Abstand zur nächsten Spur: Farbe, Rollgeräusch, Bewuchs
     floor(x, z), grip                            Untergrund (FLOOR) und Haftung je Untergrund (null = überall Erde)
     water, waterLevel(x, z), flowAt(x, z)        Wasserflächen { x0, x1, z0, z1, level, flow }, Spiegelhöhe dort (sonst −∞), Strömung [x, z]
     border(x, z, out)                            Weltrand: wie weit und in welche Richtung das Auto draußen ist
     START, CHECKPOINTS, GOAL, Trip               Fahrtverlauf. Trip.update(x, z) meldet Checkpoint, 'goal' oder null
     anchors, obstacles()                         Winden-Anker und Hindernisse als stehende Zylinder
     roots, slabs, slabShape                      überfahrbare Wurzeln und Steine für die Darstellung
     scenery, trees(), scatter()                  Standorte von Wald, Felsen und Bewuchs (null = Vorgabe in forest.js)
     cuts                                         Holzeinschlag: Plätze mit markierten, fällbaren Bäumen (cuts.js), fehlt auf dem Hof
     birchBark                                    weiße Birkenrinde statt der allgemeinen Rinde
     decks, places                                nur Taiga: Bohlenwege und Standorte der Bauten
     biome                                        Himmel, Licht, Nebel, Sichtweite (far; optional view = je Qualitätsstufe kürzer)
     coarse                                       ab diesem Abstand (m) zeichnen Boden und Schlamm weniger Dreiecke, fehlt = nie
     home                                         true nur auf dem eigenen Hof (yard.js): keine Strecke, kein Verdienst
     zone                                         Breite der Abschnitte in x zum Ausblenden (Infinity = nur entlang z)
     pay                                          Auszahlung (config.js)
     load()                                       optional: liefert alles Schwere erst bei der ersten Wahl
   ===================================================================== */
import { PAY, PAY_TAIGA, FLOOR, rgb } from './config.js';
import * as T from './track.js';
import { build, LENGTH } from './taiga.js';
import { hof } from './yard.js';
import { FORST_CUTS, TAIGA_CUTS } from './cuts.js';

const PEAT = { fresh: rgb(0x40362b), deep: rgb(0x17120e), high: rgb(0x6d5f4c) };
const STILL = [0, 0];
const forst = {
  key: 'forst', name: 'Forstweg', info: 'Waldweg mit Senke, Wurzelhang, Hohlweg und Steilstück', goalName: 'Forsthütte', arrived: 'An der Forsthütte angekommen.', intro: 'Folge dem Forstweg zur Hütte. Kein Zeitdruck.', length: 370, hard: false, pay: PAY,
  hardHeight: T.hardHeight, groundHeight: T.groundHeight, pitDepth: T.pitDepth, mudDepth: T.mudDepth, tiles: T.MUD_TILES, tone: () => null, trailDist: T.trailDist,
  floor: () => FLOOR.earth, grip: null, water: [], waterLevel: () => -Infinity, flowAt: () => STILL,
  border(x, z, out) {
    const xl = T.edgeL(z) + T.OFFROAD, xr = T.edgeR(z) - T.OFFROAD;
    out[0] = x < xr ? x - xr : x > xl ? x - xl : 0; out[1] = z < T.Z_MIN ? z - T.Z_MIN : z > T.Z_MAX ? z - T.Z_MAX : 0;
  },
  START: T.START, CHECKPOINTS: T.CHECKPOINTS, GOAL: T.GOAL, Trip: T.Trip, anchors: T.ANCHORS, obstacles: T.trackObstacles,
  roots: [...T.ROOTS, ...T.BANK_ROOTS], slabs: T.SLABS, slabShape: T.slabShape, scenery: T.SCENERY, trees: null, scatter: null, cuts: FORST_CUTS, zone: Infinity,
  /* Später Nachmittag, dünne Wolken, Dunst im Wald */
  biome: { horizon: 0xa8a390, zenith: 0x68757c, glow: 0xe0b67c, sun: [0.66, 0.56, 0.5], fog: [0.021, 0.021, 0.021], far: 86, dome: 78, env: 0.55,
    light: { sky: 0xb9c6cf, ground: 0x7d674d, power: 1.8, sun: 0xffe3c4, sunPower: 3.0 }, bake: { floor: [0.09, 0.066, 0.042], trees: [0.03, 0.034, 0.02], count: 90 }, leaf: [1, 1, 1] }
};
const taiga = {
  key: 'taiga', name: 'Taiga & Furt', info: 'Furt, Torfmoor, Knüppeldamm und Felsanstieg mit zwei Gabelungen', goalName: 'Holzdepot', arrived: 'Am Taiga-Holzdepot angekommen.', intro: 'Durch die Furt und das Moor zum Holzdepot. Nimm dir Zeit.', length: LENGTH, hard: true, pay: PAY_TAIGA, load: build, zone: 40, coarse: 26, birchBark: true, cuts: TAIGA_CUTS,
  /* Torf: fast schwarz und satt nass, wo er gepresst ist, trocken deutlich heller und matt. Oben am Fels gewöhnlicher Lehm. */
  tone: p => p.tz >= 47 || p.tz < 30 ? null : PEAT,
  /* Kühler, leicht diesiger Himmel, weite Sicht */
  biome: { horizon: 0xa9b3b5, zenith: 0x6c7f8c, glow: 0xd9d2bd, sun: [0.6, 0.5, 0.62], fog: [0.0118, 0.0135, 0.0175], far: 150, view: [150, 128, 100], dome: 138, env: 0.62,
    light: { sky: 0xbfd0da, ground: 0x6f6a58, power: 1.75, sun: 0xfff0dc, sunPower: 2.7 }, bake: { floor: [0.075, 0.075, 0.055], trees: [0.03, 0.038, 0.03], count: 54 }, leaf: [1.12, 1.1, 1.02] }
};
export const MAPS = { forst, taiga };
/* Der eigene Hof ist keine Strecke: Er steht nicht in MAPS, zählt nicht im Spielstand und wird nur über useMap(HOME) geladen */
export const HOME = 'hof';

/* Die gerade geladene Karte */
export let map = forst;
export function useMap(key) {
  map = key === HOME ? hof : Object.hasOwn(MAPS, key) ? MAPS[key] : forst;
  if (map.load) { Object.assign(map, map.load()); map.load = null; }   // große Karten rechnen ihre Daten erst bei der ersten Wahl
  return map;
}
