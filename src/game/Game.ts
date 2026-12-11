import * as THREE from 'three';
import type { GameAudio, Heard, Listening } from '../audio/audio';
import { bindings, type Action } from '../core/bindings';
import { FixedStepper, type StepResult } from '../core/loop';
import type { FlightInput, Input } from '../core/input';
import { FIXED_DT, GROUP, groups, type Physics } from '../core/physics';
import type { DebugOverlay } from '../debug/overlay';
import type { CameraRig } from '../render/camera';
import { aircraftLoaded, loadAircraft } from '../render/aircraft/model';
import { ensureCarTemplate, getCarTemplate } from '../render/car/glb';
import type { AdaptiveResolution } from '../render/quality';
import type { GameScene } from '../render/scene';
import type { Garage } from '../ui/garage';
import type { Hud } from '../ui/hud';
import type { DriveInput } from '../vehicle/Vehicle';
import type { GameMap, Location } from '../world/map';
import type { Environment } from '../world/environment';
import { STUNT_PARK } from '../world/layout';
import { LIMIT, SPAWN } from '../world/map';
import { CARS, carById } from './catalog';
import { buildParkedAircraft, F16, GameAircraft, PARKED } from './GameAircraft';
import { GameCar, IDLE } from './GameCar';
import { RaceSystem } from './race';
import { NoClip, type NoClipMove } from './noclip';
import { maskPaint, Traffic } from './traffic';

/** Full cars kept ready for the traffic's wrecks, by model (saloons are the most common). */
const WRECK_POOL: [string, number][] = [
  ['sedan', 2],
  ['offroad', 1],
  ['supercar', 1],
];

export interface GameDeps {
  physics: Physics;
  gs: GameScene;
  map: GameMap;
  input: Input;
  rig: CameraRig;
  hud: Hud;
  audio: GameAudio;
  debug: DebugOverlay;
  resolution: AdaptiveResolution;
  /** Time of day and weather. */
  env: Environment;
  /** Unrecoverable error (the game is paused): show it to the player. */
  onFatal?: (message: string) => void;
}

const CAR_KEY = 'open-road:car';
/** Body origin above the ground with the aircraft standing on its wheels (m). */
const PLANE_REST = F16.restHeight ?? 2.16;
/** How close (m) and how slow (m/s) the car must be to get into the aircraft. */
const BOARD_RANGE = 16;
/** Past this distance from the centre the aircraft is turned back towards the map (m). */
const PLANE_LIMIT = LIMIT + 150;
/** Thrust multiplier of the boosted engine (B; the F-16 already climbs straight up without it). */
const BOOST = 2;

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _up = new THREE.Vector3();
const _w = new THREE.Vector3();

/**
 * The running game: cars, fixed-step simulation, per-frame systems and rendering. `main.ts` builds
 * the pieces and hands them over; everything that happens each frame lives here.
 */
const SPAWN_KEY = 'open-road.spawn';
type Spawn = { x: number; y: number; z: number; yaw: number };

function loadSpawn(): Spawn | null {
  try {
    const s = JSON.parse(localStorage.getItem(SPAWN_KEY) ?? 'null') as Spawn | null;
    return s && [s.x, s.y, s.z, s.yaw].every(Number.isFinite) ? s : null;
  } catch {
    return null;
  }
}

export class Game {
  /** The player's own spawn point (J/K by default). */
  private spawn: Spawn | null = null;
  player: GameCar;
  /** Parked cars to crash into. */
  readonly dummies: GameCar[];
  /** Player first, then the dummies. Kept as one array: the hot loops must not allocate. */
  readonly cars: GameCar[];
  readonly race: RaceSystem;
  garage!: Garage;
  paused = false;
  /** Driving the car, or flying the aircraft (the car waits where it was left). */
  mode: 'car' | 'plane' = 'car';
  /** No clip: the player's car flies as a ghost through everything (X). */
  private noclip!: NoClip;
  private readonly noclipMove: NoClipMove = { forward: 0, turn: 0, up: 0, fast: false };
  /** The aircraft, once its model has loaded. */
  plane: GameAircraft | null = null;
  /** The pilot's commands this frame (in the aircraft). */
  private flightCmd: FlightInput = { ...PARKED };
  private planeLoading: Promise<GameAircraft | null> | null = null;
  /** Arcade flight (easy, no stall) or the full simulation; H switches. */
  private arcadeFlight = true;
  /** Boosted engine (power x4) or the stock one; B switches. */
  private boosted = false;

  private readonly stepper = new FixedStepper(FIXED_DT);
  private readonly res: StepResult = { steps: 0, alpha: 0 };
  /** Simulated seconds (lap times use physics time, not the wall clock). */
  private simTime = 0;
  /** Eased 0..1: how far the camera is in under a tunnel (see `GameScene.shelter`). */
  private shelter = 0;
  private physMs = 0;
  private last = performance.now();
  private locIndex = 0;
  private readonly d: GameDeps;
  private warned = false;
  /** CPU time (ms) of each part of the last frame, smoothed (debug overlay, profiling). */
  readonly frameStats = { physics: 0, race: 0, visuals: 0, camera: 0, render: 0, hud: 0, total: 0 };
  private tick = 0;
  private lap(key: keyof Game['frameStats']): void {
    const now = performance.now();
    this.frameStats[key] += (now - this.tick - this.frameStats[key]) * 0.1;
    this.tick = now;
  }

  /** Last place the player's car stood on its wheels on dry ground (respawn point). */
  private safe = { ...SPAWN };
  private safeAt = 0;

