/* Prüfung von Manifest, Icons und Dateiliste des Service Workers ohne Browser:  node tests/pwa.mjs */
import { readFileSync, readdirSync, existsSync } from 'node:fs';

const root = new URL('../', import.meta.url), text = f => readFileSync(new URL(f, root), 'utf8');
let failed = 0;
const check = (ok, name, info = '') => { if (!ok) failed++; console.log(`${ok ? '  ok  ' : 'FEHLER'} ${name}${info ? '  – ' + info : ''}`); };
/* Breite, Höhe und Farbtyp stehen im IHDR-Block (Typ 6 = mit Transparenz) */
const png = f => { const b = readFileSync(new URL(f, root)); return b.toString('latin1', 1, 4) === 'PNG' ? { w: b.readUInt32BE(16), h: b.readUInt32BE(20), alpha: b[25] === 6 || b[25] === 4 || b.includes('tRNS') } : {}; };

console.log('Manifest und Icons');
const m = JSON.parse(text('manifest.json')), html = text('index.html'), css = text('style.css'), sw = text('sw.js');
check(m.start_url === './' && m.scope === './' && m.icons.every(i => i.src.startsWith('./icons/')), 'alle Pfade sind relativ');
check(m.display === 'fullscreen' && m.orientation === 'landscape', 'Vollbild im Querformat');
for (const i of m.icons) { const p = png(i.src); check(`${p.w}x${p.h}` === i.sizes && (i.purpose === 'any' || !p.alpha), i.src, `${i.sizes} ${i.purpose}`); }
const a = png('icons/apple-touch-icon.png'); check(a.w === 180 && a.h === 180 && !a.alpha, 'apple-touch-icon: 180x180 ohne Transparenz');
check(html.includes(`name="theme-color" content="${m.theme_color}"`) && css.includes(`--panel-solid: ${m.background_color}`), 'Startfarbe in Manifest, HTML und CSS gleich', m.background_color);

console.log('Service Worker');
const list = n => [...sw.match(new RegExp(`const ${n} = \\[([\\s\\S]*?)\\n\\];`))[1].matchAll(/'([^']+)'/g)].map(x => x[1]), app = list('APP'), extra = list('EXTRA');
const js = readdirSync(new URL('js/', root)).filter(f => f.endsWith('.js')).map(f => './js/' + f);
check(js.every(f => app.includes(f)), 'jedes Modul aus js/ steht in APP', js.filter(f => !app.includes(f)).join(' ') || `${js.length} Module`);
check([...app, ...extra].every(f => f.startsWith('https:') || (f.startsWith('./') && existsSync(new URL(f, root)))), 'jede Datei der Listen gibt es, eine fehlende würde die Einrichtung abbrechen');
check(extra.includes(JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports.three), 'Three.js wie in der Import-Map');

console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nAlles in Ordnung'); process.exit(failed ? 1 : 0);
