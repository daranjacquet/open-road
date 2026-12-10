import * as THREE from 'three';
import type { Physics } from '../core/physics';
import { NIGHT_GLOW } from '../render/glow';
import type { GameScene } from '../render/scene';
import { ROAD_WET } from './roads';

export type Weather = 'clear' | 'cloudy' | 'rain' | 'fog';

/** The world settings the player picks (saved). */
export interface WorldSettings {
  /** Time of day (hours, 0..24). */
  hour: number;
  /** The clock runs (a whole day in `dayMinutes` real minutes). */
  cycle: boolean;
  dayMinutes: number;
  weather: Weather;
  /** Road traffic, 0 (none) to 1 (busy). */
  traffic: number;
}

const KEY = 'open-road:world';
const DEFAULTS: WorldSettings = { hour: 10, cycle: true, dayMinutes: 24, weather: 'clear', traffic: 0.5 };

export function loadWorldSettings(): WorldSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<WorldSettings>) };
  } catch {
    /* no storage: defaults */
  }
  return { ...DEFAULTS };
}

/** What each weather does, eased into over a few seconds. */
interface Look {
  clouds: number;
  density: number;
  /** Sunlight kept through the clouds. */
  sun: number;
  /** Fog: how near it starts and how far it closes (m), and the mountain fog's strength. */
  fogNear: number;
  fogFar: number;
  mountain: number;
  rain: number;
  turbidity: number;
}

