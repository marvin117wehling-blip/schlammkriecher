/* =====================================================================
   Prozedurale PBR-Texturen: einmal beim Start gerechnet, danach nur noch benutzt.
   Oben reine Rechnung ohne DOM und Three.js (siehe tests/grafik.mjs), unten createTextures().

   Alles kachelt: Rauschgitter und Stempel laufen am Rand in den Anfang hinein.
   Farbbilder sind auf den gleichen linearen Mittelwert (MEAN) gebracht. Den Farbton geben weiter die
   Vertex-Farben vor, das Material gleicht mit GAIN aus. So bleiben alle Farbwerte an einer Stelle.
   Detailbilder sparen Texturplätze:
     Boden:     R, G = Neigung in x und z, B = Rauheit (zugleich Höhe der feinen Struktur)
     Übriges:   R = Höhe (bumpMap liest R), G = Rauheit (roughnessMap liest G)
   ===================================================================== */
import { clamp, lerp, smooth, rgb } from './config.js';

export const MEAN = 0.3, GAIN = 1 / MEAN;

/* ---------- Bausteine ---------- */
const random = s => () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
/* fBM aus Wertrauschen, 0–1 um 0,5. px, py = Gitterfelder je Kachel in der ersten Oktave (ungleich = gestreckte Struktur) */
export function fbm(W, H, px, py, oct, seed, gain = 0.5) {
  const out = new Float32Array(W * H), rnd = random(seed), i0 = new Uint16Array(W), i1 = new Uint16Array(W), fx = new Float32Array(W);
  let amp = 1, sum = 0;
  for (let o = 0; o < oct; o++, px *= 2, py *= 2, amp *= gain) {
    const g = new Float32Array(px * py), L = new Float32Array(px); for (let n = 0; n < g.length; n++) g[n] = rnd();
    for (let x = 0; x < W; x++) { const u = x / W * px, i = Math.floor(u), f = u - i; i0[x] = i; i1[x] = (i + 1) % px; fx[x] = f * f * (3 - 2 * f); }
    for (let y = 0; y < H; y++) {
      const v = y / H * py, j = Math.floor(v), f = v - j, s = f * f * (3 - 2 * f), a = j * px, b = (j + 1) % py * px, row = y * W;
      for (let p = 0; p < px; p++) L[p] = amp * (g[a + p] + (g[b + p] - g[a + p]) * s);       // erst die Gitterzeile, dann nur noch in x
      for (let x = 0; x < W; x++) { const l = L[i0[x]]; out[row + x] += l + (L[i1[x]] - l) * fx[x]; }
    }
    sum += amp;
  }
  for (let n = 0; n < out.length; n++) out[n] /= sum;
  return out;
}
/* Doppelte Kantenlänge, weich gemittelt und kachelbar */
function double(h, S) {
  const D = S * 2, out = new Float32Array(D * D);
  for (let y = 0; y < S; y++) { const b = (y + 1) % S * S, a = y * S; for (let x = 0; x < S; x++) {
    const q = (x + 1) % S, p0 = h[a + x], p1 = h[a + q], p2 = h[b + x], p3 = h[b + q], k = y * 2 * D + x * 2;
    out[k] = p0; out[k + 1] = (p0 + p1) / 2; out[k + D] = (p0 + p2) / 2; out[k + D + 1] = (p0 + p1 + p2 + p3) / 4;
  } }
  return out;
}
/* Zellmuster: Abstand zur Kante zwischen zwei Zellen (0 = Kante). count = Zellen je Kachel, verzerrt durch warp (Kantenlänge S · step) */
function cells(S, count, seed, warp, amount, step = 1) {
  const rnd = random(seed), cx = new Float32Array(count * count), cy = new Float32Array(count * count), out = new Float32Array(S * S);
  for (let n = 0; n < cx.length; n++) { cx[n] = rnd(); cy[n] = rnd(); }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const w = (warp[(y * S * step + x) * step] - 0.5) * amount, u = x / S * count + w, v = y / S * count - w, i = Math.floor(u), j = Math.floor(v); let a = 9, b = 9;
    for (let q = j - 1; q <= j + 1; q++) for (let p = i - 1; p <= i + 1; p++) {
      const k = (q + count) % count * count + (p + count) % count, dx = p + cx[k] - u, dy = q + cy[k] - v, d = dx * dx + dy * dy;
      if (d < a) { b = a; a = d; } else if (d < b) b = d;
    }
    out[y * S + x] = Math.sqrt(b) - Math.sqrt(a);
  }
  return out;
}
/* Ellipse mit weichem Rand, über die Kachelkante hinweg. put(Index, Deckung 0–1) */
function stamp(W, H, x, y, rx, ry, ang, put) {
  const c = Math.cos(ang), s = Math.sin(ang), r = Math.ceil(Math.max(rx, ry)) + 1, X = Math.floor(x), Y = Math.floor(y);
  for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
    const dx = X + i - x, dy = Y + j - y, a = (dx * c + dy * s) / rx, b = (dy * c - dx * s) / ry, d = a * a + b * b;
    if (d < 1) put(((Y + j) % H + H) % H * W + ((X + i) % W + W) % W, 1 - d);
  }
}
const encode = new Uint8Array(4097); for (let n = 0; n <= 4096; n++) { const c = n / 4096; encode[n] = Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)); }
const image = (w, h) => { const data = new Uint8ClampedArray(w * h * 4); for (let n = 3; n < data.length; n += 4) data[n] = 255; return { w, h, data }; };
/* Lineare Farbwerte (3 je Punkt) → sRGB-Bild mit Mittelwert MEAN je Kanal. Hue-Unterschiede innerhalb des Bildes bleiben erhalten. */
function colorImage(w, h, C) {
  const im = image(w, h), D = im.data;
  for (let c = 0; c < 3; c++) {
    let m = 0; for (let n = c; n < C.length; n += 3) m += C[n]; const f = MEAN / (m / (w * h)) * 4096;
    for (let n = c, k = c; n < C.length; n += 3, k += 4) D[k] = encode[Math.min(4096, Math.max(0, C[n] * f)) | 0];
  }
  return im;
}
/* Höhe → Neigung (R, G) und Rauheit (B). k = wie steil das Relief wirkt */
function slopeImage(S, h, rough, k) {
  const im = image(S, S), D = im.data;
  for (let y = 0; y < S; y++) { const up = (y + S - 1) % S * S, dn = (y + 1) % S * S, row = y * S; for (let x = 0; x < S; x++) {
    const n = row + x, dx = (h[row + (x + S - 1) % S] - h[row + (x + 1) % S]) * k, dy = (h[up + x] - h[dn + x]) * k, l = 1 / Math.sqrt(1 + dx * dx + dy * dy);
    D[n * 4] = 127.5 + 127.5 * dx * l; D[n * 4 + 1] = 127.5 + 127.5 * dy * l; D[n * 4 + 2] = 255 * rough[n];
  } }
  return im;
}
function detailImage(w, h, height, rough) { const im = image(w, h), D = im.data; for (let n = 0; n < height.length; n++) { D[n * 4] = 255 * height[n]; D[n * 4 + 1] = 255 * rough[n]; D[n * 4 + 2] = 0; } return im; }
const mix3 = (C, n, col, t) => { for (let c = 0; c < 3; c++) C[n * 3 + c] += (col[c] - C[n * 3 + c]) * t; };
const field = n => new Float32Array(n);
/* Streckt ein Feld auf 0–1 */
function stretch(h) { let a = 1e9, b = -1e9; for (const v of h) { if (v < a) a = v; if (v > b) b = v; } const f = 1 / (b - a); for (let n = 0; n < h.length; n++) h[n] = (h[n] - a) * f; return h; }

