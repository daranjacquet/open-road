import type { GameAudio } from '../audio/audio';
import type { Input } from '../core/input';
import type { CameraRig } from '../render/camera';
import type { AdaptiveResolution } from '../render/quality';
import type { Environment } from '../world/environment';
import type { Location } from '../world/map';
import type { Hud } from './hud';

/** What the pause menu drives in the game. */
export interface PauseHooks {
  setPaused(paused: boolean): void;
  repair(): void;
  respawn(): void;
  toggleNoclip(): void;
  noclipOn(): boolean;
  openGarage(): void;
  teleport(loc: Location): void;
  locations: Location[];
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
}

const KEY = 'open-road.settings';
const DEFAULTS: Settings = { steerSpeed: 1, mouse: 1, invertY: false, fov: 0, help: true, minimap: true, volume: 1, muted: false };

const CONTROLS: [string, [string, string][]][] = [
  [
    'Car',
    [
      ['[W] / [S]', 'Gas, brake, reverse'],
      ['[A] / [D]', 'Steer (turns the car in the air too)'],
      ['Space', 'Handbrake'],
      ['[Q] / [E]', 'Shift down / up (manual gearbox)'],
      ['[R] / Shift+[R]', 'Flip the car / back to the road'],
      ['[F]', 'Repair'],
      ['[C]', 'Camera'],
      ['[V]', 'Next vehicle (cars, then the aircraft)'],
      ['[X]', 'No clip'],
      ['[G] / [T] / [N]', 'Garage / next place / map'],
      ['[B]', 'Put the targets back'],
      ['[M]', 'Mute'],
      ['Right-drag, wheel', 'Orbit and zoom the camera'],
    ],
  ],
  [
    'No clip',
    [
      ['[W] / [S]', 'Fly forward / back'],
      ['[A] / [D]', 'Turn'],
      ['Space or [E] / Ctrl or [Q]', 'Up / down'],
      ['Shift', 'Fast'],
      ['[X]', 'Drive again (dropped on the ground)'],
    ],
  ],
  [
    'Aircraft',
    [
      ['[S] / [W]', 'Pitch up / down'],
      ['[A] / [D]', 'Roll'],
      ['[Q] / [E]', 'Rudder'],
      ['Shift / Ctrl', 'Throttle up / down'],
      ['Space', 'Brakes'],
      ['Enter', 'Get in / out'],
    ],
  ],
];

const CSS = `
.pause{position:fixed;inset:0;display:none;align-items:center;justify-content:center;background:rgba(6,9,14,.55);backdrop-filter:blur(3px);z-index:50;font:14px/1.4 system-ui,sans-serif;color:#e8edf3}
.pause.on{display:flex}
.pause-box{width:min(640px,92vw);max-height:86vh;display:flex;flex-direction:column;background:rgba(18,24,33,.96);border:1px solid rgba(255,255,255,.08);border-radius:14px;box-shadow:0 20px 60px rgba(0,0,0,.5);overflow:hidden}
.pause-head{display:flex;align-items:center;gap:6px;padding:14px 16px 0}
.pause-head h2{margin:0 auto 0 0;font-size:20px;letter-spacing:.04em}
.pause-tabs{display:flex;gap:4px;padding:12px 16px 0;border-bottom:1px solid rgba(255,255,255,.08)}
.pause-tabs button{background:none;border:0;color:#9fb0c3;padding:8px 12px;font:inherit;cursor:pointer;border-bottom:2px solid transparent}
.pause-tabs button.on{color:#fff;border-bottom-color:#f0b429}
.pause-body{padding:14px 18px 18px;overflow:auto}
.pause-page{display:none}.pause-page.on{display:block}
.pause-row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:7px 0;border-bottom:1px solid rgba(255,255,255,.05)}
.pause-row label{flex:1}
.pause-row input[type=range]{width:180px}
.pause-row .val{width:48px;text-align:right;color:#9fb0c3;font-variant-numeric:tabular-nums}
.pause-row select{background:#0d131b;color:#e8edf3;border:1px solid rgba(255,255,255,.15);border-radius:6px;padding:4px 6px;font:inherit}
.pause-btns{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.pause button.act{background:#243142;color:#fff;border:1px solid rgba(255,255,255,.1);border-radius:8px;padding:10px 12px;font:inherit;cursor:pointer;text-align:left}
.pause button.act:hover{background:#2e3e54}
.pause button.act.main{background:#f0b429;color:#16110a;font-weight:700;grid-column:1/-1;text-align:center}
.pause h3{margin:14px 0 6px;font-size:13px;text-transform:uppercase;letter-spacing:.08em;color:#9fb0c3}
.pause table{width:100%;border-collapse:collapse}
.pause td{padding:4px 0;border-bottom:1px solid rgba(255,255,255,.05)}
.pause td:first-child{width:42%;color:#f0d28a;font-family:ui-monospace,monospace;font-size:12.5px}
`;