const LOOKS: Record<Weather, Look> = {
  clear: { clouds: 0.35, density: 0.35, sun: 1, fogNear: 450, fogFar: 7000, mountain: 0.25, rain: 0, turbidity: 4 },
  cloudy: { clouds: 0.75, density: 0.6, sun: 0.55, fogNear: 350, fogFar: 4500, mountain: 0.7, rain: 0, turbidity: 7 },
  rain: { clouds: 0.95, density: 0.85, sun: 0.28, fogNear: 120, fogFar: 1800, mountain: 0.85, rain: 1, turbidity: 10 },
  fog: { clouds: 0.8, density: 0.5, sun: 0.35, fogNear: 15, fogFar: 380, mountain: 1, rain: 0, turbidity: 9 },
};

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Falling rain round the camera: streaks in a box that follows it, moved on the GPU. */
function rainStreaks(): { mesh: THREE.LineSegments; uniforms: { uTime: { value: number }; uCam: { value: THREE.Vector3 }; uOpacity: { value: number } } } {
  const N = 6000;
  const BOX = 70;
  const pos = new Float32Array(N * 6);
  const end = new Float32Array(N * 2);
  for (let i = 0; i < N; i++) {
    const x = Math.random() * BOX;
    const y = Math.random() * 40;
    const z = Math.random() * BOX;
    pos.set([x, y, z, x, y, z], i * 6);
    end.set([0, 1], i * 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
  const uniforms = { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uOpacity: { value: 0 } };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      attribute float aEnd;
      uniform float uTime;
      uniform vec3 uCam;
      void main() {
        // Wrapped round the camera on x and z, falling through 40 m (and slanted by the wind).
        vec3 p = position;
        p.y = mod(p.y - uTime * 16.0, 40.0);
        vec3 w = vec3(mod(p.x - uCam.x, ${BOX.toFixed(1)}), p.y, mod(p.z - uCam.z, ${BOX.toFixed(1)}));
        w += vec3(uCam.x - ${(BOX / 2).toFixed(1)}, uCam.y - 15.0, uCam.z - ${(BOX / 2).toFixed(1)});
        w += aEnd * vec3(0.12, 0.75, 0.06);
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      void main() { gl_FragColor = vec4(0.72, 0.76, 0.82, 0.32 * uOpacity); }`,
  });
  const mesh = new THREE.LineSegments(g, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  return { mesh, uniforms };
}

/** Stars on a dome that follows the camera, seen at night. */
function starDome(): { mesh: THREE.Points; mat: THREE.PointsMaterial } {
  const N = 2500;
  const pos = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const a = Math.random() * Math.PI * 2;
    const y = 0.04 + Math.random() * 0.96;
    const r = Math.sqrt(1 - y * y);
    pos.set([Math.cos(a) * r * 2000, y * 2000, Math.sin(a) * r * 2000], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({ color: 0xffffff, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false });
  const mesh = new THREE.Points(g, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1e6 + 1;
  return { mesh, mat };
}

/**
 * Time of day and weather: the sun's course (the moon's light at night), the sky and its clouds,
 * sky light, fog (thicker up in the mountains when the weather closes in), rain, wet roads and the
 * grip they leave, street lamps and shop windows lit at night.
 */
export class Environment {
  readonly settings: WorldSettings;
  /** 0 by day, 1 at night (eased through dusk and dawn): headlights follow it. */
  night = 0;
  private look: Look = { ...LOOKS.clear };
  private wet = 0;
  private readonly rain = rainStreaks();
  private readonly stars = starDome();
  private readonly fog: THREE.Fog;
  /** A grey veil over the sky under thick cloud (the sky's own clouds leave blue gaps). */
  private readonly overcast = new THREE.Mesh(
    new THREE.SphereGeometry(5000, 24, 12),
    new THREE.MeshBasicMaterial({ color: 0x9aa3ab, side: THREE.BackSide, transparent: true, opacity: 0, depthWrite: false, fog: false }),
  );
  private readonly dayFog = new THREE.Color(0xb9cde0);
  private readonly duskFog = new THREE.Color(0xd8a382);
  private readonly nightFog = new THREE.Color(0x0d1320);
  private readonly greyFog = new THREE.Color(0x9aa3ab);
  private readonly warm = new THREE.Color(0xff9a5c);
  private readonly white = new THREE.Color(0xfff1dc);
  private readonly moon = new THREE.Color(0x8ea6ff);

  constructor(
    private readonly gs: GameScene,
    private readonly physics: Physics,
  ) {
    this.settings = loadWorldSettings();
    this.look = { ...LOOKS[this.settings.weather] };
    this.wet = this.settings.weather === 'rain' ? 1 : 0;
    this.fog = gs.scene.fog as THREE.Fog;
    this.overcast.renderOrder = 1e6 + 2;
    this.overcast.frustumCulled = false;
    gs.scene.add(this.rain.mesh, this.stars.mesh, this.overcast);
    this.apply(gs.camera.position);
  }

  save(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.settings));
    } catch {
      /* no storage: the settings last for this session */
    }
  }

  /** Per frame: the clock, the weather easing in, the scene's light. */
  update(dt: number, seconds: number, camera: THREE.Vector3): void {
    const s = this.settings;
    if (s.cycle) s.hour = (s.hour + (dt * 24) / (s.dayMinutes * 60)) % 24;
    const target = LOOKS[s.weather];
    const k = Math.min(1, dt / 6);
    for (const key of Object.keys(target) as (keyof Look)[]) this.look[key] += (target[key] - this.look[key]) * k;
    // Roads soak in a minute of rain and dry in a few.
    this.wet = Math.min(1, Math.max(0, this.wet + (this.look.rain > 0.5 ? dt / 60 : -dt / 240)));
    this.rain.uniforms.uTime.value = seconds;
    this.apply(camera);
  }

  private apply(camera: THREE.Vector3): void {
    const { gs, look } = this;
    // The sun rises in the east (+x) at 6, stands in the south (+z) at noon, sets in the west.
    const a = ((this.settings.hour - 6) / 12) * Math.PI;
    // (A little above the horizon at 6 and 18: the light lingers into the evening.)
    const elev = Math.sin(a) * (62 * Math.PI) / 180 + 0.06;
    const sunDir = new THREE.Vector3(Math.cos(a) * Math.cos(elev), Math.sin(elev), Math.sin(a) * Math.cos(elev));
    const day = smooth(-0.1, 0.12, sunDir.y);
    const dusk = 1 - smooth(0.04, 0.3, Math.abs(sunDir.y));
    this.night = 1 - smooth(-0.12, 0.02, sunDir.y);
    // By night the light comes from the moon, high in the opposite sky.
    const light = day > 0.02 ? sunDir : new THREE.Vector3(-sunDir.x, Math.max(0.35, -sunDir.y), -sunDir.z).normalize();
    gs.sunDir.copy(light);
    const u = gs.sky.material.uniforms;
    u['sunPosition']!.value.copy(sunDir).multiplyScalar(1000);
    u['cloudCoverage']!.value = look.clouds;
    u['cloudDensity']!.value = look.density;
    u['turbidity']!.value = look.turbidity;
    u['rayleigh']!.value = 1.6 * (0.4 + 0.6 * day);
    u['time']!.value = performance.now() / 1000;
    gs.sun.intensity = day > 0.02 ? 3.2 * day * look.sun : 0.16 * this.night * (0.4 + 0.6 * look.sun);
    gs.sun.color.copy(day > 0.02 ? this.white : this.moon).lerp(this.warm, day > 0.02 ? dusk * 0.8 : 0);
    gs.skyLight.hemi = 0.035 + 0.265 * day * (0.6 + 0.4 * look.sun) + 0.1 * (1 - look.sun) * day;
    gs.skyLight.env = 0.015 + 0.285 * day;
    gs.hemi.color.set(day > 0.3 ? 0xcfe3ff : 0x5a6a90);
    gs.hemi.intensity = gs.skyLight.hemi;
    gs.scene.environmentIntensity = gs.skyLight.env;
    // Brighter exposure at night (eyes used to the dark), a touch under cloud.
    gs.renderer.toneMappingExposure = 0.46 * (1 + 0.6 * this.night) * (1 + 0.25 * (1 - look.sun) * day);
    // Fog: its colour from the sky, thicker in the weather, thicker still up in the mountains.
    const fogColor = this.dayFog.clone().lerp(this.greyFog, 1 - look.sun).lerp(this.duskFog, dusk * day * 0.6).lerp(this.nightFog, this.night);
    this.fog.color.copy(fogColor);
    const veil = this.overcast.material as THREE.MeshBasicMaterial;
    veil.color.copy(fogColor);
    veil.opacity = Math.min(0.92, (1 - look.sun) * 1.15);
    this.overcast.visible = veil.opacity > 0.02;
    this.overcast.position.copy(camera);
    const up = smooth(200, 380, camera.y) * look.mountain;
    this.fog.near = look.fogNear * (1 - 0.85 * up);
    this.fog.far = look.fogFar * (1 - 0.8 * up);
    // Rain, wet roads and the grip they leave.
    this.rain.uniforms.uCam.value.copy(camera);
    this.rain.uniforms.uOpacity.value = look.rain * (0.45 + 0.55 * day);
    this.rain.mesh.visible = look.rain > 0.02;
    ROAD_WET.value = this.wet;
    this.physics.wetness = this.wet;
    // Stars through clear skies at night.
    this.stars.mesh.position.copy(camera);
    this.stars.mat.opacity = this.night * (1 - look.clouds) * 1.3;
    this.stars.mesh.visible = this.stars.mat.opacity > 0.02;
    for (const g of NIGHT_GLOW) g.mat.emissiveIntensity = g.day + (g.night - g.day) * this.night;
  }
}
