/**
 * Key bindings: every game action and the keys (physical `KeyboardEvent.code`s, two at most) that
 * do it. The player can change them in the pause menu; they are saved in the browser. A code may
 * carry a "Shift+" prefix (pressed with Shift held).
 */

export type Context = 'car' | 'fly' | 'plane' | 'all';

export interface ActionDef {
  id: string;
  /** French label for the settings. */
  label: string;
  context: Context;
  keys: string[];
}

export const ACTIONS = [
  { id: 'throttle', label: 'Accélérer', context: 'car', keys: ['KeyW', 'ArrowUp'] },
  { id: 'brake', label: 'Freiner / marche arrière', context: 'car', keys: ['KeyS', 'ArrowDown'] },
  { id: 'steerLeft', label: 'Tourner à gauche', context: 'car', keys: ['KeyA', 'ArrowLeft'] },
  { id: 'steerRight', label: 'Tourner à droite', context: 'car', keys: ['KeyD', 'ArrowRight'] },
  { id: 'handbrake', label: 'Frein à main', context: 'car', keys: ['Space'] },
  { id: 'shiftDown', label: 'Rapport inférieur (boîte manuelle)', context: 'car', keys: ['KeyQ'] },
  { id: 'shiftUp', label: 'Rapport supérieur (boîte manuelle)', context: 'car', keys: ['KeyE'] },
  { id: 'flip', label: 'Remettre sur ses roues', context: 'car', keys: ['KeyR'] },
  { id: 'reset', label: 'Revenir sur la route', context: 'car', keys: ['Shift+KeyR'] },
  { id: 'targets', label: 'Remettre les cibles', context: 'car', keys: ['KeyB'] },
  { id: 'noclip', label: 'Mode no clip', context: 'car', keys: ['KeyX'] },

  { id: 'flyUp', label: 'Monter', context: 'fly', keys: ['Space', 'KeyE'] },
  { id: 'flyDown', label: 'Descendre', context: 'fly', keys: ['ControlLeft', 'KeyQ'] },
  { id: 'flyFast', label: 'Aller vite', context: 'fly', keys: ['ShiftLeft', 'ShiftRight'] },

  { id: 'pitchDown', label: 'Piquer', context: 'plane', keys: ['KeyW', 'ArrowUp'] },
  { id: 'pitchUp', label: 'Cabrer', context: 'plane', keys: ['KeyS', 'ArrowDown'] },
  { id: 'rollLeft', label: 'Incliner à gauche', context: 'plane', keys: ['KeyA', 'ArrowLeft'] },
  { id: 'rollRight', label: 'Incliner à droite', context: 'plane', keys: ['KeyD', 'ArrowRight'] },
  { id: 'rudderLeft', label: 'Palonnier à gauche', context: 'plane', keys: ['KeyQ'] },
  { id: 'rudderRight', label: 'Palonnier à droite', context: 'plane', keys: ['KeyE'] },
  { id: 'throttleUp', label: 'Plus de gaz', context: 'plane', keys: ['ShiftLeft', 'ShiftRight'] },
  { id: 'throttleDown', label: 'Moins de gaz', context: 'plane', keys: ['ControlLeft', 'ControlRight'] },
  { id: 'airBrake', label: 'Freins', context: 'plane', keys: ['Space'] },
  { id: 'flaps', label: 'Volets (cran suivant)', context: 'plane', keys: ['KeyX'] },
  { id: 'flapsBack', label: 'Volets (cran précédent)', context: 'plane', keys: ['Shift+KeyX'] },
  { id: 'flightMode', label: 'Vol arcade / simulation', context: 'plane', keys: ['KeyH'] },
  { id: 'boost', label: 'Moteur boosté / d’origine', context: 'plane', keys: ['KeyB'] },
  { id: 'stallProtect', label: 'Protection anti-décrochage', context: 'plane', keys: ['KeyP'] },

  { id: 'camera', label: 'Changer de caméra', context: 'all', keys: ['KeyC'] },
  { id: 'repair', label: 'Réparer', context: 'all', keys: ['KeyF'] },
  { id: 'nextVehicle', label: 'Véhicule suivant', context: 'all', keys: ['KeyV'] },
  { id: 'garage', label: 'Garage', context: 'all', keys: ['KeyG'] },
  { id: 'teleport', label: 'Lieu suivant', context: 'all', keys: ['KeyT'] },
  { id: 'saveSpawn', label: 'Enregistrer le point de spawn ici', context: 'all', keys: ['KeyK'] },
  { id: 'goSpawn', label: 'Aller au point de spawn', context: 'all', keys: ['KeyJ'] },
  { id: 'map', label: 'Carte', context: 'all', keys: ['KeyN'] },
  { id: 'mute', label: 'Couper le son', context: 'all', keys: ['KeyM'] },
  { id: 'board', label: "Monter dans l'avion / en descendre", context: 'all', keys: ['Enter'] },
] as const satisfies readonly ActionDef[];