/* ---------- Blattwerk ----------
   Felder im Bild foliage [x0, y0, x1, y1]. CLEAR = Deckung der leeren Stellen: über null, weil ein Canvas bei Deckung 0 die Farbe vergisst. */
const LEAF_CELLS = [[0, 0, 256, 256], [256, 0, 512, 256], [0, 256, 256, 512], [256, 256, 512, 384], [256, 384, 512, 512]], CLEAR = 0.2;
export const LEAF = Object.fromEntries(['spruce', 'pine', 'broad', 'grass', 'fern'].map((k, i) => [k, LEAF_CELLS[i].map((v, n) => (v + (n < 2 ? 1.5 : -1.5)) / 512)]));
/* Mip-Stufen von Hand: Gewöhnliches Mitteln lässt gestanzte Zweige in der Ferne verschwinden. Hier wird die Deckung je Feld so
   nachgestellt, dass immer derselbe Flächenanteil über der Schwelle 0,5 liegt. */
function leafMips(top, cover) {
  const out = [top];
  for (let S = 256; S >= 1; S >>= 1) {
    const p = out[out.length - 1], im = { w: S, h: S, data: new Uint8ClampedArray(S * S * 4) }, a = p.data, d = im.data, f = 512 / S;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const k = (y * 2 * p.w + x * 2) * 4, l = k + p.w * 4; for (let c = 0; c < 4; c++) d[(y * S + x) * 4 + c] = (a[k + c] + a[k + 4 + c] + a[l + c] + a[l + 4 + c]) / 4; }
    out.push(im); if (S < 16) continue;                      // ganz kleine Stufen sieht man nur hinter dem Nebel
    LEAF_CELLS.forEach(([x0, y0, x1, y1], q) => {
      const hist = new Uint32Array(256), n = (x1 - x0) * (y1 - y0) / f / f; for (let y = y0 / f; y < y1 / f; y++) for (let x = x0 / f; x < x1 / f; x++) hist[d[(y * S + x) * 4 + 3]]++;
      let t = 255, s = hist[255]; while (t > 1 && s < cover[q] * n) s += hist[--t];
      const g = 128 / t; for (let y = y0 / f; y < y1 / f; y++) for (let x = x0 / f; x < x1 / f; x++) { const k = (y * S + x) * 4 + 3; d[k] = Math.max(255 * CLEAR, Math.min(255, d[k] * g)); }
    });
  }
  return out;
}

