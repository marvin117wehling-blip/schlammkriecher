/* =====================================================================
   Vibration – kurze, dezente Impulse, nur wo der Browser sie kann (Android).
   iOS kennt navigator.vibrate nicht, dort passiert einfach nichts.
   Abschaltbar in der Garage, Zustand im localStorage.
   ===================================================================== */
const KEY = 'schlammkriecher.vibration';
const PULSE = { hook: 14, hit: 24, checkpoint: [16, 70, 16], goal: [22, 80, 22, 80, 34], saw: 7, fell: [18, 60, 12], thud: 42, load: 16 };   // ms: an, Pause, an …

export class Haptics {
  constructor(store, nav = globalThis.navigator) {
    this.nav = nav; this.store = store || null; this.on = true; this.last = -1e9;
    try { this.on = this.store?.getItem(KEY) !== 'aus'; } catch (_) { /* Vorgabe bleibt */ }
  }
  get available() { return typeof this.nav?.vibrate === 'function'; }
  toggle() { this.on = !this.on; try { this.store?.setItem(KEY, this.on ? 'an' : 'aus'); } catch (_) { /* gilt dann nur für heute */ } if (this.on) this.buzz('hook'); return this.on; }
  buzz(kind) {
    // Vor der ersten Berührung blockt Chrome mit einer Meldung in der Konsole
    if (!this.on || !this.available || this.nav.userActivation?.hasBeenActive === false) return;
    const now = performance.now(); if (kind === 'hit' && now - this.last < 700 || kind === 'saw' && now - this.last < 180) return;   // Aufsetzer nie als Dauerrütteln
    this.last = now; try { this.nav.vibrate(PULSE[kind]); } catch (_) { /* unwichtig */ }
  }
}
