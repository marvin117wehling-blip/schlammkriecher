# Project: Schlammkriecher (Mobile Offroad-Mudcrawl)

## Ziel & Plattform
- Entschleunigtes Einzelspieler-Offroad-Spiel im Stil von MudRunner (kein Arcade-Rennen).
- Zielplattform: Smartphone im Querformat (WebGL via Three.js, später installierbar als Vollbild-PWA).
- Hosting: GitHub Pages direkt aus dem `main`-Branch (Root).

## Verbindliche Technik-Regeln
- KEIN Build-Schritt: Kein Vite, Webpack, TypeScript oder `npm run build`. Ausschließlich reines HTML, CSS und ES-Module-JavaScript (`.js`) mit Three.js per CDN-Import-Map.
- Bestehende Physik- und Tuning-Blöcke `TUNE` und `CARS` beibehalten und nicht stillschweigend umskalieren.
- Zwei-Schichten-Schlammmodell (64x64-Kacheln nur in den Matsch-Passagen, Liste `tiles` der Karte, auf dem Forstweg `MUD_TILES`) bleibt Single Source of Truth für Physik-Abfrage und Mesh-Verformung.
- Mobile-First-Steuerung: `touch-action: none`, `overscroll-behavior: none`, `viewport-fit=cover`, saubere Multi-Touch-Pointer-IDs für gleichzeitiges Lenken + analoges Gaspedal.
- Performance: Pixel-Ratio gedeckelt, adaptive Qualitätsstufen (erst Auflösung und Schattenkarte, dann Klarlack, Pfützen und Bodenrelief), keine unnötigen Objekt-Allokationen in der Hauptschleife, Wälder/Felsen per `InstancedMesh`.