/* ---------- Bilder ---------- */
const G = 512, K = 256;                                      // Kantenlänge: Böden 512, Kulisse 256
let grit = null; const fine = () => grit || (grit = fbm(G, G, 64, 64, 3, 13, 0.7));   // feines Korn, gemeinsam für alle großen Bilder
export const SHEETS = {
  /* Waldboden: Erde, Moospolster, Nadelstreu, dazu ein paar Blätter und Kiesel */
  forest() {
    const N = G * G, C = field(N * 3), h = field(N), r = field(N), a = double(fbm(K, K, 4, 4, 5, 11), K), b = double(fbm(K, K, 7, 7, 5, 12), K), f = fine(), rnd = random(14);
    const EARTH = rgb(0x4a3a28), DARK = rgb(0x2a2117), MOSS = rgb(0x434628), MOSS2 = rgb(0x5a5936);
    for (let n = 0; n < N; n++) {
      const m = smooth(0.47, 0.6, b[n] + (f[n] - 0.5) * 0.25), t = smooth(0.35, 0.65, a[n] + (f[n] - 0.5) * 0.5);
      for (let c = 0; c < 3; c++) C[n * 3 + c] = lerp(lerp(DARK[c], EARTH[c], t), lerp(MOSS[c], MOSS2[c], f[n]), m * 0.7);
      h[n] = 0.55 * a[n] + 0.3 * f[n] + m * (0.12 + 0.2 * f[n]); r[n] = 0.93 - 0.08 * f[n];
    }
    const NEEDLE = [rgb(0x8a6b43), rgb(0x6d4f30), rgb(0xa08a5c), rgb(0x3b2b1b)], LEAF = [rgb(0x7d5a30), rgb(0x8d7440), rgb(0x54391f)];
    for (let i = 0; i < 5200; i++) {                         // Nadeln: dünne kurze Striche, dichter abseits vom Moos
      const x = rnd() * G, y = rnd() * G, l = 5 + rnd() * 9, g = rnd() * 6.28, cs = Math.cos(g), sn = Math.sin(g), col = NEEDLE[rnd() * 4 | 0], t = 0.35 + rnd() * 0.5;
      for (let k = 0; k < l; k++) { const n = ((y + sn * k | 0) % G + G) % G * G + ((x + cs * k | 0) % G + G) % G; mix3(C, n, col, t); h[n] += 0.07; }
    }
    for (let i = 0; i < 90; i++) { const col = LEAF[rnd() * 3 | 0], s = 5 + rnd() * 6; stamp(G, G, rnd() * G, rnd() * G, s, s * 0.5, rnd() * 6.28, (n, d) => { mix3(C, n, col, Math.min(1, d * 5) * 0.85); h[n] += 0.1 * Math.min(1, d * 3); r[n] = 0.72; }); }
    pebbles(G, rnd, 130, 2, 6, C, h, r, [rgb(0x655c4b), rgb(0x4f473a), rgb(0x756b57)]);
    return { color: colorImage(G, G, C), detail: slopeImage(G, h, r, 5) };
  },
  /* Feste Spur: verdichteter Lehm, abgetrocknete helle Kämme, Steinchen */
  track() {
    const N = G * G, C = field(N * 3), h = field(N), r = field(N), a = fbm(G, G, 5, 5, 6, 21), f = fine(), b = double(fbm(K, K, 3, 3, 4, 23), K), e = double(cells(K, 7, 24, a, 1.6, 2), K), rnd = random(25);
    const LOAM = rgb(0x6b5439), DRY = rgb(0xa08a66), DAMP = rgb(0x463524);
    for (let n = 0; n < N; n++) {
      const top = smooth(0.42, 0.68, a[n] + (f[n] - 0.5) * 0.3), low = 1 - smooth(0.28, 0.46, a[n]), crack = (1 - smooth(0, 0.05, e[n])) * smooth(0.45, 0.6, b[n]);
      for (let c = 0; c < 3; c++) C[n * 3 + c] = lerp(lerp(lerp(LOAM[c], DRY[c], top * 0.5), DAMP[c], low * 0.5), DAMP[c], crack * 0.6) * (0.82 + 0.36 * f[n]);
      h[n] = 0.6 * a[n] + 0.22 * f[n] - 0.1 * crack; r[n] = 0.82 + 0.14 * top - 0.1 * low;
    }
    pebbles(G, rnd, 560, 1.2, 4, C, h, r, [rgb(0x7f725c), rgb(0x5f5442), rgb(0x8c7f68)]);
    pebbles(G, rnd, 55, 4, 10, C, h, r, [rgb(0x7a6e5b), rgb(0x62584a)]);
    return { color: colorImage(G, G, C), detail: slopeImage(G, h, r, 5.5) };
  },
  /* Zäher Schlamm: verwirbelte Schlieren, Klumpen, dazwischen Risse. B ist hier die Höhe: tiefe Stellen halten das Wasser */
  mud() {
    const N = G * G, C = field(N * 3), h = field(N), w = double(fbm(K, K, 3, 3, 3, 31), K), a = fbm(G, G, 6, 11, 5, 32, 0.55), f = fine(), e = double(cells(K, 8, 34, w, 5, 2), K), e2 = double(cells(K, 27, 35, a, 3, 2), K);
    const CLAY = rgb(0x6a523a), DARK = rgb(0x33261a), PALE = rgb(0x8a7152);
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      const n = y * G + x, d = (w[n] - 0.5) * 150, s = a[((y + d | 0) % G + G) % G * G + ((x + d * 0.7 | 0) % G + G) % G];   // Schlieren: Rauschen in sich verschoben
      const crack = (1 - smooth(0, 0.07, e[n])) * smooth(0.48, 0.62, w[n]);                                               // Risse nur stellenweise
      h[n] = 0.72 * s + 0.12 * Math.min(0.7, e2[n]) + 0.17 * f[n] - 0.13 * crack;
    }
    stretch(h);
    for (let n = 0; n < N; n++) { const t = smooth(0.25, 0.8, h[n]); for (let c = 0; c < 3; c++) C[n * 3 + c] = lerp(lerp(DARK[c], CLAY[c], Math.min(1, t * 1.6)), PALE[c], smooth(0.6, 1, t)) * (0.88 + 0.24 * f[n]); }
    return { color: colorImage(G, G, C), detail: slopeImage(G, h, h, 9) };
  },
  /* Rinde: senkrechte Schuppen mit dunklen Furchen */
  bark() {
    const N = K * K, C = field(N * 3), h = field(N), r = field(N), a = fbm(K, K, 14, 3, 4, 41), f = fbm(K, K, 40, 20, 2, 42), A = rgb(0x6d5641), B = rgb(0x2b2018), M = rgb(0x7c7a66);
    for (let n = 0; n < N; n++) { const v = 1 - Math.abs(a[n] - 0.5) * 6, fur = smooth(0.2, 0.95, v); h[n] = clamp((1 - fur) * 0.75 + f[n] * 0.35, 0, 1); r[n] = 0.95; for (let c = 0; c < 3; c++) C[n * 3 + c] = lerp(lerp(A[c], M[c], smooth(0.55, 0.75, f[n]) * 0.5), B[c], fur * 0.85) * (0.75 + 0.5 * f[n]); }
    return { color: colorImage(K, K, C), detail: detailImage(K, K, h, r) };
  },
  /* Birkenrinde: hell, quer liegende dunkle Korkwarzen, ein paar aufgerissene schwarze Stellen */
  birch() {
    const N = K * K, C = field(N * 3), h = field(N), r = field(N).fill(0.86), a = fbm(K, K, 3, 8, 4, 45), f = fbm(K, K, 12, 40, 2, 46), dark = field(N), rnd = random(47), A = rgb(0xd8d5ca), B = rgb(0x9f9a8c), D = rgb(0x1d1915);
    for (let i = 0; i < 95; i++) stamp(K, K, rnd() * K, rnd() * K, 4 + 17 * rnd() ** 2, 0.9 + 1.1 * rnd(), 0.08 * (rnd() - 0.5), (n, d) => { dark[n] = Math.max(dark[n], Math.min(1, d * 2.2) * 0.85); });
    for (let i = 0; i < 9; i++) { const x = rnd() * K, y = rnd() * K, s = 7 + rnd() * 9; stamp(K, K, x, y, s, s * 0.7, 0.3 * rnd(), (n, d) => { dark[n] = Math.max(dark[n], smooth(0.2, 0.7, d + (f[n] - 0.5) * 0.9)); }); }
    for (let n = 0; n < N; n++) { h[n] = clamp(0.62 + 0.3 * (a[n] - 0.5) + 0.2 * (f[n] - 0.5) - 0.45 * dark[n], 0, 1); for (let c = 0; c < 3; c++) C[n * 3 + c] = lerp(lerp(B[c], A[c], smooth(0.3, 0.65, a[n])) * (0.86 + 0.28 * f[n]), D[c], dark[n] * 0.92); }
    return { color: colorImage(K, K, C), detail: detailImage(K, K, h, r) };
  },
  /* Verwittertes Holz: Maserung entlang v, ein paar Risse */
  wood() {
    const N = K * K, C = field(N * 3), h = field(N), r = field(N), a = fbm(K, K, 26, 2, 4, 51), b = fbm(K, K, 5, 1, 3, 52), A = rgb(0x8d7152), B = rgb(0x4a3827), W = rgb(0x9b9280);
    for (let n = 0; n < N; n++) { const g = 0.5 + 0.5 * Math.sin((a[n] * 7 + b[n] * 9) * 6.283), crack = smooth(0.66, 0.74, a[n]); h[n] = clamp(0.35 + 0.5 * g - 0.35 * crack, 0, 1); r[n] = 0.86 + 0.1 * g; for (let c = 0; c < 3; c++) C[n * 3 + c] = lerp(lerp(lerp(B[c], A[c], 0.35 + 0.65 * g), W[c], 0.35 * b[n]), B[c] * 0.5, crack); }
    return { color: colorImage(K, K, C), detail: detailImage(K, K, h, r) };
  },
  /* Fels: grobe Brüche, Flechten */
  rock() {
    const N = K * K, C = field(N * 3), h = field(N), r = field(N), a = fbm(K, K, 5, 5, 6, 61), b = fbm(K, K, 4, 4, 4, 62), e = cells(K, 4, 63, a, 2.4), A = rgb(0x8f897c), B = rgb(0x4d483f), L = rgb(0x7c8060);
    for (let n = 0; n < N; n++) { const c0 = smooth(0, 0.09, e[n]), m = smooth(0.54, 0.64, b[n]) * 0.6; h[n] = clamp(0.75 * a[n] + 0.3 * c0, 0, 1); r[n] = 0.8 + 0.15 * a[n]; for (let c = 0; c < 3; c++) C[n * 3 + c] = lerp(lerp(B[c], A[c], c0 * smooth(0.25, 0.7, a[n])), L[c], m); }
    return { color: colorImage(K, K, C), detail: detailImage(K, K, h, r) };
  },
  /* Bohlen: vier sägeraue Bretter je Kachel, Maserung entlang v, dunkle Fugen, Stöße und Nagelköpfe */
  planks() {
    const N = K * K, C = field(N * 3), h = field(N), r = field(N), a = fbm(K, K, 32, 2, 4, 55), b = fbm(K, K, 8, 2, 3, 56), A = rgb(0x8a6f50), B = rgb(0x463424), W = rgb(0x978d7c), rnd = random(57);
    const tone = Array.from({ length: 4 }, () => 0.72 + 0.5 * rnd()), joint = Array.from({ length: 4 }, () => rnd());
    for (let y = 0; y < K; y++) for (let x = 0; x < K; x++) {
      const n = y * K + x, u = x / K * 4, k = u | 0, e = Math.min(u - k, 1 - u + k), v = y / K, j = Math.abs(((v - joint[k] + 1.5) % 1) - 0.5) * K, gap = Math.max(1 - smooth(0.015, 0.05, e), 1 - smooth(0.8, 2.2, j));
      const g = 0.5 + 0.5 * Math.sin((a[n] * 6 + b[n] * 5 + k * 0.37) * 6.283), nail = Math.hypot((Math.min(e, 0.5) - 0.2) * K / 4, j - 7) < 1.7 ? 1 : 0, crack = smooth(0.68, 0.75, a[n]);
      h[n] = clamp(0.6 + 0.25 * g - 0.25 * crack - 0.6 * gap, 0, 1); r[n] = 0.86 + 0.1 * g;
      for (let c = 0; c < 3; c++) C[n * 3 + c] = lerp(lerp(lerp(B[c], A[c], 0.4 + 0.6 * g), W[c], 0.45 * b[n]) * tone[k], B[c] * 0.25, Math.max(gap * 0.92, crack * 0.7, nail * 0.8));
    }
    return { color: colorImage(K, K, C), detail: detailImage(K, K, h, r) };
  },
  /* Schnittfläche eines Stamms: Jahresringe, Trockenrisse, Rindenrand. Mitte = Bildmitte, kachelt nicht */
  cut() {
    const S = 128, N = S * S, C = field(N * 3), h = field(N), r = field(N).fill(0.9), a = fbm(S, S, 5, 5, 4, 58), A = rgb(0xb08d5e), B = rgb(0x7d5c39), D = rgb(0x3a2a1b);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const n = y * S + x, u = (x + 0.5) / S * 2 - 1, v = (y + 0.5) / S * 2 - 1, d = Math.hypot(u - 0.06, v + 0.04) + (a[n] - 0.5) * 0.1, g = 0.5 + 0.5 * Math.sin(d * 58), w = Math.atan2(v + 0.04, u - 0.06), split = Math.max(...[0.7, 2.6, -1.6].map((q, i) => (1 - smooth(0.012, 0.03, Math.abs(Math.sin(w - q)) * d)) * (Math.cos(w - q) > 0 ? 1 : 0) * (1 - smooth(0.5 + i * 0.12, 0.6 + i * 0.12, d)))), rim = smooth(0.88, 0.93, Math.hypot(u, v));
      h[n] = clamp(0.5 + 0.3 * g - 0.4 * split, 0, 1); for (let c = 0; c < 3; c++) C[n * 3 + c] = lerp(lerp(A[c], B[c], g * 0.55 + 0.35 * smooth(0.45, 0.1, d)) * (0.8 + 0.4 * a[n]), D[c], Math.max(split * 0.9, rim));
    }
    return { color: colorImage(S, S, C), detail: detailImage(S, S, h, r) };
  },
  /* Blattwerk zum Ausstanzen, vier Felder zu 256 Punkten (siehe LEAF): Fichtenzweig, Kiefernzweig, Laubzweig, unten geteilt in Gras und Farnwedel.
     Zweige wachsen von v = 0 (Stamm) nach v = 1. Jedes Feld hat für sich den Mittelwert MEAN, der Farbton kommt aus den Vertex-Farben. Kachelt nicht. */
  foliage() {
    const S = 512, H = 256, C = field(S * S * 3), A = field(S * S), rnd = random(71);
    /* Verjüngter Strich mit weicher Kante, bleibt in seinem Feld [x0, y0, x1, y1] */
    let box = [0, 0, H, H];
    const stroke = (x0, y0, x1, y1, w0, w1, col, light = 1) => {
      const dx = x1 - x0, dy = y1 - y0, L2 = dx * dx + dy * dy || 1, m = Math.max(w0, w1) + 1;
      for (let y = Math.max(box[1] + 1, Math.floor(Math.min(y0, y1) - m)); y <= Math.min(box[3] - 2, Math.ceil(Math.max(y0, y1) + m)); y++) for (let x = Math.max(box[0] + 1, Math.floor(Math.min(x0, x1) - m)); x <= Math.min(box[2] - 2, Math.ceil(Math.max(x0, x1) + m)); x++) {
        const t = clamp(((x - x0) * dx + (y - y0) * dy) / L2, 0, 1), d = Math.hypot(x - x0 - dx * t, y - y0 - dy * t), a = clamp(lerp(w0, w1, t) - d + 0.5, 0, 1); if (a <= 0) continue;
        const n = y * S + x; A[n] = Math.max(A[n], a); for (let c = 0; c < 3; c++) C[n * 3 + c] = lerp(C[n * 3 + c], col[c] * light * (0.8 + 0.3 * t), a);
      }
    };
    const TWIG = rgb(0x4a3a28), pick = l => l[rnd() * l.length | 0];
    // Fichte: Seitenzweige schräg nach vorn, dicht mit kurzen Nadeln, zur Spitze hin schmaler
    { const N = [rgb(0x5d7040), rgb(0x4c5f37), rgb(0x71824a), rgb(0x3e5030)], side = (x0, y0, a, l) => { const sx = Math.sin(a), sy = Math.cos(a); stroke(x0, y0, x0 + sx * l, y0 + sy * l, 1.6, 0.7, TWIG);
        for (let d = 2; d < l + 3; d += 1.7) for (const e of [-1, 1]) { const g = a + e * (0.75 + rnd() * 0.35), q = (8 + rnd() * 5) * (d > l - 5 ? 0.7 : 1), px = x0 + sx * d, py = y0 + sy * d; stroke(px, py, px + Math.sin(g) * q, py + Math.cos(g) * q, 1.2, 0.5, pick(N), 0.55 + 0.6 * d / l); } };
      for (let y = 10; y < 236; y += 16.5) for (const e of [-1, 1]) { const t = y / 246, l = 112 * (1 - t) ** 0.8 * (0.45 + 0.55 * Math.min(1, t * 6)) * (0.85 + 0.3 * rnd()) + 6; side(128, y + e * 4, e * (1.05 - 0.35 * t + 0.12 * rnd()), l); }
      side(128, 4, 0, 240); }
    // Kiefer: nackter Ast, an den Enden büschelige lange Nadeln
    box = [H, 0, S, H];
    { const N = [rgb(0x5e7350), rgb(0x4e6245), rgb(0x738760), rgb(0x40523a)], tuft = (x, y, a, r) => { for (let i = 0; i < 54; i++) { const g = a + (rnd() - 0.5) * 3.9, q = r * (0.65 + 0.4 * rnd()), b = rnd() * r * 0.35; stroke(x - Math.sin(a) * b, y - Math.cos(a) * b, x + Math.sin(g) * q, y + Math.cos(g) * q, 1.15, 0.5, pick(N), 0.55 + 0.5 * i / 54); } };
      const X = H + 128, spots = []; stroke(X, 0, X + 4, 218, 3.4, 1.2, TWIG);
      for (const [y, e, l] of [[34, 1, 66], [52, -1, 78], [84, 1, 88], [104, -1, 86], [134, 1, 78], [152, -1, 70], [178, 1, 52], [190, -1, 46]]) { const a = e * (1.0 - y / 420), x1 = X + Math.sin(a) * l, y1 = y + Math.cos(a) * l; stroke(X, y, x1, y1, 2, 1, TWIG); spots.push([x1, y1, a, 31], [X + Math.sin(a) * l * 0.52, y + Math.cos(a) * l * 0.52 + 8, a * 0.6, 27]); }
      spots.push([X + 4, 214, 0, 33], [X, 176, 0.2, 28]); for (const q of spots) tuft(...q); }
    // Laub: verzweigt, viele kleine Blätter
    box = [0, H, H, S];
    { const N = [rgb(0x7d8a45), rgb(0x68773a), rgb(0x95994f), rgb(0xa38f45), rgb(0x566630)], leaf = (x, y, a, l) => { const c = pick(N), k = 0.65 + 0.5 * rnd(), sx = Math.sin(a), sy = Math.cos(a); stroke(x, y, x + sx * l * 0.5, y + sy * l * 0.5, l * 0.12, l * 0.36, c, k); stroke(x + sx * l * 0.5, y + sy * l * 0.5, x + sx * l, y + sy * l, l * 0.36, 0.4, c, k * 1.1); };
      stroke(128, H, 128, H + 226, 2.6, 1, TWIG);
      for (let i = 0; i < 26; i++) { const y = 10 + i * 8.6, e = i % 2 ? 1 : -1, a = e * (0.95 - 0.4 * y / 240 + 0.2 * rnd()), l = (96 * Math.sin(Math.PI * clamp(0.16 + y / 280, 0, 1)) + 8) * (0.8 + 0.3 * rnd()), sx = Math.sin(a), sy = Math.cos(a); stroke(128, H + y, 128 + sx * l, H + y + sy * l, 1.3, 0.6, TWIG);
        for (let d = 8; d <= l + 2; d += 7.5) { leaf(128 + sx * d, H + y + sy * d, a + (rnd() < 0.5 ? 1 : -1) * (0.5 + rnd() * 0.6), 11 + rnd() * 7); if (rnd() < 0.6) leaf(128 + sx * d, H + y + sy * d, a + (rnd() - 0.5) * 2.4, 9 + rnd() * 6); } } }
    // Gras: Halme aus einem Horst, unten dunkel, einige trocken
    box = [H, H, S, H + 128];
    { const N = [rgb(0x6f7a3e), rgb(0x838745), rgb(0x5b6834), rgb(0xa1935a), rgb(0x94904e)]; for (let i = 0; i < 96; i++) { let x = H + 128 + (rnd() - 0.5) * 150, y = H + 1; const lean = (x - H - 128) / 90 + (rnd() - 0.5) * 0.9, l = 62 + rnd() * 62, c = pick(N), n = 6; for (let k = 0; k < n; k++) { const q = lean * (0.15 + k / n), x1 = x + q * l / n, y1 = y + l / n * (1 - 0.35 * Math.abs(lean) * k / n); stroke(x, y, x1, y1, lerp(2.1, 0.6, k / n), lerp(2.1, 0.6, (k + 1) / n), c, 0.5 + 0.6 * k / n); x = x1; y = y1; } } }
    // Farn: Wedel entlang u, Fiedern beidseits
    box = [H, H + 128, S, S];
    { const N = [rgb(0x66783a), rgb(0x7a8a42), rgb(0x55672f)], Y = H + 192; stroke(H, Y, S - 4, Y, 2, 0.8, TWIG, 1.5); for (let x = 12; x < 248; x += 6.6) for (const e of [-1, 1]) { const t = x / 252, l = 60 * Math.sin(Math.PI * Math.min(1, 0.14 + t * 0.86)) ** 0.75 * (0.92 + 0.14 * rnd()) + 2, c = pick(N), ax = 0.34, k = 0.7 + 0.35 * rnd(); stroke(H + x, Y, H + x + l * ax, Y + e * l, 1.2, 0.5, c, k); for (let d = 4; d < l; d += 4.2) { const q = Math.min(4.6, (l - d) * 0.45 + 1); for (const f of [-1, 1]) stroke(H + x + d * ax, Y + e * d, H + x + d * ax + f * q * 0.9 + 0.8, Y + e * (d + q * 0.45), 1.4, 0.7, c, k * (0.9 + 0.2 * d / l)); } } }
    /* Je Feld: Farbe auf MEAN bringen, leere Stellen mit dem Mittel füllen, sonst bekämen die Ränder dunkle Säume */
    const im = image(S, S), D = im.data, cover = [];
    LEAF_CELLS.forEach(([x0, y0, x1, y1], q) => {
      const m = [0, 0, 0]; let w = 0, on = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const n = y * S + x; w += A[n]; if (A[n] > 0.5) on++; for (let c = 0; c < 3; c++) m[c] += C[n * 3 + c] * A[n]; }
      cover[q] = on / ((x1 - x0) * (y1 - y0)); for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const n = y * S + x; for (let c = 0; c < 3; c++) D[n * 4 + c] = encode[Math.min(4096, 4096 * (A[n] > 0 ? C[n * 3 + c] * w / m[c] : 1) * MEAN) | 0]; D[n * 4 + 3] = 255 * Math.max(CLEAR, A[n]); }
    });
    return { color: im, mips: leafMips(im, cover) };
  },
  /* Reifen: v 0–0,25 Straßenprofil (Querfugen und Lamellen), 0,25–0,5 Geländeprofil (Lamellen in den Stollen), 0,5–1 Flanke mit Ringen, Rippen und Schrift. Kachelt nur in u. */
  tyre() {
    const W = 512, H = 256, h = field(W * H), r = field(W * H), f = fbm(W, H, 64, 32, 2, 81), wave = x => ((x % 1) + 1) % 1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const n = y * W + x, u = x / W; let v;
      if (y < H / 4) {
        const q = (y + 0.5) / (H / 4) * 2 - 1, a = Math.abs(q), cut = Math.abs(wave(u * 32 + a * 1.4 + (q > 0 ? 0.5 : 0)) - 0.5), sipe = Math.abs(wave(u * 96 - a * 2) - 0.5);
        v = 0.72 - 0.42 * (1 - smooth(0.05, 0.12, cut)) * smooth(0.12, 0.2, a) - 0.2 * (1 - smooth(0.08, 0.2, sipe));
      } else if (y < H / 2) {
        const q = (y - H / 4 + 0.5) / (H / 4) * 2 - 1, sipe = Math.abs(wave(u * 64 + 0.35 * Math.sin(q * 18)) - 0.5);
        v = 0.7 - 0.34 * (1 - smooth(0.05, 0.16, sipe));
      } else {
        const q = (y - H / 2) / (H / 2), rib = Math.abs((u * 64) % 1 - 0.5) < 0.24 ? 1 : 0, text = q > 0.42 && q < 0.62 && (u * 4) % 1 < 0.62 && ((u * 44 | 0) * 7 + (q * 24 | 0) * 5) % 4 > 0 ? 1 : 0;
        v = 0.4 + 0.16 * smooth(0.02, 0, Math.abs(q - 0.3)) + 0.16 * smooth(0.02, 0, Math.abs(q - 0.7)) + (q > 0.78 ? 0.22 * rib : 0) + 0.14 * text;
      }
      h[n] = clamp(v + (f[n] - 0.5) * 0.12, 0, 1); r[n] = 0.86 + 0.12 * f[n];
    }
    return { detail: detailImage(W, H, h, r) };
  },
  /* Spritzer: R = Reihenfolge, in der ein Punkt verschmutzt (gleichverteilt, Deckung c trifft alles über 1 − c), G = Dicke, B = grobe Schleier */
  splat() {
    const N = G * G, v = field(N), a = double(fbm(K, K, 5, 5, 5, 91), K), f = fine(), veil = double(fbm(K, K, 3, 2, 4, 94), K), rnd = random(93);
    for (let n = 0; n < N; n++) v[n] = 0.75 * a[n] + 0.25 * f[n];
    const drop = (x, y, s, ang, len, t) => stamp(G, G, x, y, s * len, s, ang, (n, d) => { v[n] = Math.max(v[n], t * Math.min(1, 0.6 + d)); });
    for (let i = 0; i < 1500; i++) { const s = 0.8 + 5 * rnd() ** 4; drop(rnd() * G, rnd() * G, s, 1.2 + rnd() * 0.8, 1 + rnd() * 1.2, 0.5 + 0.42 * rnd()); }
    for (let i = 0; i < 46; i++) {                           // große Batzen mit Kranz und Laufnase nach unten (v zeigt nach oben)
      const x = rnd() * G, y = rnd() * G, s = 6 + rnd() * 12, t = 0.62 + 0.3 * rnd(); drop(x, y, s, rnd() * 3, 1.2, t); drop(x, y - s * 1.7, s * 0.3, Math.PI / 2, 5, t);
      for (let k = 0; k < 9; k++) { const g = rnd() * 6.28, d = s * (1.3 + rnd() * 1.6); drop(x + Math.cos(g) * d, y + Math.sin(g) * d, s * (0.08 + 0.16 * rnd()), g, 1.8, t); }
    }
    const hist = new Uint32Array(1025), im = image(G, G); let sum = 0; for (let n = 0; n < N; n++) hist[clamp(v[n], 0, 1) * 1024 | 0]++;
    for (let n = 0; n < 1025; n++) { sum += hist[n]; hist[n] = sum; }
    for (let n = 0; n < N; n++) { im.data[n * 4] = 255 * hist[clamp(v[n], 0, 1) * 1024 | 0] / N; im.data[n * 4 + 1] = 255 * clamp(0.6 * f[n] + 0.4 * a[n], 0, 1); im.data[n * 4 + 2] = 255 * veil[n]; }
    return { detail: im };
  },
  /* Wolkenschleier für den Himmel */
  cloud() { const a = fbm(K, K, 4, 4, 5, 101, 0.55), im = image(K, K); for (let n = 0; n < a.length; n++) im.data[n * 4] = im.data[n * 4 + 1] = im.data[n * 4 + 2] = 255 * smooth(0.3, 0.72, a[n]); return { detail: im }; },
  /* Weicher Schatten unter dem Auto: Wagenboden, dazu vier satte Flecken an den Reifen. Zum Rand auf null, kachelt nicht. */
  contact() {
    const S = 128, im = image(S, S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const u = Math.abs((x + 0.5) / S * 2 - 1), v = Math.abs((y + 0.5) / S * 2 - 1), d = Math.hypot(Math.max(0, u - 0.4) / 0.5, Math.max(0, v - 0.62) / 0.33), w = Math.hypot((u - 0.645) / 0.15, (v - 0.547) / 0.125);
      const t = Math.max(0.78 * (1 - smooth(0, 1, d)), 1 - smooth(0.35, 1.35, w)) * (1 - smooth(0.86, 1, Math.max(u, v))) * 255, k = (y * S + x) * 4;
      im.data[k] = im.data[k + 1] = im.data[k + 2] = t;
    }
    return { detail: im };
  },
  /* Dreiachser: langer Wagenboden, sechs Flecken an den Reifen (v = 1 ist vorn). Größe der Fläche siehe makeContact in vehicles.js */
  tandem() {
    const S = 128, im = image(S, S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const u = Math.abs((x + 0.5) / S * 2 - 1), q = (y + 0.5) / S * 2 - 1, d = Math.hypot(Math.max(0, u - 0.42) / 0.46, Math.max(0, Math.abs(q) - 0.74) / 0.24); let w = 9;
      for (const v of [0.608, -0.25, -0.63]) w = Math.min(w, Math.hypot((u - 0.596) / 0.17, (q - v) / 0.125));
      const t = Math.max(0.72 * (1 - smooth(0, 1, d)), 1 - smooth(0.35, 1.35, w)) * (1 - smooth(0.88, 1, Math.max(u, Math.abs(q)))) * 255, k = (y * S + x) * 4;
      im.data[k] = im.data[k + 1] = im.data[k + 2] = t;
    }
    return { detail: im };
  },
  /* Dasselbe für den Einachs-Anhänger: Ladefläche, vorn die schmale Deichsel, zwei Flecken an der Achse (v = 1 ist vorn) */
  axle() {
    const S = 128, im = image(S, S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const u = Math.abs((x + 0.5) / S * 2 - 1), v = (y + 0.5) / S * 2 - 1, bed = Math.hypot(Math.max(0, u - 0.38) / 0.46, Math.max(0, Math.abs(v + 0.18) - 0.42) / 0.3), bar = Math.hypot(u / 0.2, Math.max(0, Math.abs(v - 0.5) - 0.3) / 0.16), w = Math.hypot((u - 0.77) / 0.15, (v + 0.205) / 0.14);
      const t = Math.max(0.74 * (1 - smooth(0, 1, bed)), 0.5 * (1 - smooth(0.2, 1, bar)), 1 - smooth(0.35, 1.35, w)) * (1 - smooth(0.9, 1, Math.max(u, Math.abs(v)))) * 255, k = (y * S + x) * 4;
      im.data[k] = im.data[k + 1] = im.data[k + 2] = t;
    }
    return { detail: im };
  }
};
function pebbles(S, rnd, count, r0, r1, C, h, r, tones) {
  for (let i = 0; i < count; i++) {
    const s = lerp(r0, r1, rnd() ** 2), col = tones[rnd() * tones.length | 0], l = 0.8 + rnd() * 0.4, c = [col[0] * l, col[1] * l, col[2] * l], x = rnd() * S, y = rnd() * S, g = rnd() * 3.14;
    stamp(S, S, x + 1, y + 1, s * 1.35, s * 1.05, g, (n, d) => { mix3(C, n, [0, 0, 0], d * 0.25); });     // Schattenrand
    stamp(S, S, x, y, s, s * 0.72, g, (n, d) => { mix3(C, n, c, Math.min(1, d * 3)); h[n] += 0.05 * Math.sqrt(d) * Math.min(3, s); r[n] = 0.75; });
  }
}

