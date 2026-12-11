import { SOUND_KINDS, type GameAudio, type SoundKind } from '../audio/audio';
import { ACTIONS, bindings, CONTEXT_NAMES, type Action, type Context } from '../core/bindings';
import type { Input } from '../core/input';
import type { CameraRig } from '../render/camera';
import type { AdaptiveResolution } from '../render/quality';
import type { Environment } from '../world/environment';
import type { Hud } from './hud';

/** What the pause menu drives in the game. */
export interface PauseHooks {
  setPaused(paused: boolean): void;
  hud: Hud;
  audio: GameAudio;
  input: Input;
  rig: CameraRig;
  resolution: AdaptiveResolution;
  post: { enabled: boolean };
  env: Environment;
}

/** Player settings kept between visits. */
interface Settings {
  steerSpeed: number;
  mouse: number;
  invertY: boolean;
  fov: number;
  help: boolean;
  minimap: boolean;
  volume: number;
  muted: boolean;
  levels: Record<SoundKind, number>;
}

const KEY = 'open-road.settings';
const DEFAULTS: Settings = {
  steerSpeed: 1,
  mouse: 1,
  invertY: false,
  fov: 0,
  help: true,
  minimap: true,
  volume: 1,
  muted: false,
  levels: { engine: 1, tyres: 1, impacts: 1, wind: 1, traffic: 1 },
};
const SOUND_NAMES: Record<SoundKind, string> = { engine: 'Moteurs', tyres: 'Pneus et route', impacts: 'Chocs et dégâts', wind: 'Vent', traffic: 'Circulation' };
const MODIFIERS = ['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'];

const CSS = `
.pz{position:fixed;inset:0;z-index:1000;display:none;color:#fff;font:15px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;
  background:linear-gradient(90deg,rgba(0,0,0,.82) 0,rgba(0,0,0,.6) 45%,rgba(0,0,0,.35) 100%)}
.pz.on{display:block}
.pz-screen{display:none;position:absolute;left:8vw;top:12vh;bottom:8vh;width:min(720px,84vw);flex-direction:column}
.pz-screen.on{display:flex}
.pz h1{margin:0 0 4vh;font-size:44px;font-weight:800;letter-spacing:.08em}
.pz-menu button{display:block;background:none;border:0;color:rgba(255,255,255,.7);font:700 26px/1 system-ui,sans-serif;letter-spacing:.04em;
  text-transform:uppercase;padding:12px 0 12px 16px;border-left:3px solid transparent;cursor:pointer;text-align:left}
.pz-menu button:hover,.pz-menu button:focus-visible{color:#fff;border-left-color:#fff;outline:none}
.pz-tabs{display:flex;gap:28px;border-bottom:1px solid rgba(255,255,255,.2);margin-bottom:8px}
.pz-tabs button{background:none;border:0;color:rgba(255,255,255,.55);font:700 15px system-ui,sans-serif;text-transform:uppercase;letter-spacing:.08em;
  padding:0 0 10px;border-bottom:2px solid transparent;cursor:pointer}
.pz-tabs button.on{color:#fff;border-bottom-color:#fff}
.pz-page{display:none;overflow-y:auto;padding-right:12px;flex:1}
.pz-page.on{display:block}
.pz-row{display:flex;align-items:center;gap:16px;min-height:44px;border-bottom:1px solid rgba(255,255,255,.08)}
.pz-row>span:first-child{flex:1;color:rgba(255,255,255,.85)}
.pz-row input[type=range]{width:200px;accent-color:#fff}
.pz-row input[type=checkbox]{width:18px;height:18px;accent-color:#fff}
.pz-row .pz-val{width:56px;text-align:right;color:rgba(255,255,255,.6);font-variant-numeric:tabular-nums}
.pz-row select{background:rgba(255,255,255,.08);color:#fff;border:1px solid rgba(255,255,255,.25);padding:6px 8px;font:inherit;min-width:200px}
.pz-row select option{background:#111}
.pz h2{margin:22px 0 4px;font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:.1em;color:rgba(255,255,255,.5)}
.pz-key{width:120px;height:32px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.22);color:#fff;font:600 14px system-ui,sans-serif;cursor:pointer}
.pz-key:hover{border-color:#fff}
.pz-key.wait{background:#fff;color:#000}
.pz-foot{display:flex;gap:24px;margin-top:16px}
.pz-foot button{background:none;border:0;color:rgba(255,255,255,.7);font:700 15px system-ui,sans-serif;text-transform:uppercase;letter-spacing:.06em;cursor:pointer;padding:6px 0}
.pz-foot button:hover{color:#fff}
.pz-note{color:rgba(255,255,255,.45);font-size:13px;margin:6px 0 0}
`;

