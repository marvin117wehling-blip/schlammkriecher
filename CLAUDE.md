# Project: Schlammkriecher (Mobile Offroad-Mudcrawl)

## Ziel & Plattform
- Entschleunigtes Einzelspieler-Offroad-Spiel im Stil von MudRunner (kein Arcade-Rennen).
- Zielplattform: Smartphone im Querformat (WebGL via Three.js, später installierbar als Vollbild-PWA).
- Hosting: GitHub Pages direkt aus dem `main`-Branch (Root).

## Verbindliche Technik-Regeln
- KEIN Build-Schritt: Kein Vite, Webpack, TypeScript oder `npm run build`. Ausschließlich reines HTML, CSS und ES-Module-JavaScript (`.js`) mit Three.js per CDN-Import-Map.
- Bestehende Physik- und Tuning-Blöcke `TUNE` und `CARS` beibehalten und nicht stillschweigend umskalieren.
- Zwei-Schichten-Schlammmodell (64x64-Kacheln nur in den Matsch-Passagen, Liste `MUD_TILES`) bleibt Single Source of Truth für Physik-Abfrage und Mesh-Verformung.
- Mobile-First-Steuerung: `touch-action: none`, `overscroll-behavior: none`, `viewport-fit=cover`, saubere Multi-Touch-Pointer-IDs für gleichzeitiges Lenken + analoges Gaspedal.
- Performance: Pixel-Ratio gedeckelt, adaptive Qualitätsstufen (erst Auflösung und Schattenkarte, dann Klarlack, Pfützen und Bodenrelief), keine unnötigen Objekt-Allokationen in der Hauptschleife, Wälder/Felsen per `InstancedMesh`.

## Ziel-Dateistruktur (bei Modularisierung)
- `index.html` – Einstiegspunkt, Layout, Import-Map
- `style.css` – Touch-HUD & Vollbild-Styling
- `manifest.json`, `icons/` – installierbare Vollbild-PWA, nur relative Pfade (GitHub-Pages-Unterpfad). Alle PNGs stammen aus `icons/icon.svg`
- `sw.js` – Service Worker: Spieldateien zuerst aus dem Netz, Icons und Three.js zuerst aus dem Cache. Neue Dateien in `js/` in die Liste `APP` eintragen, bei geänderten Icons oder Three.js-Version `CACHE_VERSION` erhöhen
- `js/config.js` – `TUNE`, `CARS`, `WINCH`, Ausbaustufen und Preise (`SHOP`, `SHARED`, `PAY`). `CARS.fourby` und `WINCH` sind der volle Ausbau, schwächere Stufen überschreiben nur einzelne Werte in `set`. `CARGO` (Ladungen: Masse, Bonus) und `TRAILER` (Maße des Anhängers) gelten nur mit Anhänger
- `js/progress.js` – Credits, gekaufte/eingebaute Teile, gewählte Ladung, Speicherstand (`localStorage`), Text-Backup, Sandbox (ohne DOM und Three.js)
- `js/track.js` – Streckendaten ohne Three.js: Wegverlauf, Höhenfunktion, Gruben, Hindernisse, Anker, Checkpoints
- `js/mudpatch.js` – Zwei-Schichten-Schlamm, Verdrängung & Mesh-Update
- `js/physics.js` – Federung, Radlast, Schlupf, Sperre, Low-Range, Bodenfreiheit
- `js/trailer.js` – Einachs-Holzanhänger ohne Three.js: eigener starrer Körper, Kupplung als genau berechneter Stoß am Kugelkopf, Räder im Schlamm, Anschlag bei Knick, Hindernisse. Hängt in `Vehicle.trailer`, `car.hitch(key)` kuppelt an oder ab. Ohne Anhänger (`none`) bleibt die Physik bitgleich
- `js/textures.js` – prozedurale, kachelbare PBR-Texturen (einmal beim Start gerechnet). Farbbilder haben den linearen Mittelwert `MEAN`, den Farbton geben die Vertex-Farben vor. Ausnahmen stehen in `NO_TILE`: Blattwerk (`foliage`, Felder in `LEAF`, eigene Mip-Kette, damit Bäume in der Ferne nicht ausdünnen), Reifen, Schnittholz, Kontaktschatten (`contact`, `axle`)
- `js/sky.js` – Himmelkuppel, gebackene Umgebung für Spiegelungen (`PMREMGenerator`), Nebel, Sonne, mitgeführter Schatten je Qualitätsstufe
- `js/ground.js` – Bodenmaterialien: Gelände, Schlamm nass bis matt, Pfützenwasser
- `js/dirt.js` – Matsch am Auto: Aufbau je Rad (reine Rechnung) und Shader-Zusatz
- `js/geo.js` – Baukasten für Formen ohne externe Modelle: `Build` mit `box`, `loft`, `lathe`, `tube`, `extrude`, sammelt alles in eine Geometrie je Material
- `js/vehicles.js` – Fahrzeugmodelle, Reifen je Ausbaustufe, sichtbare Garagenteile (Winde, Dachträger, Schnorchel), Holzanhänger (`makeTrailer`), Kontaktschatten. Radausschnitte in `ARCH`, Reifen misst außen genau `R` aus `CARS`, Seilöse sitzt auf `WINCH.mount`
- `js/forest.js` – Wald und Unterholz als `InstancedMesh` je 40 m Strecke: Baumarten (`CROWNS`), Bewuchs neben der Spur (`scatter`, ohne Hindernis), Materialien der Kulisse, Dichte je Qualitätsstufe. Standorte der Bäume kommen aus `SCENERY` in `js/track.js`
- `js/world.js` – Darstellung: Gelände, Wurzeln, Schilder, Zielhütte, Ankerbäume, Windenseil. `setLevel()` schaltet alle Qualitätsstufen der Grafik
- `js/effects.js` – Partikel: Erdbrocken und Auspuffstoß (feste Pools, Drosselung je Qualitätsstufe)
- `js/audio.js` – Ton aus reiner Web Audio API: Klangschleifen, Einzelgeräusche, Mischung, Entsperren, Stumm/Pause. Dauerklänge ohne helle Klicks, vor jedem WaveShaper Pegel unter 1
- `js/haptics.js` – kurze Vibrationsimpulse, abschaltbar in der Garage
- `js/ui.js` – Touch-Steuerung, Kamera-Gesten, HUD, Reset, Garage
- `js/main.js` – Game-Loop, Adaptive Quality, Bootstrapping