export type Action = (typeof ACTIONS)[number]['id'];

export const CONTEXT_NAMES: Record<Context, string> = { car: 'Voiture', fly: 'No clip (avec les touches de la voiture pour avancer et tourner)', plane: 'Avion', all: 'Général' };

const KEY = 'open-road.keys';

const NAMES: Record<string, string> = {
  Space: 'Espace',
  Enter: 'Entrée',
  Tab: 'Tab',
  Backspace: 'Retour',
  ShiftLeft: 'Maj',
  ShiftRight: 'Maj droite',
  ControlLeft: 'Ctrl',
  ControlRight: 'Ctrl droite',
  AltLeft: 'Alt',
  AltRight: 'Alt Gr',
  MetaLeft: 'Cmd',
  MetaRight: 'Cmd droite',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  CapsLock: 'Verr. maj',
};

export class Bindings {
  private keys = new Map<Action, string[]>();
  /** What the player's keyboard prints on each key (AZERTY: KeyQ is "A"), when the browser says. */
  private readonly printed = new Map<string, string>();
  private readonly listeners: (() => void)[] = [];

  constructor() {
    this.load();
    const kb = typeof navigator !== 'undefined' ? (navigator as unknown as { keyboard?: { getLayoutMap?: () => Promise<Map<string, string>> } }).keyboard : undefined;
    kb?.getLayoutMap?.()
      .then((map) => {
        for (const [code, k] of map) this.printed.set(code, k.toUpperCase());
        this.changed(false);
      })
      .catch(() => undefined);
  }

  /** The codes bound to an action. */
  codes(a: Action): readonly string[] {
    return this.keys.get(a) ?? [];
  }

  /** Does this key event (with its Shift state) trigger the action? */
  matches(a: Action, e: { code: string; shiftKey: boolean }): boolean {
    return this.codes(a).some((c) => c === (c.startsWith('Shift+') && e.shiftKey ? 'Shift+' + e.code : e.code));
  }

  /** Bind `code` in `slot` (0 main, 1 second key); taken off any other action it clashed with. */
  set(a: Action, slot: number, code: string | null): void {
    const ctx = ACTIONS.find((d) => d.id === a)!.context;
    if (code) {
      for (const d of ACTIONS) {
        if (d.id === a) continue;
        // Same context, or one of them always active: one key, one action.
        const clash = d.context === ctx || d.context === 'all' || ctx === 'all';
        if (!clash) continue;
        const list = this.keys.get(d.id) ?? [];
        if (list.includes(code)) this.keys.set(d.id, list.filter((c) => c !== code));
      }
    }
    const list = [...this.codes(a)];
    if (code) list[slot] = code;
    else list.splice(slot, 1);
    this.keys.set(a, list.filter((c, i) => c && list.indexOf(c) === i));
    this.changed(true);
  }

  resetAll(): void {
    for (const d of ACTIONS) this.keys.set(d.id, [...d.keys]);
    this.changed(true);
  }

  /** How a code reads on the player's keyboard ("Maj+R", "Espace", "Z"). */
  labelOf(code: string): string {
    if (code.startsWith('Shift+')) return 'Maj+' + this.labelOf(code.slice(6));
    if (NAMES[code]) return NAMES[code];
    const p = this.printed.get(code);
    if (p) return p;
    if (code.startsWith('Key')) return code.slice(3);
    if (code.startsWith('Digit')) return code.slice(5);
    if (code.startsWith('Numpad')) return 'Pavé ' + code.slice(6);
    return code;
  }

  /** The action's keys as the player reads them ("Z / ↑"), or a dash. */
  label(a: Action, all = false): string {
    const c = this.codes(a);
    if (c.length === 0) return '—';
    return (all ? c : c.slice(0, 1)).map((k) => this.labelOf(k)).join(' / ');
  }

  onChange(fn: () => void): void {
    this.listeners.push(fn);
  }

  private changed(save: boolean): void {
    if (save) {
      try {
        const out: Record<string, string[]> = {};
        for (const [k, v] of this.keys) out[k] = v;
        localStorage.setItem(KEY, JSON.stringify(out));
      } catch {
        /* private mode: kept for this visit */
      }
    }
    for (const f of this.listeners) f();
  }

  private load(): void {
    let saved: Record<string, string[]> = {};
    try {
      if (typeof localStorage !== 'undefined') saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string[]>;
    } catch {
      saved = {};
    }
    for (const d of ACTIONS) {
      const s = saved[d.id];
      this.keys.set(d.id, Array.isArray(s) ? s.filter((c) => typeof c === 'string') : [...d.keys]);
    }
  }
}

export const bindings = new Bindings();