## Ziel-Dateistruktur (bei Modularisierung)
- `index.html` – Einstiegspunkt, Layout, Import-Map
- `style.css` – Touch-HUD & Vollbild-Styling
- `manifest.json`, `icons/` – installierbare Vollbild-PWA, nur relative Pfade (GitHub-Pages-Unterpfad). Alle PNGs stammen aus `icons/icon.svg`
- `sw.js` – Service Worker: Spieldateien zuerst aus dem Netz, Icons und Three.js zuerst aus dem Cache. Neue Dateien in `js/` in die Liste `APP` eintragen, bei geänderten Icons oder Three.js-Version `CACHE_VERSION` erhöhen
- `js/config.js` – `TUNE`, `CARS`, `WINCH`, Ausbaustufen und Preise (`SHOP`, `SHARED`), Auszahlung je Karte (`PAYS`: `PAY` für den Forstweg, `PAY_TAIGA`), Griff und Rollwiderstand je Bodenart (`FLOOR`), Ausbau des Hofs (`BASE`: Stufen, Preise, Holz-Bonus des Sägewerks). `CARS.fourby`, `CARS.ural` und `WINCH` sind der volle Ausbau, schwächere Stufen überschreiben nur einzelne Werte in `set`. `CARGO` (Ladungen: Masse, Bonus) und `TRAILER` (Maße des Anhängers) gelten nur mit Anhänger. `LUMBER` ist das eigene Holz: Stammpreis, Gewicht, Schnittzeiten, Reichweite, leerer Anhänger (`empty`, Ladung wie in `CARGO`, aber bewusst nicht darin) und Pritsche (`bed`). Ladungen immer über `cargoOf(key)` lesen, Verkauf nur über `woodSale()`. Felder nur für den Dreiachser (`tandem`, `swing`, `turn`, `hoops`, `sill`, `driveMin`, `ford`, `hold`) sind dort erklärt, fehlen sie, gilt das Verhalten der Vierradautos
- `js/progress.js` – Credits, gekaufte/eingebaute Teile, gewählte Ladung, gewählte Karte und Fahrten je Karte, Ausbau des Hofs (`base`, `build`), Holz-Bonus samt Sägewerk (`bonus`), Holz-Konto (`wood`, `felled`, `stock`, `sell`, `sellStock`), Speicherstand (`localStorage`), Text-Backup, Sandbox (ohne DOM und Three.js)
- `js/maps.js` – gemeinsame Schnittstelle aller Karten (`MAPS`, `map`, `useMap`), ohne DOM und Three.js
- `js/yard.js` – eigener Hof ohne Three.js: Plan (Stellplätze, Werkstatt, Sägewerk, Waschplatz, Tor), Gelände, Hindernisse je Ausbaustufe. `UNLOAD` ist der Polterplatz am Sägewerk (eigenes Holz bis zum Verkauf), `BOARD` (Tafel) ist für spätere Aufträge freigehalten
- `js/yardlook.js` – Aussehen des Hofs: Bodenfarbe, ein Bauplan je Stufe (`STAGES`), Haus, Tor, Zaun
- `js/hub.js` – Betrieb auf dem Hof: Fuhrpark auf den Stellplätzen, ruhige Kamera, Auswahl unten, Seitenblätter „Auf Tour“ und „Hof ausbauen“, Waschen
- `js/taiga.js` – Karte „Taiga & Furt“ ohne Three.js: Wegenetz mit zwei Gabelungen (`near`), Gelände, Furt, Moor, Bohlen, Felsstufen, Hindernisse, Anker, Checkpoints
- `js/cuts.js` – Holzeinschläge beider Karten als reine Daten (`FORST_CUTS`, `TAIGA_CUTS`): Bäume und Schild je Platz, hängen als `cuts` an der Karte
- `js/harvest.js` – Regeln beim Holzmachen ohne Three.js: `Harvest` mit Zustand je Baum (steht, fällt, liegt, abgelängt) und je Stamm, Fallrichtung, `offer()` = was die Aktions-Taste gerade kann, `load()`, `reset()`. `onBoard(car)`, `unload(car)` zählen und leeren Anhänger und Pritsche
- `js/player.js` – Waldarbeiter ohne Three.js: Gehen über Gelände, Schlamm und Wasser, Anstoßen, Platz neben der Fahrertür (`WALK`)
- `js/foot.js` – Zu Fuß: Aus- und Einsteigen, Stick, Aktions-Taste mit Fortschritt, Schulterkamera (`LOOK`), Ton und Vibration beim Holzmachen
- `js/woodlook.js` – Aussehen: Farbbänder, Stümpfe, liegende und schwebende Stämme, Schilder, Waldarbeiter mit Säge, Holzstapel auf dem Hof. Fester Vorrat als `InstancedMesh`
- `js/water.js` – Wasserwiderstand, Auftrieb und Dämpfung für Auto und Anhänger (`WATER`), ohne Three.js
- `js/forst.js`, `js/taigalook.js` – Aussehen je Karte: Bodenfarbe, Wegweiser, Checkpoints, Gebäude, Bohlen
- `js/props.js` – Kleinteile für alle Karten: Schilder, Pfosten
- `js/track.js` – Streckendaten des Forstwegs ohne Three.js: Wegverlauf, Höhenfunktion, Gruben, Hindernisse, Anker, Checkpoints
- `js/mudpatch.js` – Zwei-Schichten-Schlamm, Verdrängung & Mesh-Update
- `js/physics.js` – Federung, Radlast, Schlupf, Sperre, Low-Range, Bodenfreiheit. Rechnet mit `car.wheels.length` Rädern (4 oder 6, je Achse links, rechts, von vorn nach hinten), nie mit einer festen 4. Hinterste Achse: `car.rearZ`. Tandemräder gleichen ihre Last über einen Balancier aus (`w.pair`, `w.lean`)
- `js/trailer.js` – Einachs-Holzanhänger ohne Three.js: eigener starrer Körper, Kupplung als genau berechneter Stoß am Kugelkopf, Räder im Schlamm, Anschlag bei Knick, Hindernisse. Hängt in `Vehicle.trailer`, `car.hitch(key)` kuppelt an oder ab. Ohne Anhänger (`none`) bleibt die Physik bitgleich. `stow(n)` legt eigene Stämme auf den leeren Anhänger, am Dreiachser `car.stow(n)` auf die Pritsche: Masse, Schwerpunkt und Trägheit wachsen mit
- `js/textures.js` – prozedurale, kachelbare PBR-Texturen (einmal beim Start gerechnet). Farbbilder haben den linearen Mittelwert `MEAN`, den Farbton geben die Vertex-Farben vor. Ausnahmen stehen in `NO_TILE`: Blattwerk (`foliage`, Felder in `LEAF`, eigene Mip-Kette, damit Bäume in der Ferne nicht ausdünnen), Reifen, Schnittholz, Kontaktschatten (`contact`, `tandem`, `axle`)
- `js/sky.js` – Himmelkuppel, gebackene Umgebung für Spiegelungen (`PMREMGenerator`), Nebel, Sonne, mitgeführter Schatten je Qualitätsstufe
- `js/ground.js` – Bodenmaterialien: Gelände, Schlamm nass bis matt, Pfützenwasser, Flusswasser
- `js/dirt.js` – Matsch am Auto: Aufbau je Rad (reine Rechnung) und Shader-Zusatz (`TANDEM` = dritte Achse, eigene Shader-Fassung nur für den LKW)
- `js/geo.js` – Baukasten für Formen ohne externe Modelle: `Build` mit `box`, `loft`, `lathe`, `tube`, `extrude`, sammelt alles in eine Geometrie je Material
- `js/parts.js` – gemeinsame Bauteile der Fahrzeugmodelle: Farben, Radläufe, Sitze, Lenkrad, Kennzeichen, Reifen (`tyreBuild`), Felgen (`wheelRim`)
- `js/ural.js` – Modell des Taiga 6x6 und seine Anbauteile. Lackiert sind nur Haube, Kotflügel und Haus, alles andere ist matt. `STACK` = Auspuffende, von dort kommt der Rauch
- `js/vehicles.js` – Fahrzeugmodelle von Starter und 4x4, Zusammenbau aller Autos (`makeCar`), Reifen je Ausbaustufe, sichtbare Garagenteile (Winde, Dachträger, Schnorchel), Holzanhänger (`makeTrailer`), Kontaktschatten. Radausschnitte in `ARCH`, Reifen misst außen genau `R` aus `CARS`, Seilöse sitzt auf `WINCH.mount`
- `js/forest.js` – Wald und Unterholz als `InstancedMesh` je 40 m Strecke: Baumarten (`CROWNS`), Bewuchs neben der Spur (`scatter`, ohne Hindernis), Materialien der Kulisse, Dichte je Qualitätsstufe. Standorte der Bäume kommen aus `SCENERY` in `js/track.js`
- `js/world.js` – Darstellung: Gelände, Wurzeln, Schilder, Zielhütte, Ankerbäume, Windenseil, gröbere Dreieckslisten in der Ferne auf großen Karten. `setLevel()` schaltet alle Qualitätsstufen der Grafik
- `js/effects.js` – Partikel: Erdbrocken, Auspuffstoß und Gischt (nur auf Karten mit Wasser) (feste Pools, Drosselung je Qualitätsstufe)
- `js/audio.js` – Ton aus reiner Web Audio API: Klangschleifen, Einzelgeräusche, Mischung, Entsperren, Stumm/Pause. Dauerklänge ohne helle Klicks, vor jedem WaveShaper Pegel unter 1. Motorcharakter je Auto in `VOICE` (ohne Eintrag gilt `CAR`)
- `js/haptics.js` – kurze Vibrationsimpulse, abschaltbar in der Garage
- `js/ui.js` – Touch-Steuerung, Kamera-Gesten, HUD, Reset, Garage mit Kartenwahl. Kamera: `HANG` = Zuschläge mit Anhänger, `BULK` = Zuschläge für den langen LKW (`top` hält sie unter den Zweigen)
- `js/main.js` – Game-Loop, Kartenwechsel, Adaptive Quality, Bootstrapping