## Arbeitsweise
- Kleine, nachvollziehbare Änderungen pro Commit.
- Nach jedem Umbau auf konsistente ES-Modul-Importe (relative Pfade mit `.js`-Endung!) und fehlerfreie Syntax prüfen.
- Nach Änderungen an Strecke, Schlamm oder Physik `node tests/strecke.mjs` laufen lassen, nach Änderungen an Teilen, Preisen oder Speicherstand `node tests/garage.mjs`, nach Änderungen an Ton, Partikeln oder Vibration `node tests/rueckmeldung.mjs` und `node tests/klang.mjs` (rechnet die Klangkette während der Fahrt durch: Kappen, Klicks, Höhen, Glättung), nach Änderungen an Texturen, Nässekarte oder Matsch am Auto `node tests/grafik.mjs`, nach Änderungen an Wald, Kamera, Reifen oder Radhäusern `node tests/wald.mjs` (Fahrkorridor, Blick der Kamera durch die echten Zweige, Radfreigang), nach Änderungen am Anhänger oder an der Fahrphysik `node tests/anhaenger.mjs` (Leerfahrt bitgleich über einen Fingerabdruck, Kupplung, Reset, Winde, Schlamm), nach neuen oder umbenannten Dateien und Änderungen an Manifest, Icons, Import-Map oder Service Worker `node tests/pwa.mjs`. Alle ohne Abhängigkeiten.
- Bäume und Büsche nie als halb durchsichtige Flächen, nur ausgestanzt (`alphaTest`), Zweige am Weg bleiben über der Kamera.
- Eigene Shader-Zusätze nur über `patch()` in `js/ground.js`: Fehlt eine Stelle in Three.js, erscheint eine Warnung in der Konsole. Nach Änderungen daran alle drei Stufen im Browser ansehen (`#test` in der Adresse, dann `__t.setLevel(0…2)`).
- Bei jeder Antwort kurz dazusagen, was genau auf dem Handy live getestet werden soll.