/**
 * Pause menu (Esc): the game stops (physics and sound). A main screen (resume, settings) and the
 * settings in French: controls with rebindable keys, display, sound by kind. Saved in the browser.
 */
export class PauseMenu {
  private readonly root: HTMLDivElement;
  private readonly main: HTMLDivElement;
  private readonly settingsEl: HTMLDivElement;
  private readonly s: Settings;
  private openNow = false;
  /** The key button waiting for a key, if any. */
  private capture: { action: Action; slot: number; pendingMod: string | null } | null = null;
  private readonly refreshers: (() => void)[] = [];
  private readonly keyButtons: { action: Action; slot: number; el: HTMLButtonElement }[] = [];

  constructor(private readonly h: PauseHooks) {
    const saved = load();
    this.s = { ...DEFAULTS, ...saved, levels: { ...DEFAULTS.levels, ...(saved.levels ?? {}) } };
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    this.root = document.createElement('div');
    this.root.className = 'pz';
    document.body.appendChild(this.root);

    // ---- main screen ----
    this.main = this.screen('PAUSE');
    const menu = document.createElement('div');
    menu.className = 'pz-menu';
    this.main.appendChild(menu);
    const item = (label: string, fn: () => void): void => {
      const b = document.createElement('button');
      b.textContent = label;
      b.addEventListener('click', fn);
      menu.appendChild(b);
    };
    item('Reprendre', () => this.close());
    item('Paramètres', () => this.show(this.settingsEl));

    // ---- settings ----
    this.settingsEl = this.screen('PARAMÈTRES');
    const tabs = document.createElement('div');
    tabs.className = 'pz-tabs';
    this.settingsEl.appendChild(tabs);
    const pages: HTMLDivElement[] = [];
    const page = (name: string): HTMLDivElement => {
      const p = document.createElement('div');
      p.className = 'pz-page';
      const b = document.createElement('button');
      b.textContent = name;
      b.addEventListener('click', () => {
        this.stopCapture();
        for (const x of tabs.children) x.classList.toggle('on', x === b);
        for (const q of pages) q.classList.toggle('on', q === p);
      });
      tabs.appendChild(b);
      pages.push(p);
      this.settingsEl.appendChild(p);
      if (pages.length === 1) {
        b.classList.add('on');
        p.classList.add('on');
      }
      return p;
    };
    const s = this.s;

    const c = page('Commandes');
    this.range(c, 'Vitesse du volant au clavier', 0.5, 2, 0.05, () => s.steerSpeed, (v) => (s.steerSpeed = v), (v) => `${v.toFixed(2)}×`);
    this.range(c, 'Sensibilité de la souris (caméra)', 0.3, 3, 0.05, () => s.mouse, (v) => (s.mouse = v), (v) => `${v.toFixed(2)}×`);
    this.check(c, 'Inverser la caméra haut / bas', () => s.invertY, (v) => (s.invertY = v));
    const note = document.createElement('p');
    note.className = 'pz-note';
    note.textContent = 'Cliquez sur une touche puis appuyez sur la nouvelle. Échap annule, Retour arrière efface.';
    c.appendChild(note);
    for (const ctx of ['car', 'fly', 'plane', 'all'] as Context[]) {
      const t = document.createElement('h2');
      t.textContent = CONTEXT_NAMES[ctx];
      c.appendChild(t);
      for (const a of ACTIONS.filter((d) => d.context === ctx)) {
        const r = this.row(c, a.label);
        for (const slot of [0, 1]) {
          const b = document.createElement('button');
          b.className = 'pz-key';
          b.addEventListener('click', () => this.startCapture(a.id, slot, b));
          r.appendChild(b);
          this.keyButtons.push({ action: a.id, slot, el: b });
        }
      }
    }
    bindings.onChange(() => this.showKeys());
    this.showKeys();

    const d = page('Affichage');
    this.range(d, 'Champ de vision', -15, 25, 1, () => s.fov, (v) => (s.fov = v), (v) => `${v > 0 ? '+' : ''}${v}°`);
    this.check(d, 'Aide des touches en haut', () => s.help, (v) => (s.help = v));
    this.check(d, 'Minicarte', () => s.minimap, (v) => (s.minimap = v));
    this.select(
      d,
      'Échelle de résolution',
      ['auto', '0.6', '0.8', '1', '1.25', '1.5', '2'].map((v) => [v, v === 'auto' ? 'Auto' : `${v}×`]),
      () => (h.resolution.fixed === null ? 'auto' : String(h.resolution.fixed)),
      (v) => (h.resolution.fixed = v === 'auto' ? null : Number(v)),
    );
    this.check(d, 'Effets (occlusion, halo, étalonnage)', () => h.post.enabled, (v) => (h.post.enabled = v), false);
    const ws = h.env.settings;
    this.range(d, 'Heure', 0, 24, 0.25, () => ws.hour, (v) => ((ws.hour = v), h.env.save()), (v) => `${Math.floor(v)}h${String(Math.round((v % 1) * 60)).padStart(2, '0')}`, false);
    this.check(d, "L'heure avance", () => ws.cycle, (v) => ((ws.cycle = v), h.env.save()), false);
    this.select(
      d,
      'Météo',
      [['clear', 'Dégagé'], ['cloudy', 'Nuageux'], ['rain', 'Pluie'], ['fog', 'Brouillard']],
      () => ws.weather,
      (v) => ((ws.weather = v as typeof ws.weather), h.env.save()),
    );
    this.range(d, 'Circulation', 0, 1, 0.05, () => ws.traffic, (v) => ((ws.traffic = v), h.env.save()), (v) => `${Math.round(v * 100)} %`, false);

    const so = page('Son');
    this.range(so, 'Volume général', 0, 1, 0.01, () => s.volume, (v) => (s.volume = v), (v) => `${Math.round(v * 100)} %`);
    for (const k of SOUND_KINDS) this.range(so, SOUND_NAMES[k], 0, 1, 0.01, () => s.levels[k], (v) => (s.levels[k] = v), (v) => `${Math.round(v * 100)} %`);
    this.check(so, 'Couper le son', () => s.muted, (v) => (s.muted = v));

    const foot = document.createElement('div');
    foot.className = 'pz-foot';
    const back = document.createElement('button');
    back.textContent = '‹ Retour';
    back.addEventListener('click', () => this.show(this.main));
    const reset = document.createElement('button');
    reset.textContent = 'Touches par défaut';
    reset.addEventListener('click', () => bindings.resetAll());
    foot.append(back, reset);
    this.settingsEl.appendChild(foot);

    this.apply();
    // Before everything else on the page (capture phase): Esc, and the key being rebound.
    window.addEventListener('keydown', (e) => this.onKey(e), true);
    window.addEventListener('keyup', (e) => this.onKeyUp(e), true);
    // The clock moves the time slider while the menu is open.
    window.setInterval(() => {
      if (this.openNow) this.refresh();
    }, 1000);
  }