/**
 * Pause menu (Esc): the game stops (physics, sound) behind a panel with what is useful mid-drive:
 * resume, repair, back to the road, no clip, places, then the settings for controls, display and
 * sound. Settings are saved in the browser.
 */
export class PauseMenu {
  private readonly root: HTMLDivElement;
  private readonly settings: Settings;
  private openNow = false;
  private readonly noclipBtn: HTMLButtonElement;

  constructor(private readonly h: PauseHooks) {
    this.settings = { ...DEFAULTS, ...load() };
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    const root = (this.root = document.createElement('div'));
    root.className = 'pause';
    root.innerHTML = `<div class="pause-box" role="dialog" aria-label="Paused">
      <div class="pause-head"><h2>PAUSED</h2></div>
      <div class="pause-tabs"></div>
      <div class="pause-body"></div></div>`;
    document.body.appendChild(root);
    const tabs = root.querySelector<HTMLDivElement>('.pause-tabs')!;
    const body = root.querySelector<HTMLDivElement>('.pause-body')!;
    const pages: Record<string, HTMLDivElement> = {};
    for (const name of ['Game', 'Controls', 'Display', 'Sound']) {
      const b = document.createElement('button');
      b.textContent = name;
      const page = document.createElement('div');
      page.className = 'pause-page';
      pages[name] = page;
      body.appendChild(page);
      b.addEventListener('click', () => {
        for (const x of tabs.children) x.classList.toggle('on', x === b);
        for (const p of Object.values(pages)) p.classList.toggle('on', p === page);
      });
      tabs.appendChild(b);
    }
    (tabs.firstElementChild as HTMLButtonElement).classList.add('on');
    pages['Game']!.classList.add('on');

    // ---- game ----
    const g = pages['Game']!;
    const btns = document.createElement('div');
    btns.className = 'pause-btns';
    g.appendChild(btns);
    const act = (label: string, fn: () => void, main = false): HTMLButtonElement => {
      const b = document.createElement('button');
      b.className = main ? 'act main' : 'act';
      b.textContent = label;
      b.addEventListener('click', fn);
      btns.appendChild(b);
      return b;
    };
    act('Resume (Esc)', () => this.close(), true);
    act('Repair the car (F)', () => this.then(() => h.repair()));
    act('Back to the road (Shift+R)', () => this.then(() => h.respawn()));
    this.noclipBtn = act('No clip (X)', () => this.then(() => h.toggleNoclip()));
    act('Garage (G)', () => this.then(() => h.openGarage()));
    const places = this.select(
      g,
      'Go to',
      h.locations.map((l) => [l.name, l.name]),
      '',
      (v) => {
        const loc = h.locations.find((l) => l.name === v);
        places.value = '';
        if (loc) this.then(() => h.teleport(loc));
      },
    );
    places.insertBefore(new Option('Choose a place…', ''), places.firstChild);
    places.value = '';

    // ---- controls ----
    const c = pages['Controls']!;
    const s = this.settings;
    this.range(c, 'Keyboard steering speed', 0.5, 2, 0.05, s.steerSpeed, (v) => (s.steerSpeed = v), (v) => `${v.toFixed(2)}x`);
    this.range(c, 'Camera mouse sensitivity', 0.3, 3, 0.05, s.mouse, (v) => (s.mouse = v), (v) => `${v.toFixed(2)}x`);
    this.check(c, 'Invert camera up/down', s.invertY, (v) => (s.invertY = v));
    for (const [title, rows] of CONTROLS) {
      const t = document.createElement('h3');
      t.textContent = title;
      c.appendChild(t);
      const table = document.createElement('table');
      for (const [k, what] of rows) {
        const tr = table.insertRow();
        tr.insertCell().textContent = h.hud.keys(k);
        tr.insertCell().textContent = what;
      }
      c.appendChild(table);
    }

    // ---- display ----
    const d = pages['Display']!;
    this.range(d, 'Field of view', -15, 25, 1, s.fov, (v) => (s.fov = v), (v) => `${v > 0 ? '+' : ''}${v}°`);
    this.check(d, 'Key help at the top', s.help, (v) => (s.help = v));
    this.check(d, 'Minimap', s.minimap, (v) => (s.minimap = v));
    this.select(
      d,
      'Resolution scale',
      ['auto', '0.6', '0.8', '1', '1.25', '1.5', '2'].map((v) => [v, v === 'auto' ? 'Auto (keeps the frame rate)' : `${v}x`]),
      h.resolution.fixed === null ? 'auto' : String(h.resolution.fixed),
      (v) => (h.resolution.fixed = v === 'auto' ? null : Number(v)),
    );
    this.check(d, 'Effects (ambient occlusion, bloom, grade)', h.post.enabled, (v) => (h.post.enabled = v), false);
    const ws = h.env.settings;
    this.range(d, 'Time of day', 0, 24, 0.25, ws.hour, (v) => ((ws.hour = v), h.env.save()), (v) => `${Math.floor(v)}:${String(Math.round((v % 1) * 60)).padStart(2, '0')}`, false);
    this.check(d, 'Clock runs', ws.cycle, (v) => ((ws.cycle = v), h.env.save()), false);
    this.select(
      d,
      'Weather',
      [['clear', 'Clear'], ['cloudy', 'Cloudy'], ['rain', 'Rain'], ['fog', 'Fog']],
      ws.weather,
      (v) => ((ws.weather = v as typeof ws.weather), h.env.save()),
    );
    this.range(d, 'Traffic', 0, 1, 0.05, ws.traffic, (v) => ((ws.traffic = v), h.env.save()), (v) => `${Math.round(v * 100)}%`, false);

    // ---- sound ----
    const so = pages['Sound']!;
    this.range(so, 'Volume', 0, 1, 0.01, s.volume, (v) => (s.volume = v), (v) => `${Math.round(v * 100)}%`);
    this.check(so, 'Mute (M)', s.muted, (v) => (s.muted = v));

    this.apply();
    // Before the minimap's own Esc (which only closes the big map): capture phase.
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.code !== 'Escape' || e.repeat) return;
        if (!this.openNow && h.hud.mapOpen) return;
        e.preventDefault();
        if (this.openNow) this.close();
        else this.open();
      },
      true,
    );
    // The time-of-day slider follows the running clock while the menu is open.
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
    this.noclipBtn.textContent = this.h.noclipOn() ? 'Leave no clip (X)' : 'No clip (X)';
    // The mute key may have been used since: show it as it is.
    this.settings.muted = this.h.audio.muted;
    this.refresh();
    this.root.classList.add('on');
    if (document.pointerLockElement) document.exitPointerLock();
    this.h.setPaused(true);
    this.h.audio.setPaused(true);
  }

  close(): void {
    if (!this.openNow) return;
    this.openNow = false;
    this.root.classList.remove('on');
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    // Keys pressed in the menu are not for the car.
    this.h.input.clearEdges();
    this.h.audio.setPaused(false);
    this.h.setPaused(false);
  }

  /** Close the menu, then do something in the running game. */
  private then(fn: () => void): void {
    this.close();
    fn();
  }

  /** Controls that follow state changed elsewhere (the running clock, the mute key). */
  private readonly refreshers: (() => void)[] = [];
  private refresh(): void {
    for (const f of this.refreshers) f();
  }

  /** Push the settings into the game and save them. */
  private apply(): void {
    const s = this.settings;
    const h = this.h;
    h.input.steerSpeed = s.steerSpeed;
    h.rig.mouseSensitivity = s.mouse;
    h.rig.invertY = s.invertY;
    h.rig.fovOffset = s.fov;
    h.hud.setHelpVisible(s.help);
    h.hud.setMinimapVisible(s.minimap);
    h.audio.volume = s.volume;
    if (h.audio.muted !== s.muted) h.audio.toggleMute();
    try {
      localStorage.setItem(KEY, JSON.stringify(s));
    } catch {
      /* private mode: settings last this visit only */
    }
  }

  private row(parent: HTMLElement, label: string): HTMLDivElement {
    const r = document.createElement('div');
    r.className = 'pause-row';
    const l = document.createElement('label');
    l.textContent = label;
    r.appendChild(l);
    parent.appendChild(r);
    return r;
  }

  private range(parent: HTMLElement, label: string, min: number, max: number, step: number, value: number, set: (v: number) => void, fmt: (v: number) => string, saved = true): void {
    const r = this.row(parent, label);
    const input = document.createElement('input');
    Object.assign(input, { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value) });
    const val = document.createElement('span');
    val.className = 'val';
    val.textContent = fmt(value);
    input.addEventListener('input', () => {
      const v = Number(input.value);
      val.textContent = fmt(v);
      set(v);
      if (saved) this.apply();
    });
    r.append(input, val);
    if (label === 'Time of day') {
      const ws = this.h.env.settings;
      this.refreshers.push(() => {
        input.value = String(ws.hour);
        val.textContent = fmt(ws.hour);
      });
    }
  }

  private check(parent: HTMLElement, label: string, value: boolean, set: (v: boolean) => void, saved = true): void {
    const r = this.row(parent, label);
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = value;
    input.addEventListener('change', () => {
      set(input.checked);
      if (saved) this.apply();
    });
    r.appendChild(input);
    if (label.startsWith('Mute')) {
      this.refreshers.push(() => (input.checked = this.settings.muted));
    }
  }

  private select(parent: HTMLElement, label: string, options: [string, string][], value: string, set: (v: string) => void): HTMLSelectElement {
    const r = this.row(parent, label);
    const sel = document.createElement('select');
    for (const [v, text] of options) sel.add(new Option(text, v));
    sel.value = value;
    sel.addEventListener('change', () => set(sel.value));
    r.appendChild(sel);
    return sel;
  }
}

function load(): Partial<Settings> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
  } catch {
    return {};
  }
}