## Karten
- Karten hängen in `MAPS` (`js/maps.js`). Physik, Schlamm, Ton, Wald und Anzeige fragen nur `map` und nennen keine Strecke beim Namen. Neue Karte: Daten in ein eigenes Modul ohne Three.js, Aussehen in `LOOKS` (`js/world.js`), Auszahlung in `PAYS` (`js/config.js`).
- Der Forstweg bleibt unverändert: Werte, Rillen, Checkpoints und Physik. Alles Neue (Wasser, Bodenarten) wird dort übersprungen, nicht mit null gerechnet.
- Wege, Bohlen und Anker auf „Taiga & Furt“ sind für einen breiteren 6x6 mit Anhänger ausgelegt. Nicht enger bauen.
- Wechsel nur über `loadMap()` in `js/main.js`: Eingaben, Winde, Anhänger und Schlamm beginnen neu, `world.dispose()` gibt die alte Karte frei.

## Eigener Hof
- Der Hof ist eine Karte mit `home: true` (`HOME` in `js/maps.js`), steht aber nicht in `MAPS` und `PAYS`: keine Checkpoints, kein Verdienst. `save.map` behält die zuletzt gewählte Strecke.
- Vor dem Laden setzt `prepareYard()` Ausbau und Auto in `yard`. Werkstatt, Sägewerk und Waschplatz tauscht `world.rebuild(key)` einzeln aus, ein neuer Hofplatz lädt den Hof neu (Gelände und Schlamm ändern sich).
- In der ruhigen Ansicht steht die Fahrt, das Schattenbild wird nur nach Änderungen neu gerechnet (`hub.wake()`). Warmes Licht nur über leuchtende Flächen, keine zusätzlichen Lichtquellen.
- Auf dem Hof hängt der Anhänger nie am aktiven Auto, er parkt daneben.