/* ---------- Übergabe an Three.js ---------- */
/* Erst rechnen, wenn eine Karte sie braucht: der Forstweg startet dadurch so schnell wie bisher */
const LATER = ['birch', 'tandem'];
export const NO_TILE = { contact: true, tandem: true, axle: true, cut: true, foliage: true };
/* Anisotropie je Qualitätsstufe [Farbe, Detail], zusätzlich durch die GPU begrenzt */
const ANISO = [[4, 2], [2, 1], [1, 1]];
export function createTextures(THREE, renderer) {
  const T = {}, all = [], max = renderer.capabilities.getMaxAnisotropy(), t0 = performance.now();
  const canvas = ({ w, h, data }) => { const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0); return c; };
  const texture = (im, srgb, tile, mips) => {
    const t = new THREE.CanvasTexture(canvas(im)); if (mips) { t.mipmaps = mips.map(canvas); t.generateMipmaps = false; } t.flipY = false; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = Math.min(max, ANISO[0][srgb ? 0 : 1]);
    if (tile) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    all.push(t); return t;
  };
  const make = name => { const s = SHEETS[name](), tile = !NO_TILE[name]; return { color: s.color ? texture(s.color, true, tile, s.mips) : null, detail: s.detail ? texture(s.detail, false, tile) : null }; };
  for (const name in SHEETS) if (!LATER.includes(name)) T[name] = make(name);
  grit = null; T.tyre.detail.channel = 1;                    // Reifen: eigene Koordinaten im Attribut uv1
  const out = {
    ...T, all, ms: performance.now() - t0,
    /* Wirkt erst nach erneutem Hochladen, deshalb nur beim Wechsel der Stufe */
    setLevel(level) { for (const t of all) { const a = Math.min(max, ANISO[level][t.colorSpace === THREE.SRGBColorSpace ? 0 : 1]); if (t.anisotropy !== a) { t.anisotropy = a; t.needsUpdate = true; } } }
  };
  for (const name of LATER) { let made = null; Object.defineProperty(out, name, { enumerable: true, get: () => made || (made = make(name)) }); }
  return out;
}
