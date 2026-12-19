// Input: mouse virtual stick, keyboard, gamepad and touch — all feeding one control state.
//
// Mouse flight uses a reticle-zone stick (push the reticle away from centre to turn that way, bolts
// converge where it points). While playing, the pointer is locked and the reticle is virtual and
// clamped to its ring, so it can never slide onto another monitor, off the window or onto browser
// chrome mid-dogfight. If the lock is refused the same code simply reads the real cursor instead.
import { clamp, params, store } from './config.js';

const DEAD = { mouse: 0.07, pad: 0.16, touch: 0.12 };

export class Input {
  constructor(el) {
    this.el = el;
    this.mx = 0; this.my = 0; // steering, -1..1 after dead-zone and response curve
    this.px = innerWidth / 2; this.py = innerHeight / 2; // reticle on screen
    this.vx = 0; this.vy = 0; this.lockAt = 0; // locked-mode reticle offset from centre, and when the capture began
    this.fire = false; this.boost = false; this.brake = false; this.events = [];
    this.device = 'mouse'; this.locked = false; this.noLock = params.has('nolock');
    this.sens = store.get('sens', 1); this.invert = store.get('invert', false);
    this.lmb = false; this.keys = new Set();
    this.stick = null; this.sx = 0; this.sy = 0; this.tFire = false; this.tBoost = false; this.tBrake = false;
    this.padPrev = []; this.padIndex = -1;

    window.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('pointerdown', (e) => this.down(e));
    window.addEventListener('pointermove', (e) => this.move(e));
    window.addEventListener('pointerup', (e) => this.up(e));
    window.addEventListener('pointercancel', (e) => this.up(e));
    window.addEventListener('blur', () => { this.lmb = false; this.keys.clear(); this.events.push('blur'); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.events.push('blur'); });
    document.addEventListener('pointerlockchange', () => {
      const was = this.locked; this.locked = document.pointerLockElement === el;
      // Capture always starts with the reticle centred. Inheriting the cursor position made the ship lurch toward wherever
      // the last click was: a menu item on the left, or an option on the free-flight screen.
      if (this.locked) { this.vx = this.vy = 0; this.px = innerWidth / 2; this.py = innerHeight / 2; this.lockAt = performance.now(); }
      else if (was) { this.lmb = false; this.events.push('unlock'); }
    });
    document.addEventListener('pointerlockerror', () => { this.locked = false; });

    const press = {
      KeyA: 'dodgeL', KeyD: 'dodgeR', KeyR: 'dodge', KeyE: 'missile', KeyC: 'cam', Digit1: 'cam0', Digit2: 'cam1', Digit3: 'cam2',
      KeyM: 'mute', KeyQ: 'quit', KeyP: 'pause', Escape: 'pause', Enter: 'start', BracketLeft: 'sensDown', BracketRight: 'sensUp', KeyI: 'invert',
    };
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return; // never fight browser shortcuts
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code); if (this.device === 'pad') this.device = 'mouse';
      if (press[e.code]) this.events.push(press[e.code]);
      if (e.code === 'Space') this.events.push('start');
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));

    // touch buttons
    const bind = (id, on, off) => {
      const b = document.getElementById(id); if (!b) return;
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); b.classList.add('on'); on(); });
      const end = (e) => { e.preventDefault(); b.classList.remove('on'); off && off(); };
      b.addEventListener('pointerup', end); b.addEventListener('pointercancel', end); b.addEventListener('pointerleave', end);
    };
    bind('btnFire', () => { this.tFire = true; this.events.push('start'); }, () => (this.tFire = false));
    bind('btnBoost', () => (this.tBoost = true), () => (this.tBoost = false));
    bind('btnBrake', () => (this.tBrake = true), () => (this.tBrake = false));
    bind('btnRoll', () => this.events.push('dodge'));
    bind('btnMsl', () => this.events.push('missile'));
    bind('btnCam', () => this.events.push('cam'));
    bind('btnSnd', () => this.events.push('mute'));
    bind('btnPause', () => this.events.push('pause'));
    this.knob = document.getElementById('stickKnob'); this.base = document.getElementById('stickBase');
  }

  get radius() { return Math.min(innerWidth, innerHeight) * 0.44; }

  // must run inside a user gesture
  lock() {
    if (this.noLock || this.locked || this.device === 'touch' || !this.el.requestPointerLock) return;
    this.px = innerWidth / 2; this.py = innerHeight / 2; // fly straight in the few frames before the capture lands
    try {
      // raw input (no OS pointer acceleration) where the browser offers it
      const p = this.el.requestPointerLock({ unadjustedMovement: true });
      if (p && p.catch) p.catch(() => { try { const q = this.el.requestPointerLock(); if (q && q.catch) q.catch(() => {}); } catch { /* stay on the real cursor */ } });
    } catch { /* stay on the real cursor */ }
  }
  unlock() { if (this.locked && document.exitPointerLock) document.exitPointerLock(); }

  down(e) {
    if (e.pointerType === 'mouse') {
      this.device = 'mouse';
      if (!this.locked) { this.px = e.clientX; this.py = e.clientY; }
      if (e.button === 0) { this.lmb = true; this.events.push('start'); if (!this.holdCursor) this.lock(); } // holdCursor: an options screen owns the pointer
      if (e.button === 2) this.events.push('missile');
    } else {
      if (this.device !== 'touch') { this.device = 'touch'; document.body.classList.add('touch'); }
      this.events.push('start');
      if (!this.stick && e.clientX < innerWidth * 0.55) {
        this.stick = { id: e.pointerId, x: e.clientX, y: e.clientY };
        if (this.base) { this.base.style.display = 'block'; this.base.style.left = e.clientX + 'px'; this.base.style.top = e.clientY + 'px'; this.knob.style.transform = 'translate(-50%,-50%)'; }
      }
    }
  }
  move(e) {
    if (e.pointerType === 'mouse') {
      if (this.locked) {
        // the browser's first events after capture can carry the whole jump from the old cursor position: drop them
        const since = performance.now() - this.lockAt;
        if (since < 150 || (since < 1000 && Math.hypot(e.movementX, e.movementY) > 150)) return;
        this.vx += e.movementX * this.sens; this.vy += e.movementY * this.sens;
        const r = this.radius, l = Math.hypot(this.vx, this.vy);
        if (l > r) { this.vx *= r / l; this.vy *= r / l; }
      } else { this.px = e.clientX; this.py = e.clientY; }
      if (this.device === 'pad' && Math.abs(e.movementX) + Math.abs(e.movementY) > 3) this.device = 'mouse';
    } else if (this.stick && e.pointerId === this.stick.id) {
      let dx = (e.clientX - this.stick.x) / 62, dy = (e.clientY - this.stick.y) / 62; const l = Math.hypot(dx, dy);
      if (l > 1) { dx /= l; dy /= l; }
      this.sx = dx; this.sy = dy;
      if (this.knob) this.knob.style.transform = `translate(calc(-50% + ${dx * 46}px), calc(-50% + ${dy * 46}px))`;
    }
  }
  up(e) {
    if (e.pointerType === 'mouse') { if (e.button === 0) this.lmb = false; }
    else if (this.stick && e.pointerId === this.stick.id) { this.stick = null; this.sx = this.sy = 0; if (this.base) this.base.style.display = 'none'; }
  }

  // centre the reticle (launch, relaunch, resume)
  recentre() { this.vx = this.vy = 0; if (this.locked || this.device !== 'mouse') { this.px = innerWidth / 2; this.py = innerHeight / 2; } }

  setSens(d) { this.sens = clamp(Math.round((this.sens + d) * 10) / 10, 0.4, 2.5); store.set('sens', this.sens); return this.sens; }
  toggleInvert() { this.invert = !this.invert; store.set('invert', this.invert); return this.invert; }

  rumble(strong, weak, ms) {
    const p = this.device === 'pad' && navigator.getGamepads ? navigator.getGamepads()[this.padIndex] : null;
    const a = p && p.vibrationActuator;
    if (a && a.playEffect) a.playEffect('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak }).catch(() => {});
  }

  pollPad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let p = null;
    for (const g of pads) if (g && g.connected && g.mapping === 'standard') { p = g; break; }
    if (!p) { if (this.device === 'pad') this.device = 'mouse'; return null; }
    this.padIndex = p.index;
    const b = p.buttons.map((x) => x.pressed || x.value > 0.4), prev = this.padPrev, hit = (i) => b[i] && !prev[i];
    const lx = p.axes[0] || 0, ly = p.axes[1] || 0;
    if (b.some(Boolean) || Math.hypot(lx, ly) > 0.3) this.device = 'pad';
    if (this.device === 'pad') {
      if (hit(4)) this.events.push('dodgeL'); if (hit(5)) this.events.push('dodgeR'); if (hit(1)) this.events.push('dodge');
      if (hit(2)) this.events.push('missile'); if (hit(3)) this.events.push('cam'); if (hit(9)) this.events.push('pause'); if (hit(8)) this.events.push('mute');
      if (hit(0) || hit(9) || hit(7)) this.events.push('start');
    }
    this.padPrev = b;
    return { x: lx, y: ly, fire: b[7], brake: b[6], boost: b[0] };
  }

  update() {
    const pad = this.pollPad(), K = this.keys, dev = this.device;
    let x = 0, y = 0;
    if (dev === 'touch') { x = this.sx; y = this.sy; }
    else if (dev === 'pad' && pad) { x = pad.x; y = pad.y; }
    else {
      const r = this.radius;
      if (this.locked) { this.px = innerWidth / 2 + this.vx; this.py = innerHeight / 2 + this.vy; }
      x = (this.px - innerWidth / 2) / r; y = (this.py - innerHeight / 2) / r;
    }
    // arrow keys work as a digital stick on any device
    const kx = (K.has('ArrowRight') ? 1 : 0) - (K.has('ArrowLeft') ? 1 : 0), ky = (K.has('ArrowDown') ? 1 : 0) - (K.has('ArrowUp') ? 1 : 0);
    if (kx || ky) { x = clamp(x + kx, -1, 1); y = clamp(y + ky, -1, 1); }
    // smooth radial dead-zone + response curve
    const l = Math.hypot(x, y), dz = DEAD[dev];
    if (l < dz) { this.mx = 0; this.my = 0; }
    else { const m = Math.pow(clamp((l - dz) / (1 - dz), 0, 1), 1.35) / l; this.mx = x * m; this.my = y * m * (this.invert ? -1 : 1); }
    const onPad = dev === 'pad' && pad;
    this.fire = this.lmb || K.has('Space') || K.has('KeyF') || this.tFire || !!(onPad && pad.fire);
    this.boost = K.has('ShiftLeft') || K.has('ShiftRight') || K.has('KeyW') || this.tBoost || !!(onPad && pad.boost);
    this.brake = K.has('KeyS') || this.tBrake || !!(onPad && pad.brake);
  }
  take() { const e = this.events; this.events = []; return e; }
}
