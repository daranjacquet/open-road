import { bindings } from './core/bindings';
import * as THREE from 'three';
import { GameAudio } from './audio/audio';
import { Input } from './core/input';
import { createPhysics } from './core/physics';
import { DebugOverlay } from './debug/overlay';
import { CARS, carById } from './game/catalog';
import { Game } from './game/Game';
import { CameraRig } from './render/camera';
import { ParticlePool } from './render/particles';
import { buildAircraftModel, loadAircraft } from './render/aircraft/model';
import { buildCarModel } from './render/car';
import { loadCarTemplates } from './render/car/glb';
import { AdaptiveResolution } from './render/quality';
import { createScene } from './render/scene';
import { Environment } from './world/environment';
import { preloadModels } from './render/models';
import { BUILDING_PHOTOS, preloadPhotos } from './render/photo';
import { warmUp } from './render/warmup';
import { Garage, PLANE_ID } from './ui/garage';
import { Hud } from './ui/hud';
import { PauseMenu } from './ui/pause';
import { surfaceLookup } from './world/ground';
import { createMap } from './world/map';
import { loadWorldData } from './world/worlddata';

/** Boot phases and their duration (ms), logged once and exposed as `window.game.boot`. */
const bootTimes: Record<string, number> = {};
let lastMark = performance.now();
function mark(phase: string): void {
  const now = performance.now();
  bootTimes[phase] = Math.round(now - lastMark);
  lastMark = now;
}

function showFatal(message: string): void {
  const fatal = document.getElementById('fatal');
  if (!fatal) return;
  const text = fatal.querySelector<HTMLElement>('[data-fatal-message]');
  if (text) text.textContent = message;
  fatal.style.display = 'grid';
}