  /** Every half second of driving, remember where the car stands upright on its four wheels. */
  private rememberSafe(): void {
    if (this.simTime - this.safeAt < 0.5) return;
    const v = this.player.vehicle;
    const q = v.body.rotation();
    const upY = 1 - 2 * (q.x * q.x + q.z * q.z);
    if (upY < 0.85 || !v.wheels.every((w) => w.hit) || v.speedKmh > 160) return;
    const t = v.body.translation();
    const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x));
    this.safe = { x: t.x, y: t.y - 0.6, z: t.z, yaw };
    this.safeAt = this.simTime;
  }

  private backToSafety(message: string): void {
    const s = this.safe;
    this.player.repair();
    this.player.vehicle.placeAt(s.x, s.y + 1.0, s.z, s.yaw);
    this.parked = true;
    this.race.reset();
    this.d.hud.toast(message);
  }

  /** Cars on the roads round the player. */
  readonly traffic: Traffic;
  /** Stowed full cars for the traffic's wrecks, by model, and how many were built. */
  private readonly wreckPool = new Map<string, GameCar[]>();
  private readonly wrecksBuilt = new Map<string, number>();
  /** The traffic cars the audio hears this frame (reused). */
  private readonly heard: Heard[] = [];

  /**
   * The player's headlights: on at night, in the rain and in fog. A gentle falloff (0.6, not the
   * physical 2 or the 1.1 it had): the light sits at the bumper, and the road a metre ahead of it
   * blazed white while 30 m on it was dim. As bright as before at 15 m, a little further reach.
   */
  private readonly beam = new THREE.SpotLight(0xfff0d8, 0, 140, 0.55, 0.45, 0.6);

  private lights(flying: boolean): void {
    const env = this.d.env;
    const want = flying ? 0 : Math.max(env.night, env.settings.weather === 'rain' || env.settings.weather === 'fog' ? 0.6 : 0);
    const b = this.beam;
    const v = this.player.view;
    _v.set(0, 0, 1).applyQuaternion(v.quat);
    b.position.copy(v.pos).addScaledVector(_v, 2.2).add(_up.set(0, 0.7, 0));
    b.target.position.copy(v.pos).addScaledVector(_v, 30).add(_up.set(0, -1.1, 0));
    b.target.updateMatrixWorld();
    // Nose up against something (a wall, a car), the light on it falls off as 1/d: a few metres off
    // it blazed white. Dimmed as if it lit nothing nearer than 12 m (the eye would close down too).
    let near = 1;
    if (want > 0) {
      const { RAPIER, world } = this.d.physics;
      const dir = _w.copy(b.target.position).sub(b.position).normalize();
      const hit = world.castRay(new RAPIER.Ray(b.position, dir), 12, true, undefined, groups(0xffff, GROUP.SOLID), undefined, this.player.vehicle.body);
      if (hit) near = Math.pow(Math.max(0.05, hit.timeOfImpact / 12), 0.6);
    }
    this.beamNear += (near - this.beamNear) * 0.2;
    // (Always in the scene, dark by day: a light coming and going would recompile every shader.)
    b.intensity += (want * 240 * this.beamNear - b.intensity) * 0.2;
    if (b.intensity < 0.5) b.intensity = 0;
  }

  /** How much the headlights are dimmed for something right in front (1: nothing near). */
  private beamNear = 1;

  /** A car swap is waiting for its model: ignore further swaps until it is done. */
  private swapping = false;

  constructor(deps: GameDeps) {
    this.noclip = new NoClip(deps.physics);
    this.d = deps;
    const { physics, gs } = deps;
    this.player = new GameCar(physics, gs.scene, carById(Game.savedCarId()), SPAWN.x, SPAWN.z, SPAWN.yaw, undefined, deps.map.heightAt(SPAWN.x, SPAWN.z));
    // The target cars (B puts them back), on the stunt park.
    const P = STUNT_PARK;
    this.dummies = [
      new GameCar(physics, gs.scene, CARS[0]!, P.x, P.z + 22, Math.PI, 0x8a8f96, deps.map.heightAt(P.x, P.z + 22)),
      new GameCar(physics, gs.scene, CARS[1]!, P.x - 15, P.z - 85, Math.PI / 2, 0xe0b020, deps.map.heightAt(P.x - 15, P.z - 85)),
    ];
    this.cars = [this.player, ...this.dummies];
    gs.scene.add(this.beam, this.beam.target);
    this.traffic = new Traffic(physics, gs.scene, deps.map.roads);
    this.traffic.host = { take: (id, paint) => this.takeWreck(id, paint), give: (c) => this.giveWreck(c) };
    for (const c of this.dummies) this.hookTowers(c);
    this.race = new RaceSystem(deps.map.tracks, deps.hud, deps.map.stages);
    this.race.setCar(this.player.def.id);
    this.hookPlayer();
    deps.hud.onRepair = () => this.repair();
  }

  static savedCarId(): string {
    try {
      return localStorage.getItem(CAR_KEY) ?? 'sedan';
    } catch {
      return 'sedan';
    }
  }

  private hookPlayer(): void {
    this.player.damage.addImpactListener((i) => this.d.audio.impact(i));
    const parts = this.player.parts;
    const glass = parts.onGlassBreak;
    parts.onGlassBreak = (p) => {
      glass?.(p);
      this.d.audio.glass();
    };
    const detach = parts.onDetach;
    parts.onDetach = (name, p) => {
      detach?.(name, p);
      this.d.audio.detach(name);
    };
    this.hookTowers(this.player);
  }

  /** A car crashing into a skyscraper's ground floor hits it with its kinetic energy. */
  private hookTowers(car: GameCar): void {
    const towers = this.d.map.city.skyscrapers;
    car.damage.addImpactListener((i) => {
      if (i.collider >= 0) towers.hit(i.collider, 0.5 * car.vehicle.mass * i.speed * i.speed, i.normal.x, i.normal.z);
    });
  }

  // ---- actions (keys, garage menu, HUD button, debug API) ---------------------------------------

  /** Switch the player's car, loading its model first if it is not loaded yet. */
  async swapCar(id: string): Promise<void> {
    if (this.swapping) {
      this.garage.syncCar();
      return;
    }
    this.swapping = true;
    try {
      if (!getCarTemplate(id)) {
        this.d.hud.toast('Loading car…', 1500);
        try {
          await ensureCarTemplate(id, import.meta.env.BASE_URL);
        } catch {
          this.d.hud.toast('Could not load this car', 1500);
          this.garage.syncCar();
          return;
        }
      }
      // The new car takes over where the current vehicle is (car or aircraft), at its speed.
      const from = this.current();
      // Out of the aircraft: it goes back to the start of runway 27 first, out of the way.
      if (from.plane) this.plane?.respawn();
      const old = this.player;
      old.dispose();
      this.player = new GameCar(this.d.physics, this.d.gs.scene, carById(id), from.x, from.z, from.yaw);
      const ground = this.d.map.heightAt(from.x, from.z);
      // Same place, same attitude (upside down stays upside down), same velocity and spin.
      this.player.vehicle.placeAt(from.x, Math.max(from.y, ground + 1.0), from.z, from.yaw);
      this.player.vehicle.orient(from.q, from.w.x, from.w.y, from.w.z);
      this.player.vehicle.carryOn(from.vx, from.vy, from.vz);
      // Scene queries only catch up with moved and removed bodies at the next physics step: for half
      // a second the crumple zones ignore contacts (the old vehicle's ghost would crush the new one).
      this.player.crush.grace = 60;
      if (from.plane) this.leavePlane(false);
      this.cars[0] = this.player;
      this.garage.attach();
      this.hookPlayer();
      this.race.setCar(id);
      try {
        localStorage.setItem(CAR_KEY, id);
      } catch {
        /* storage unavailable: fine */
      }
    } finally {
      this.swapping = false;
    }
  }

  /** Where the vehicle the player is in is, which way it points and how fast it goes. */
  private current(): {
    x: number;
    y: number;
    z: number;
    yaw: number;
    q: { x: number; y: number; z: number; w: number };
    vx: number;
    vy: number;
    vz: number;
    w: { x: number; y: number; z: number };
    plane: boolean;
  } {
    const plane = this.mode === 'plane' && this.plane !== null;
    const body = plane ? this.plane!.aircraft.body : this.player.vehicle.body;
    const t = body.translation();
    const q = body.rotation();
    const v = body.linvel();
    const w = body.angvel();
    _v.set(0, 0, 1).applyQuaternion(_q.set(q.x, q.y, q.z, q.w));
    return { x: t.x, y: t.y, z: t.z, yaw: Math.atan2(_v.x, _v.z), q: { x: q.x, y: q.y, z: q.z, w: q.w }, vx: v.x, vy: v.y, vz: v.z, w: { x: w.x, y: w.y, z: w.z }, plane };
  }

  /**
   * The next vehicle (V): the cars in turn, then the aircraft, then the first car again. The new one
   * takes over where the current one is, at its speed and heading; the one left behind goes home.
   */
  nextCar(): void {
    this.leaveNoclip();
    if (this.mode === 'plane') {
      this.swapCar(CARS[0]!.id).catch((err) => console.error('[swapCar]', err));
      return;
    }
    const i = CARS.findIndex((c) => c.id === this.player.def.id);
    if (i === CARS.length - 1) {
      this.switchToPlane().catch((err) => console.error('[aircraft]', err));
      return;
    }
    this.swapCar(CARS[i + 1]!.id).catch((err) => console.error('[swapCar]', err));
  }

  /** Into the aircraft where the car is, at the car's speed and heading; the car goes home. */
  async switchToPlane(): Promise<void> {
    if (this.mode === 'plane') return;
    if (this.swapping) {
      this.garage?.syncCar();
      return;
    }
    this.swapping = true;
    try {
      if (!this.plane) this.d.hud.toast('Loading the aircraft…', 1500);
      const plane = await this.loadPlane();
      if (!plane) {
        this.d.hud.toast('Could not load the aircraft', 1500);
        return;
      }
      const from = this.current();
      const ground = this.d.map.heightAt(from.x, from.z);
      plane.placeAt(from.x, Math.max(from.y + 0.2, ground + PLANE_REST), from.z, from.yaw);
      const ac = plane.aircraft;
      ac.orient(from.q, from.w.x, from.w.y, from.w.z);
      ac.body.setLinvel({ x: from.vx, y: from.vy, z: from.vz }, true);
      // Already rolling or flying: the engine keeps it going.
      const speed = Math.hypot(from.vx, from.vy, from.vz);
      if (speed > 15) ac.controls.throttle = 0.75;
      this.boardPlane();
      this.d.hud.toast('F-16', 1200);
    } finally {
      this.swapping = false;
    }
  }

  teleport(loc: Location): void {
    if (loc.aircraft) {
      this.flyFrom(loc).catch((err) => console.error('[aircraft]', err));
      return;
    }
    if (this.mode === 'plane') this.leavePlane(false);
    this.leaveNoclip();
    // Fallen towers stand again (and their rubble goes) whenever you go somewhere.
    this.d.map.city.skyscrapers.rebuild();
    // On whatever is there (a road over the pad, a bridge deck), never inside it.
    const y = this.surfaceBelow(loc.x, loc.z, Math.max(loc.y, this.d.map.heightAt(loc.x, loc.z)));
    this.player.vehicle.placeAt(loc.x, y + 1.0, loc.z, loc.yaw);
    this.parked = true;
    this.safe = { x: loc.x, y, z: loc.z, yaw: loc.yaw };
    this.race.reset();
    this.d.hud.toast(loc.name);
  }

  /**
   * The top of the fixed world (road, bridge deck, ground) under (x, z), from a little above `y`:
   * a location's height is only nominal (a road climbs over a pad, the ground banks up beside it).
   */
  surfaceBelow(x: number, z: number, y: number): number {
    const { RAPIER, world } = this.d.physics;
    const from = y + 3;
    const hit = world.castRay(new RAPIER.Ray({ x, y: from, z }, { x: 0, y: -1, z: 0 }), 12, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, groups(0xffff, GROUP.SOLID));
    return hit ? Math.max(y - 1, from - hit.timeOfImpact) : y;
  }

  /** Keep where the car is (and which way it faces) as the player's own spawn point, between visits. */
  saveSpawn(): void {
    if (this.mode === 'plane') {
      this.d.hud.toast("Descendez de l'avion pour enregistrer un point de spawn", 1800);
      return;
    }
    const v = this.player.vehicle;
    const t = v.body.translation();
    const q = v.body.rotation();
    const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x));
    const spawn = { x: t.x, y: t.y - 0.6, z: t.z, yaw };
    try {
      localStorage.setItem(SPAWN_KEY, JSON.stringify(spawn));
    } catch {
      /* private mode: kept for this visit */
    }
    this.spawn = spawn;
    this.d.hud.toast(`Point de spawn enregistré · ${bindings.label('goSpawn')} pour y revenir`, 2000);
  }

  /** Go to the player's spawn point, if one was saved. */
  goToSpawn(): void {
    const s = this.spawn ?? loadSpawn();
    if (!s) {
      this.d.hud.toast(`Aucun point de spawn · ${bindings.label('saveSpawn')} pour en enregistrer un`, 2000);
      return;
    }
    this.teleport({ name: 'Point de spawn', ...s });
  }

  nextLocation(): void {
    const locs = this.d.map.locations;
    this.locIndex = (this.locIndex + 1) % locs.length;
    this.teleport(locs[this.locIndex]!);
  }

  /** Repair in place: body, glass, parts, engine and wheels, keeping position and speed. */
  repair(): void {
    if (this.mode === 'plane' && this.plane) this.plane.repair();
    else this.player.repair();
    this.d.hud.toast('Repaired', 1200);
  }

  // ---- aircraft -------------------------------------------------------------------------------------

  /** Load the aircraft model and park the aircraft on its spot (once). */
  loadPlane(): Promise<GameAircraft | null> {
    this.planeLoading ??= (async () => {
      try {
        // The fighter the player flies, and the light aircraft parked on the apron.
        if (!aircraftLoaded('jet')) await loadAircraft(import.meta.env.BASE_URL, 'jet');
        if (!aircraftLoaded('plane')) await loadAircraft(import.meta.env.BASE_URL, 'plane');
        const s = this.d.map.planeSpot;
        this.plane = new GameAircraft(this.d.physics, this.d.gs.scene, s.x, s.y + PLANE_REST, s.z, s.yaw);
        buildParkedAircraft(this.d.physics, this.d.gs.scene, this.d.map.stands, this.d.map.heightAt, 1.15);
        return this.plane;
      } catch (err) {
        console.warn('[aircraft] Could not load the aircraft.', err);
        this.planeLoading = null;
        return null;
      }
    })();
    return this.planeLoading;
  }

  /** Put the aircraft on a spot, repaired, and the player in its seat. */
  async flyFrom(loc: Location): Promise<void> {
    if (!this.plane) this.d.hud.toast('Loading the aircraft…', 1500);
    const plane = await this.loadPlane();
    if (!plane) {
      this.d.hud.toast('Could not load the aircraft', 1500);
      return;
    }
    this.d.map.city.skyscrapers.rebuild();
    plane.placeAt(loc.x, loc.y + PLANE_REST, loc.z, loc.yaw);
    this.boardPlane();
    this.d.hud.toast(loc.name);
  }

  private boardPlane(): void {
    const plane = this.plane;
    if (!plane) return;
    this.mode = 'plane';
    this.d.input.clearEdges();
    this.d.input.resetFlight(plane.aircraft.controls.throttle, plane.aircraft.controls.flaps);
    this.flightCmd = this.d.input.flight;
    // Keys are all-or-nothing: they get the stall protection; an analogue stick flies raw.
    plane.aircraft.assists.protect = !this.d.input.usingPad;
    // Arcade flight unless the player switched to the simulation (H).
    plane.aircraft.assists.arcade = this.arcadeFlight;
    plane.aircraft.boost = this.boosted ? BOOST : 1;
    this.d.hud.setMode('plane');
    this.d.hud.hint(null);
    this.d.rig.reset();
    this.garage?.syncCar(true);
    // The car you came in is gone while you fly; it comes back where you get out.
    this.player.stowed = true;
  }

  /** Back in the car, which waits beside the aircraft (beyond the left wing tip). */
  private leavePlane(bringCar = true): void {
    const plane = this.plane;
    this.mode = 'car';
    this.d.input.clearEdges();
    this.player.stowed = false;
    this.d.hud.setMode('car');
    this.d.audio.leaveAircraft();
    this.garage?.syncCar();
    this.d.rig.reset();
    this.flightCmd = { ...PARKED };
    if (!plane || !bringCar) return;
    const ac = plane.aircraft;
    _v.set(8.5, 0, -1.5).applyQuaternion(ac.currQuat).add(ac.currPos);
    const yaw = ac.state.heading;
    this.player.repair();
    this.player.vehicle.placeAt(_v.x, this.d.map.heightAt(_v.x, _v.z) + 1.0, _v.z, yaw);
    this.safe = { x: _v.x, y: this.d.map.heightAt(_v.x, _v.z), z: _v.z, yaw };
  }

  /** The car is close to the aircraft and both stand still: it can be boarded. */
  private canBoard(): boolean {
    const plane = this.plane;
    if (!plane || this.mode !== 'car') return false;
    const p = this.player.vehicle.body.translation();
    const a = plane.aircraft.currPos;
    return Math.hypot(p.x - a.x, p.z - a.z) < BOARD_RANGE && this.player.vehicle.speed < 3 && plane.aircraft.state.airspeed < 2 && plane.aircraft.state.onGround;
  }

  private planeKeys(): void {
    const input = this.d.input;
    const plane = this.plane!;
    if (input.hit('board')) {
      if (plane.aircraft.state.onGround && plane.aircraft.state.airspeed < 2) this.leavePlane();
      else this.d.hud.toast('Stop on the ground to get out', 1400);
    }
    if (input.hit('reset') || input.hit('flip')) {
      this.d.map.city.skyscrapers.rebuild();
      plane.respawn();
      input.resetFlight();
      this.d.hud.toast('Runway 27', 1400);
    }
    if (input.hit('camera')) this.d.rig.cycleAir();
    if (input.hit('flightMode')) {
      this.arcadeFlight = !this.arcadeFlight;
      plane.aircraft.assists.arcade = this.arcadeFlight;
    plane.aircraft.boost = this.boosted ? BOOST : 1;
      this.d.hud.toast(this.arcadeFlight ? 'Arcade flight: no stall, easy controls' : 'Simulation flight', 1600);
    }
    if (input.hit('boost')) {
      this.boosted = !this.boosted;
      plane.aircraft.boost = this.boosted ? BOOST : 1;
      this.d.hud.toast(this.boosted ? `Boosted engine: power x${BOOST}` : 'Stock engine', 1400);
    }
    if (input.hit('stallProtect')) {
      const a = plane.aircraft.assists;
      a.protect = !a.protect;
      this.d.hud.toast(a.protect ? 'Stall protection on' : 'Stall protection off', 1400);
    }
    if (input.hit('repair')) this.repair();
    if (input.hit('nextVehicle')) this.nextCar();
    if (input.hit('teleport')) this.nextLocation();
    if (input.hit('map')) this.d.hud.toggleMap();
    this.spawnKeys();
  }

  private spawnKeys(): void {
    const input = this.d.input;
    if (input.hit('saveSpawn')) this.saveSpawn();
    if (input.hit('goSpawn')) this.goToSpawn();
  }

  /** The aircraft blew up numerically, fell out of the world, flew off the map or ditched. */
  private planeBounds(): void {
    const plane = this.plane;
    if (!plane) return;
    const ac = plane.aircraft;
    const t = ac.body.translation();
    const lv = ac.body.linvel();
    const flying = this.mode === 'plane';
    if (!(Number.isFinite(t.x) && Number.isFinite(t.y) && Number.isFinite(t.z) && Number.isFinite(lv.x) && Number.isFinite(lv.y) && Number.isFinite(lv.z))) {
      plane.respawn();
      if (flying) this.d.hud.toast('Physics glitch - aircraft reset');
      return;
    }
    if (t.y < -40 || this.d.map.inWater(t.x, t.y, t.z)) {
      plane.respawn();
      if (flying) this.d.hud.toast(t.y < -40 ? 'Out of the world - back to the runway' : 'Ditched in the lake! Back to the runway');
      return;
    }
    // At the edge of the map: turned round on the spot, same height and speed, heading back in.
    if (Math.abs(t.x) > PLANE_LIMIT || Math.abs(t.z) > PLANE_LIMIT) {
      const r = ac.body.rotation();
      _q.set(r.x, r.y, r.z, r.w).premultiply(new THREE.Quaternion().setFromAxisAngle(_v.set(0, 1, 0), Math.PI));
      const x = THREE.MathUtils.clamp(t.x, -PLANE_LIMIT + 20, PLANE_LIMIT - 20);
      const z = THREE.MathUtils.clamp(t.z, -PLANE_LIMIT + 20, PLANE_LIMIT - 20);
      ac.body.setTranslation({ x, y: t.y, z }, true);
      ac.body.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }, true);
      ac.body.setLinvel({ x: -lv.x, y: lv.y, z: -lv.z }, true);
      ac.afterPhysicsStep();
      ac.afterPhysicsStep();
      this.d.rig.reset();
      if (flying) this.d.hud.toast('Edge of the map - turned back', 1800);
    }
  }

  // ---- simulation -----------------------------------------------------------------------------------

  private inputFor(c: GameCar, cmd: DriveInput): DriveInput {
    if (c !== this.player) return IDLE;
    // Just placed somewhere: the handbrake holds the car (on a slope it would roll away) until
    // the driver touches the throttle or the brake.
    if (this.parked) {
      if (cmd.throttle > 0.05 || cmd.brake > 0.05) this.parked = false;
      else return { ...cmd, handbrake: 1 };
    }
    return cmd;
  }
  /** A secret within reach: found (and said so). */
  private findSecret(p: { x: number; y: number; z: number }): void {
    const secrets = this.d.map.secrets;
    const name = secrets.take(p);
    if (name) this.d.hud.toast(`Secret found at ${name}! ${secrets.found()}/${secrets.total}`, 3500);
  }
  /** Handbrake held after a teleport or respawn, until the driver accelerates or brakes. */
  private parked = true;

  /** One fixed physics step for every car and the aircraft. */
  step(cmd: DriveInput): void {
    const cars = this.cars;
    const driving = this.mode === 'car';
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i]!;
      if (c.stowed) continue;
      // In a tunnel the car drives through the hillside's heightfield (its walls and road hold it).
      const p = c.vehicle.body.translation();
      c.vehicle.setTerrainContact(!this.d.map.inTunnel(p.x, p.y, p.z));
      if (c === this.player && this.noclip.active) this.noclip.step(c.vehicle, FIXED_DT, this.noclipMove);
      else c.fixedUpdate(FIXED_DT, driving ? this.inputFor(c, cmd) : IDLE);
    }
    const plane = this.plane;
    plane?.fixedUpdate(FIXED_DT, driving ? PARKED : this.flightCmd);
    // The aircraft's velocity going into the step: a crash stops it within the step.
    const lv = plane ? plane.aircraft.body.linvel() : null;
    this.traffic.fixedUpdate(FIXED_DT, this.player.vehicle.body);
    this.d.physics.step();
    for (let i = 0; i < cars.length; i++) cars[i]!.vehicle.afterPhysicsStep();
    if (plane) {
      plane.aircraft.afterPhysicsStep();
      // Impacts on the airframe (only its colliders report contact forces), after the step: a part
      // that breaks off now takes its colliders out of a world that is not stepping.
      const towers = this.d.map.city.skyscrapers;
      this.d.physics.events.drainContactForceEvents((e) => {
        const f = e.totalForceMagnitude();
        const a = e.collider1();
        const b = e.collider2();
        plane.contactForce(a, f, FIXED_DT);
        plane.contactForce(b, f, FIXED_DT);
        // Rubble the aircraft hits comes loose (only the aircraft: cars bump into settled rubble).
        towers.knock(a);
        towers.knock(b);
        // A skyscraper takes the aircraft's kinetic energy (they hold their own cooldown).
        if (!lv) return;
        const v2 = lv.x * lv.x + lv.y * lv.y + lv.z * lv.z;
        if (v2 < 25) return;
        const h = Math.hypot(lv.x, lv.z) || 1;
        const energy = 0.5 * plane.aircraft.mass * v2;
        const y = plane.aircraft.currPos.y;
        towers.strike(a, energy, lv.x / h, lv.z / h, y);
        towers.strike(b, energy, lv.x / h, lv.z / h, y);
      });
    }
    // Breaks and collapses from this step's crashes, now that no car holds a collider of it.
    const towers = this.d.map.city.skyscrapers;
    towers.flush();
    // An aircraft that brought a tower down flies on through it with what energy it has left, and
    // through the falling blocks.
    if (towers.breakThrough !== null) {
      const keep = Math.sqrt(towers.breakThrough);
      towers.breakThrough = null;
      if (plane && lv) {
        plane.aircraft.body.setLinvel({ x: lv.x * keep, y: lv.y * keep, z: lv.z * keep }, true);
        plane.aircraft.passThroughDebris(2.5);
      }
    }
    this.simTime += FIXED_DT;
  }

  /** Run `seconds` of game time immediately (automated checks, screenshots). */
  advance(seconds: number, drive?: () => DriveInput, fly?: () => FlightInput): void {
    const n = Math.round(seconds / FIXED_DT);
    const vh = this.d.gs.renderer.domElement.clientHeight;
    for (let i = 0; i < n; i++) {
      if (fly) this.flightCmd = fly();
      this.step(drive ? drive() : this.d.input.out);
      if (i % 4 === 0) {
        // Falling blocks of a tower follow their bodies (and settle) as in real frames.
        this.d.map.city.skyscrapers.update(this.simTime);
        for (const c of this.cars) c.updateVisuals(performance.now() + i, 1, FIXED_DT * 4, vh);
        this.plane?.updateVisuals(1, FIXED_DT * 4);
      }
      if (i % 12 === 0) this.planeBounds();
    }
    for (const c of this.cars) c.updateVisuals(performance.now() + 1e6, 1, 0.016, vh);
    this.plane?.updateVisuals(1, 0.016);
  }

  private handleKeys(): void {
    const input = this.d.input;
    if (this.mode === 'plane' && this.plane) {
      this.planeKeys();
      return;
    }
    if (input.hit('noclip')) this.toggleNoclip();
    if (this.noclip.active) {
      const m = this.noclipMove;
      m.forward = (input.held('throttle') ? 1 : 0) - (input.held('brake') ? 1 : 0);
      m.turn = (input.held('steerLeft') ? 1 : 0) - (input.held('steerRight') ? 1 : 0);
      m.up = (input.held('flyUp') ? 1 : 0) - (input.held('flyDown') ? 1 : 0);
      m.fast = input.held('flyFast');
      if (input.hit('camera')) this.d.rig.cycle();
      if (input.hit('garage')) this.garage.toggle();
      if (input.hit('map')) this.d.hud.toggleMap();
      if (input.hit('teleport')) this.nextLocation();
      this.spawnKeys();
      return;
    }
    if (input.hit('board') && this.canBoard()) this.boardPlane();
    const v = this.player.vehicle;
    if (input.hit('reset')) {
      this.player.respawn();
      this.parked = true;
    }
    else if (input.hit('flip')) v.recover();
    if (input.hit('camera')) this.d.rig.cycle();
    if (input.hit('nextVehicle')) this.nextCar();
    if (input.hit('targets')) for (const d of this.dummies) d.respawn();
    if (input.hit('garage')) this.garage.toggle();
    if (input.hit('repair')) this.repair();
    if (input.hit('teleport')) this.nextLocation();
    if (input.hit('map')) this.d.hud.toggleMap();
    this.spawnKeys();
    if (input.hit('shiftUp') && v.manual) v.shiftUp();
    if (input.hit('shiftDown') && v.manual) v.shiftDown();
  }

  /** Back on the road nearby, upright (Shift+R). */
  respawnPlayer(): void {
    if (this.mode !== 'car') return;
    this.leaveNoclip();
    this.player.respawn();
    this.parked = true;
  }

  /** No clip on or off (in a car only). */
  toggleNoclip(): void {
    if (this.mode !== 'car') return;
    if (this.noclip.active) {
      this.leaveNoclip();
      this.d.hud.toast('Driving again');
    } else {
      this.noclip.enter(this.player.vehicle);
      this.player.setGhost(true);
      this.race.reset();
      const k = (a: Action): string => bindings.label(a);
      this.d.hud.toast(`No clip : ${k('throttle')}/${k('brake')} avancer, ${k('steerLeft')}/${k('steerRight')} tourner, ${k('flyUp')}/${k('flyDown')} monter/descendre, ${k('flyFast')} vite · ${k('noclip')} pour conduire`, 4000);
    }
  }

  get noclipOn(): boolean {
    return this.noclip.active;
  }

  private leaveNoclip(): void {
    if (!this.noclip.active) return;
    this.noclip.exit(this.player.vehicle, (x, z) => this.d.physics.groundHeight(x, z));
    this.player.setGhost(false);
    this.parked = true;
    this.rememberSafe();
  }

  /** Reset any car whose state went non-finite (a physics blow-up must never freeze the game). */
  private watchdog(): void {
    for (const c of this.cars) {
      const pos = c.vehicle.body.translation();
      const vel = c.vehicle.body.linvel();
      const rpm = c.vehicle.rpm;
      if (
        Number.isFinite(pos.x) && Number.isFinite(pos.y) && Number.isFinite(pos.z) &&
        Number.isFinite(vel.x) && Number.isFinite(vel.y) && Number.isFinite(vel.z) &&
        Number.isFinite(rpm)
      ) continue;

      if (c === this.player) {
        this.backToSafety('Physics glitch - car reset');
      } else {
        c.respawn();
      }
      if (!this.warned) {
        this.warned = true;
        console.warn('[watchdog] Non-finite vehicle state; car reset', { id: c.def.id, pos, vel, rpm });
      }
    }
  }

  /** One rendered frame. */
  frame(now: number): void {
    if (this.paused) {
      this.last = now;
      return;
    }
    const { gs, map, hud, rig, audio, debug, resolution } = this.d;
    const frameDt = Math.min(Math.max((now - this.last) / 1000, 0), 0.1);
    this.last = now;
    resolution.sample(frameDt, this.frameStats.total / 1000);

    const start = performance.now();
    this.tick = start;
    const flying = this.mode === 'plane' && this.plane !== null;
    const cmd = flying ? IDLE : this.d.input.sample(frameDt);
    if (flying) this.flightCmd = this.d.input.sampleFlight(frameDt);
    this.handleKeys();

    this.stepper.advance(frameDt, this.res);
    const p0 = performance.now();
    try {
      for (let i = 0; i < this.res.steps; i++) this.step(cmd);
    } catch (err) {
      // A panic inside the physics engine leaves its state unusable: stop and offer a reload
      // rather than throwing every frame.
      console.error('[physics]', err);
      this.paused = true;
      this.d.onFatal?.('The physics engine stopped working.');
      return;
    }
    if (this.res.steps > 0) this.physMs = (performance.now() - p0) / this.res.steps;
    this.lap('physics');

    this.watchdog();
    this.planeBounds();

    // Off the edge of the world or into the lake: back to the last spot on the ground, repaired.
    const pt = this.player.vehicle.body.translation();
    if (this.noclip.active) {
      // A ghost may fly anywhere, under water and under ground included (but not off the map).
      if (Math.abs(pt.x) > LIMIT || Math.abs(pt.z) > LIMIT) this.toggleNoclip();
    } else if (map.isOutside(pt.x, pt.y, pt.z)) this.backToSafety('Out of the map - back on the road');
    else if (map.inWater(pt.x, pt.y + 0.4, pt.z)) this.backToSafety('Splash! Back on dry land');
    else this.rememberSafe();
    if (!flying && !this.noclip.active) this.race.update(pt.x, pt.z, this.simTime);
    this.lap('race');

    const vh = gs.renderer.domElement.clientHeight;
    for (const c of this.cars) c.updateVisuals(now, this.res.alpha, frameDt, vh);
    const plane = this.plane;
    plane?.updateVisuals(this.res.alpha, frameDt);
    this.lap('visuals');
    const player = this.player;
    if (flying && plane) {
      rig.shake = Math.max(rig.shake, Math.min(0.5, Math.sqrt(plane.impact) / 2500));
      rig.updateAircraft(frameDt, plane.view.pos, plane.view.quat, plane.aircraft.state.airspeed, plane.aircraft.cfg.camera);
      gs.followSun(plane.view.pos);
      map.update(now / 1000, gs.camera, plane.view.pos);
    } else {
      rig.shake = Math.max(rig.shake, player.effects.shake);
      rig.update(frameDt, player.vehicle, player.view.pos, player.view.quat);
      gs.followSun(player.view.pos);
      map.update(now / 1000, gs.camera, player.view.pos);
      this.findSecret(player.view.pos);
    }
    player.effects.shake = 0;
    // Under a tunnel's vault the sky's light fades (eyes adjusting: over about half a second).
    const cam = gs.camera.position;
    const covered = map.inTunnel(cam.x, cam.y, cam.z) ? 1 : 0;
    this.shelter += (covered - this.shelter) * Math.min(1, frameDt * 4);
    this.d.env.update(frameDt, now / 1000, gs.camera.position);
    this.traffic.level = this.d.env.settings.traffic;
    this.traffic.update(frameDt, flying && plane ? plane.view.pos : player.view.pos);
    this.warmWrecks();
    gs.shelter(this.shelter);
    this.lights(flying);
    plane?.detail(gs.camera.position);
    this.lap('camera');
    gs.render();
    this.lap('render');

    if (plane) {
      // Parts coming off, touchdowns and impacts of this frame.
      if (plane.events.length) {
        if (flying) hud.toast(plane.events[plane.events.length - 1]!, 1800);
        plane.events.length = 0;
      }
      if (plane.chirp > 0) {
        if (flying) audio.chirp(plane.chirp);
        plane.chirp = 0;
      }
      if (plane.impact > 0) {
        if (flying) audio.impactEnergy(plane.impact);
        plane.impact = 0;
      }
    }
    if (flying && plane) {
      hud.updateFlight(plane, this.flightCmd.brake, now);
      audio.updateAircraft(plane.aircraft, now, hud.flight.stallWarning, this.hearing(), plane.view, rig.airMode === 'cockpit');
    } else {
      hud.update(player, now);
      if (this.canBoard()) hud.hint(bindings.label('board'), 'Fly the F-16');
      else hud.hint(null);
      audio.update(player, this.hearing(), now);
    }
    this.lap('hud');
    this.frameStats.total += (performance.now() - start - this.frameStats.total) * 0.1;
    if (debug.isVisible) this.debugPanel();
    debug.frame(frameDt, now);
  }

  private debugPanel(): void {
    const { debug, gs } = this.d;
    const car = this.player.vehicle;
    const dm = this.player.damage;
    const f = this.frameStats;
    debug.set('frame (CPU ms)', `total ${f.total.toFixed(2)}: physics ${f.physics.toFixed(2)}, race+map ${f.race.toFixed(2)}, visuals ${f.visuals.toFixed(2)}, camera ${f.camera.toFixed(2)}, render ${f.render.toFixed(2)}, hud+audio ${f.hud.toFixed(2)}`);
    debug.set('physics', `${this.physMs.toFixed(2)} ms/step @ ${(1 / FIXED_DT).toFixed(0)} Hz, ${this.res.steps} steps/frame, ${this.cars.length} cars`);
    debug.set('render', `${gs.renderer.info.render.calls} draw calls, ${gs.renderer.info.render.triangles} tris, pixel ratio ${this.d.resolution.ratio}`);
    debug.set('car', `${car.speedKmh.toFixed(0)} km/h, gear ${car.gear}, ${car.rpm.toFixed(0)} rpm, steer ${(car.steerAngle * 57.3).toFixed(1)} deg`);
    debug.set('yaw rate', `${car.yawRate.toFixed(2)} rad/s, tc ${car.tcActive ? 'ON' : '-'} abs ${car.absActive ? 'ON' : '-'} esp ${car.espActivity.toFixed(2)}`);
    const names = ['FL', 'FR', 'RL', 'RR'];
    car.wheels.forEach((w, i) => {
      debug.set(names[i]!, `Fz ${w.fz.toFixed(0)} N  slip k ${w.slipRatio.toFixed(2)} a ${(w.slipAngle * 57.3).toFixed(1)} deg  ${w.surface}${w.hit ? '' : ' (air)'}  dmg ${dm.wheel[i]!.toFixed(2)}`);
    });
    debug.set('damage', `engine ${dm.engine.toFixed(2)} front ${dm.zone.front.toFixed(2)} rear ${dm.zone.rear.toFixed(2)} L ${dm.zone.left.toFixed(2)} R ${dm.zone.right.toFixed(2)} roof ${dm.zone.roof.toFixed(2)}`);
    debug.set('crush', `energy ${(this.player.crush.energy / 1000).toFixed(0)} kJ, rays active ${this.player.crush.active}, parts off ${this.player.parts.detached}`);
  }

  // ---- automated checks -----------------------------------------------------------------------------

  /** Force one camera update + render now. */
  renderNow(): void {
    const { gs, rig } = this.d;
    for (const c of this.cars) c.view.update(1);
    const plane = this.plane;
    plane?.updateVisuals(1, 0);
    if (this.mode === 'plane' && plane) {
      rig.updateAircraft(0.05, plane.view.pos, plane.view.quat, plane.aircraft.state.airspeed, plane.aircraft.cfg.camera);
      gs.followSun(plane.view.pos);
      this.d.map.update(this.simTime, gs.camera, plane.view.pos);
    } else {
      rig.update(0.05, this.player.vehicle, this.player.view.pos, this.player.view.quat);
      gs.followSun(this.player.view.pos);
      this.d.map.update(this.simTime, gs.camera, this.player.view.pos);
    }
    plane?.detail(gs.camera.position);
    gs.render();
  }

  /** Render once from a world-space camera position. */
  renderFrom(pos: [number, number, number], target: [number, number, number]): void {
    const { gs } = this.d;
    for (const c of this.cars) c.view.update(1);
    this.plane?.updateVisuals(1, 0);
    gs.camera.position.set(...pos);
    gs.camera.up.set(0, 1, 0);
    gs.camera.lookAt(...target);
    this.plane?.detail(gs.camera.position);
    this.d.map.update(this.simTime, gs.camera, this.player.view.pos);
    gs.followSun(gs.camera.position);
    gs.render();
  }

  /**
   * Full cars for the traffic's wrecks, built in the background (one a frame, once the car models are
   * in) and kept stowed: a traffic car about to be hit is swapped for one in under a millisecond.
   */
  private warmWrecks(): void {
    if (this.d.env.settings.traffic <= 0) return;
    for (const [id, n] of WRECK_POOL) {
      if ((this.wrecksBuilt.get(id) ?? 0) >= n) continue;
      if (!getCarTemplate(id)) return;
      // Its own paint material (repainted for each wreck), parked out of the world.
      const car = new GameCar(this.d.physics, this.d.gs.scene, carById(id), 0, 0, 0, 0xffffff);
      car.stowed = true;
      this.cars.push(car);
      this.wrecksBuilt.set(id, (this.wrecksBuilt.get(id) ?? 0) + 1);
      if (!this.wreckPool.has(id)) this.wreckPool.set(id, []);
      this.wreckPool.get(id)!.push(car);
      return;
    }
  }

  private takeWreck(id: string, paint: number): GameCar | null {
    const car = this.wreckPool.get(id)?.pop();
    if (!car) return null;
    car.model.root.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (!mat || mat.name !== 'paint') return;
      // Painted into its textures (the supercar): masked like the traffic's, in this colour.
      if (mat.map && !mat.userData['masked']) {
        mat.userData['masked'] = true;
        maskPaint(mat, 'diffuse * 0.85');
      }
      mat.color.setHex(paint);
    });
    car.repair();
    car.stowed = false;
    return car;
  }

  private giveWreck(car: GameCar): void {
    car.repair();
    car.stowed = true;
    this.wreckPool.get(car.def.id)!.push(car);
  }

  /** What the audio hears this frame: the camera (in the cabin or not), a tunnel round it, the traffic near it. */
  private hearing(): Listening {
    const cam = this.d.gs.camera;
    const p = cam.position;
    return {
      camera: cam,
      inside: this.mode === 'plane' ? 'chase' : this.d.rig.mode,
      shelter: this.shelter,
      traffic: this.d.env.settings.traffic > 0 ? this.traffic.audible(p.x, p.y, p.z, this.heard, 3) : (this.heard.length = 0, this.heard),
    };
  }

  /** `window.game`: the handle the automated browser checks drive the game with. */
  debugApi(): Record<string, unknown> {
    const d = this.d;
    const api: Record<string, unknown> = {
      dummies: this.dummies,
      physics: d.physics,
      input: d.input,
      rig: d.rig,
      map: d.map,
      env: d.env,
      post: d.gs.post,
      traffic: this.traffic,
      audio: d.audio,
      resolution: d.resolution,
      renderer: d.gs.renderer,
      frameStats: this.frameStats,
      frame: (now: number) => this.frame(now),
      advance: (s: number, drive?: () => DriveInput, fly?: () => FlightInput) => this.advance(s, drive, fly),
      loadPlane: () => this.loadPlane(),
      flyFrom: (l: Location) => this.flyFrom(l),
      renderNow: () => this.renderNow(),
      renderFrom: (p: [number, number, number], t: [number, number, number]) => this.renderFrom(p, t),
      swapCar: (id: string) => this.swapCar(id),
      teleport: (l: Location) => this.teleport(l),
      repairCar: () => this.repair(),
      toggleNoclip: () => this.toggleNoclip(),
      saveSpawn: () => this.saveSpawn(),
      goToSpawn: () => this.goToSpawn(),
      noclipMove: this.noclipMove,
    };
    // Live views of state that changes (the player car is replaced on a swap).
    Object.defineProperties(api, {
      paused: { get: () => this.paused, set: (v: boolean) => (this.paused = v), enumerable: true },
      player: { get: () => this.player, enumerable: true },
      plane: { get: () => this.plane, enumerable: true },
      mode: { get: () => this.mode, enumerable: true },
      garage: { get: () => this.garage, enumerable: true },
    });
    return api;
  }
}