  get isOpen(): boolean {
    return this.openNow;
  }

  open(): void {
    if (this.openNow) return;
    this.openNow = true;
    // The mute key may have been used since.
    this.s.muted = this.h.audio.muted;
    this.refresh();
    this.show(this.main);
    this.root.classList.add('on');
    if (document.pointerLockElement) document.exitPointerLock();
    this.h.setPaused(true);
    this.h.audio.setPaused(true);
  }

  close(): void {
    if (!this.openNow) return;
    this.stopCapture();
    this.openNow = false;
    this.root.classList.remove('on');
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    // Keys pressed in the menu are not for the car.
    this.h.input.clearEdges();
    this.h.audio.setPaused(false);
    this.h.setPaused(false);
  }

  private onKey(e: KeyboardEvent): void {
    if (this.capture) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      const cap = this.capture;
      if (e.code === 'Escape') return this.stopCapture();
      if (e.code === 'Backspace' || e.code === 'Delete') {
        bindings.set(cap.action, cap.slot, null);
        return this.stopCapture();
      }
      // A modifier alone binds itself when let go; with another key, Shift makes a "Shift+" key.
      if (MODIFIERS.includes(e.code)) {
        cap.pendingMod = e.code;
        return;
      }
      bindings.set(cap.action, cap.slot, e.shiftKey ? 'Shift+' + e.code : e.code);
      return this.stopCapture();
    }
    if (e.code !== 'Escape' || e.repeat) return;
    if (!this.openNow && this.h.hud.mapOpen) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!this.openNow) this.open();
    else if (this.settingsEl.classList.contains('on')) this.show(this.main);
    else this.close();
  }

  private onKeyUp(e: KeyboardEvent): void {
    const cap = this.capture;
    if (!cap) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (cap.pendingMod === e.code) {
      bindings.set(cap.action, cap.slot, e.code);
      this.stopCapture();
    }
  }

  private startCapture(action: Action, slot: number, el: HTMLButtonElement): void {
    this.stopCapture();
    this.capture = { action, slot, pendingMod: null };
    el.classList.add('wait');
    el.textContent = '…';
    el.blur();
  }

  private stopCapture(): void {
    this.capture = null;
    this.showKeys();
  }

  private showKeys(): void {
    for (const k of this.keyButtons) {
      const code = bindings.codes(k.action)[k.slot];
      k.el.classList.remove('wait');
      k.el.textContent = code ? bindings.labelOf(code) : '—';
    }
  }

  private screen(title: string): HTMLDivElement {
    const el = document.createElement('div');
    el.className = 'pz-screen';
    const h = document.createElement('h1');
    h.textContent = title;
    el.appendChild(h);
    this.root.appendChild(el);
    return el;
  }

  private show(el: HTMLDivElement): void {
    this.stopCapture();
    this.main.classList.toggle('on', el === this.main);
    this.settingsEl.classList.toggle('on', el === this.settingsEl);
  }

  private refresh(): void {
    for (const f of this.refreshers) f();
  }

  /** Push the settings into the game and save them. */
  private apply(): void {
    const s = this.s;
    const h = this.h;
    h.input.steerSpeed = s.steerSpeed;
    h.rig.mouseSensitivity = s.mouse;
    h.rig.invertY = s.invertY;
    h.rig.fovOffset = s.fov;
    h.hud.setHelpVisible(s.help);
    h.hud.setMinimapVisible(s.minimap);
    h.audio.volume = s.volume;
    for (const k of SOUND_KINDS) h.audio.setLevel(k, s.levels[k]);
    if (h.audio.muted !== s.muted) h.audio.toggleMute();
    try {
      localStorage.setItem(KEY, JSON.stringify(s));
    } catch {
      /* private mode: kept for this visit */
    }
  }

  private row(parent: HTMLElement, label: string): HTMLDivElement {
    const r = document.createElement('div');
    r.className = 'pz-row';
    const l = document.createElement('span');
    l.textContent = label;
    r.appendChild(l);
    parent.appendChild(r);
    return r;
  }

  private range(parent: HTMLElement, label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void, fmt: (v: number) => string, saved = true): void {
    const r = this.row(parent, label);
    const input = document.createElement('input');
    Object.assign(input, { type: 'range', min: String(min), max: String(max), step: String(step) });
    const val = document.createElement('span');
    val.className = 'pz-val';
    const show = (): void => {
      input.value = String(get());
      val.textContent = fmt(get());
    };
    show();
    this.refreshers.push(show);
    input.addEventListener('input', () => {
      set(Number(input.value));
      val.textContent = fmt(Number(input.value));
      if (saved) this.apply();
    });
    r.append(input, val);
  }

  private check(parent: HTMLElement, label: string, get: () => boolean, set: (v: boolean) => void, saved = true): void {
    const r = this.row(parent, label);
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = get();
    this.refreshers.push(() => (input.checked = get()));
    input.addEventListener('change', () => {
      set(input.checked);
      if (saved) this.apply();
    });
    r.appendChild(input);
  }

  private select(parent: HTMLElement, label: string, options: [string, string][], get: () => string, set: (v: string) => void): void {
    const r = this.row(parent, label);
    const sel = document.createElement('select');
    for (const [v, text] of options) sel.add(new Option(text, v));
    sel.value = get();
    this.refreshers.push(() => (sel.value = get()));
    sel.addEventListener('change', () => set(sel.value));
    r.appendChild(sel);
  }
}

function load(): Partial<Settings> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
  } catch {
    return {};
  }
}