## Zu Fuß und Holzeinschlag
- Fällbare Bäume stehen nur in `js/cuts.js`, mindestens 6 m weg von jedem Winden-Anker, neben der Spur und trocken. Anker werden nie fällbar.
- `mode.foot` (`js/ui.js`) schaltet alle Fahreingaben ab, `car.handbrake` hält das Auto. Jeder Wechsel (Aussteigen, Einsteigen, Garage, Reset, App-Wechsel) läuft über `release()`, neue Halte-Elemente melden sich mit `onRelease()` an.
- Ein gefällter Baum schaltet nur seine eigenen Instanzen um (`forest.js`, `pose` und `stem`), der Wald wird nie neu gebaut. Liegendes Holz hat keine Kollision mit dem Auto, der Stumpf schon.
- Ein Neustart lässt alle Bäume nachwachsen und verwirft geladenes Holz. Kartenwechsel, Hof, Abkuppeln und Umsteigen legen es auf den Hof (`save.stock`). Bezahlt wird genau einmal: am Ziel oder über „Stämme verkaufen“ auf dem Hof.

## Speicherstand
- Das Holz-Konto (`wood`) steht erst nach dem ersten gefällten Baum im Spielstand.
- Der Ausbau des Hofs (`base`) steht erst nach dem ersten Bau im Spielstand. „Auf dem Hof starten“ liegt getrennt davon unter `schlammkriecher.hofstart`.
- Neue Fahrzeuge stehen erst nach dem Kauf im Spielstand (`normalize()` in `js/progress.js`). Alte Stände müssen Zeichen für Zeichen gleich bleiben, `tests/garage.mjs` prüft das mit wörtlichen Ständen.

## Arbeitsweise
- Kleine, nachvollziehbare Änderungen pro Commit.
- Nach jedem Umbau auf konsistente ES-Modul-Importe (relative Pfade mit `.js`-Endung!) und fehlerfreie Syntax prüfen.
- Nach Änderungen an Strecke, Schlamm oder Physik `node tests/strecke.mjs` laufen lassen, nach Änderungen an der zweiten Karte, am Wasser oder an der Kartenschnittstelle `node tests/taiga.mjs` (rund 40 s; einzelne Teile: `node tests/taiga.mjs wasser moor`), nach Änderungen an Teilen, Preisen oder Speicherstand `node tests/garage.mjs`, nach Änderungen am Hof, an `BASE` oder am Holz-Bonus `node tests/hof.mjs`, nach Änderungen an Ton, Partikeln oder Vibration `node tests/rueckmeldung.mjs` und `node tests/klang.mjs` (rechnet die Klangkette während der Fahrt durch: Kappen, Klicks, Höhen, Glättung), nach Änderungen an Texturen, Nässekarte oder Matsch am Auto `node tests/grafik.mjs`, nach Änderungen an Wald, Kamera, Reifen oder Radhäusern `node tests/wald.mjs` (Fahrkorridor, Blick der Kamera durch die echten Zweige, Radfreigang), nach Änderungen am Anhänger oder an der Fahrphysik `node tests/anhaenger.mjs` (Leerfahrt bitgleich über einen Fingerabdruck, Kupplung, Reset, Winde, Schlamm), nach neuen oder umbenannten Dateien und Änderungen an Manifest, Icons, Import-Map oder Service Worker `node tests/pwa.mjs`, nach Änderungen am Dreiachser, an der Radschleife oder am Heck `node tests/laster.mjs` (rund 30 s, einzelne Teile: `node tests/laster.mjs modell kontakt`), nach Änderungen an `LUMBER`, Einschlagplätzen, Gehen oder Aufladen `node tests/holz.mjs` (einzelne Teile: `node tests/holz.mjs plaetze zyklus`). Alle ohne Abhängigkeiten.
- Bäume und Büsche nie als halb durchsichtige Flächen, nur ausgestanzt (`alphaTest`), Zweige am Weg bleiben über der Kamera.
- Eigene Shader-Zusätze nur über `patch()` in `js/ground.js`: Fehlt eine Stelle in Three.js, erscheint eine Warnung in der Konsole. Nach Änderungen daran alle drei Stufen im Browser ansehen (`#test` in der Adresse, dann `__t.setLevel(0…2)`).
- Bei jeder Antwort kurz dazusagen, was genau auf dem Handy live getestet werden soll.