/** Build every system, then hand them to the Game, which owns the frame loop. */
async function boot(): Promise<void> {
  const loading = document.getElementById('loading');
  const status = (s: string): void => {
    if (loading) loading.textContent = s;
  };
  mark('scripts');
  // The world (terrain, roads, trees) is computed in a worker while the rest loads.
  const worldData = loadWorldData();
  const canvas = document.getElementById('game') as HTMLCanvasElement;
  const debug = new DebugOverlay(document.getElementById('debug')!);
  const hud = new Hud(document.getElementById('hud')!);
  status('Loading cars…');
  // Only the cars on screen at start: the saved car and the two parked ones. The rest loads later.
  const needed = [...new Set([carById(Game.savedCarId()).id, CARS[0]!.id, CARS[1]!.id])];
  let shownPct = 0;
  const [physics] = await Promise.all([
    createPhysics(),
    loadCarTemplates(needed, import.meta.env.BASE_URL, (loadedBytes, totalBytes) => {
      // Never above 99 % (compressed sizes) and never backwards (sizes arrive one by one).
      const pct = totalBytes > 0 ? Math.min(99, Math.floor((loadedBytes / totalBytes) * 100)) : 0;
      shownPct = Math.max(shownPct, pct);
      status(totalBytes > 0 ? `Loading… ${shownPct} %` : 'Loading cars…');
    }),
  ]);
  mark('physics+cars');

  // The photos the buildings' canvases are drawn from (decoded while the world is generated).
  const photosReady = Promise.all([preloadPhotos(BUILDING_PHOTOS), preloadModels(['street_lamp_01'])]);
  const gs = createScene(canvas);
  const resolution = new AdaptiveResolution(gs.renderer);
  // The lighter effects, before the picture is made blurrier: no ambient occlusion, a coarser
  // shadow map (made anew at its size).
  resolution.onLite = (on) => {
    gs.post.ao.enabled = !on;
    const sh = gs.sun.shadow;
    sh.mapSize.setScalar(on ? 2048 : 4096);
    sh.map?.dispose();
    sh.map = null;
  };
  physics.surfaceAt = surfaceLookup(null);
  mark('scene');
  status('Building the world…');
  const data = await worldData;
  mark('world-wait');
  await photosReady;
  const map = createMap(physics, data);
  gs.scene.add(map.group);
  mark('map');
  for (const [k, v] of Object.entries(map.buildTimes)) bootTimes[`map.${k}`] = v;

  const rig = new CameraRig(gs.camera);
  rig.groundAt = map.heightAt;
  rig.roofAt = map.roofAt;
  ParticlePool.groundAt = map.heightAt;
  rig.attachMouse(canvas);
  const audio = new GameAudio();
  audio.muted = false;
  mark('rig+audio');

  const env = new Environment(gs, physics);
  const input = new Input();
  const game = new Game({ physics, gs, map, input, rig, hud, audio, debug, resolution, env, onFatal: showFatal });
  mark('cars-built');
  hud.attachMap(map.overview, map.locations, (loc) => game.teleport(loc));

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    game.paused = true;
    showFatal('The graphics context was lost (GPU reset or driver update).');
  });

  // Garage panel: car choice, setups, settings, repair, teleports, graphics.
  const garage = new Garage(
    () => game.player,
    (id) => (id === PLANE_ID ? game.switchToPlane() : game.swapCar(id)).catch((err) => console.error('[vehicle]', err)),
  );
  game.garage = garage;
  garage.gui.add({ repair: () => game.repair() }, 'repair').name('Repair (F)');
  const go = garage.gui.addFolder('Go to (T)');
  const goSpawn = go.add({ go: () => game.goToSpawn() }, 'go');
  const saveSpawn = go.add({ save: () => game.saveSpawn() }, 'save');
  const spawnNames = (): void => {
    goSpawn.name(`★ Point de spawn (${bindings.label('goSpawn')})`);
    saveSpawn.name(`★ Enregistrer le spawn ici (${bindings.label('saveSpawn')})`);
  };
  spawnNames();
  bindings.onChange(spawnNames);
  for (const loc of map.locations) go.add({ [loc.name]: () => game.teleport(loc) }, loc.name);
  go.close();
  const gfx = garage.gui.addFolder('Graphics');
  const gfxState = { resolution: 'auto' };
  gfx
    .add(gfxState, 'resolution', ['auto', '0.6', '0.8', '1', '1.25', '1.5', '2'])
    .name('Resolution scale')
    .onChange((v: string) => (resolution.fixed = v === 'auto' ? null : Number(v)));
  gfx.add(gs.post, 'enabled').name('Effects (AO, bloom, grade)');
  gfx.close();
  // Time of day, weather and traffic (saved).
  const world = garage.gui.addFolder('World');
  const ws = env.settings;
  const hourCtl = world.add(ws, 'hour', 0, 24, 0.25).name('Time of day (h)').onChange(() => env.save());
  world.add(ws, 'cycle').name('Clock runs').onChange(() => env.save());
  world.add(ws, 'dayMinutes', 4, 120, 1).name('Day length (min)').onChange(() => env.save());
  world
    .add(ws, 'weather', { Clear: 'clear', Cloudy: 'cloudy', Rain: 'rain', Fog: 'fog' })
    .name('Weather')
    .onChange(() => env.save());
  world.add(ws, 'traffic', 0, 1, 0.05).name('Traffic').onChange(() => env.save());
  // (The clock moves the slider while it runs.)
  setInterval(() => hourCtl.updateDisplay(), 1000);
  world.close();
  // Best times of the car being driven, on every circuit and stage (each start is under Go to).
  const records = garage.gui.addFolder('Records (this car)');
  const clock = (t: number | null): string => (t === null ? '-' : `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, '0')}`);
  const showRecords = (): void => {
    for (const c of [...records.controllers]) c.destroy();
    for (const r of game.race.records()) {
      records.add({ v: clock(r.best) }, 'v').name(`${r.kind === 'lap' ? 'Lap: ' : ''}${r.name}`).disable();
    }
  };
  showRecords();
  setInterval(() => {
    if (!records._closed) showRecords();
  }, 2000);
  records.close();

  // Pause menu (Esc): resume, and the settings (controls and keys, display, sound).
  new PauseMenu({
    setPaused: (p) => (game.paused = p),
    hud,
    audio,
    input,
    rig,
    resolution,
    post: gs.post,
    env,
  });

  status('Preparing graphics…');
  const gpu = await warmUp(gs.renderer, gs.scene, gs.camera, gs.scene);
  mark('graphics');
  bootTimes['graphics.compile'] = gpu.compile;
  bootTimes['graphics.upload'] = gpu.upload;

  // Keep the API object as is (its getters stay live) and add the boot timings to it.
  (window as unknown as { game: unknown }).game = Object.assign(game.debugApi(), { boot: bootTimes });
  loading?.remove();
  let first = true;
  gs.renderer.setAnimationLoop((now: number) => {
    game.frame(now);
    if (first) {
      first = false;
      mark('first-frame');
      console.info('[boot]', JSON.stringify(bootTimes));
      const deferred = CARS.map((car) => car.id).filter((id) => !needed.includes(id));
      void (async () => {
        try {
          await loadCarTemplates(deferred, import.meta.env.BASE_URL);
          const tmp = new THREE.Scene();
          const models = deferred.map((id) => buildCarModel(id));
          for (const model of models) tmp.add(model.root);
          await warmUp(gs.renderer, tmp, gs.camera, gs.scene);
          for (const model of models) model.dispose();
        } catch (err) {
          console.warn('[boot] Deferred car loading or shader compilation failed.', err);
        }
        // Then the aircraft: its shaders compiled off to the side before it appears on the runway.
        try {
          await Promise.all([loadAircraft(import.meta.env.BASE_URL, 'jet'), loadAircraft(import.meta.env.BASE_URL, 'plane')]);
          const tmp = new THREE.Scene();
          const models = [buildAircraftModel('jet'), buildAircraftModel('plane')];
          for (const model of models) tmp.add(model.root);
          await warmUp(gs.renderer, tmp, gs.camera, gs.scene);
          for (const model of models) model.dispose();
        } catch (err) {
          console.warn('[boot] Aircraft loading or shader compilation failed.', err);
        }
        await game.loadPlane();
      })();
    }
  });
}

boot().catch((err) => {
  console.error(err);
  showFatal(`Failed to start: ${String(err)}`);
});
