import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { PostChain } from './post';

export interface GameScene {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  sun: THREE.DirectionalLight;
  /** The procedural sky (its sun position and clouds follow the time of day and the weather). */
  sky: Sky;
  hemi: THREE.HemisphereLight;
  /** Unit vector towards the sun (or the moon at night): the light follows it. */
  sunDir: THREE.Vector3;
  /** Sky light (hemisphere, environment) before a tunnel's shelter dims it. */
  skyLight: { hemi: number; env: number };
  /** Keep the shadow frustum tight around a world position. */
  followSun(target: THREE.Vector3): void;
  /**
   * How far the camera is in under cover (0 out in the open, 1 deep in a tunnel): the sky's
   * light (hemisphere and environment) fades, the sun is already shadowed by the vault.
   */
  shelter(k: number): void;
  resize(): void;
  /** Render a frame through the post-processing (or straight to the screen with effects off). */
  render(): void;
  post: PostChain;
}


export function createScene(canvas: HTMLCanvasElement): GameScene {
  // Reversed depth (where the GPU allows it): precise depth from 10 cm to the far side of the island.
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', reversedDepthBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // Neutral (Khronos PBR) keeps hues and saturation where ACES washed the sky and grass out to
  // pale grey; highlights still roll off.
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 0.46;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const fogColor = new THREE.Color(0xb9cde0);
  scene.fog = new THREE.Fog(fogColor, 450, 7000);

  const camera = new THREE.PerspectiveCamera(65, 1, 0.1, 12000);
  camera.position.set(0, 4, -9);

  // Procedural sky (no texture download).
  const sky = new Sky();
  farPlaneSky(sky);
  sky.scale.setScalar(2500);
  const u = sky.material.uniforms;
  u['turbidity']!.value = 4;
  u['rayleigh']!.value = 1.6;
  // (A tighter, fainter glow round the sun than the default.)
  u['mieCoefficient']!.value = 0.001;
  u['mieDirectionalG']!.value = 0.9;
  const sunDir = new THREE.Vector3(0.45, 0.62, 0.3).normalize();
  u['sunPosition']!.value.copy(sunDir).multiplyScalar(1000);
  // The sky box travels with the camera, so it always surrounds it whatever the size of the world.
  sky.frustumCulled = false;
  // Drawn after the opaque scenery: the shader puts it on the far plane, so only the pixels nothing
  // else covered run its (costly) scattering.
  sky.renderOrder = 1e6;
  sky.onBeforeRender = (_r, _s, cam) => {
    sky.position.copy(cam.position);
    sky.updateMatrixWorld();
  };
  scene.add(sky);

  // Image-based lighting from the same procedural sky: gives paint and glass real reflections.
  const envScene = new THREE.Scene();
  const envSky = new Sky();
  farPlaneSky(envSky);
  envSky.scale.setScalar(900);
  for (const k of Object.keys(u)) envSky.material.uniforms[k]!.value = u[k]!.value;
  envScene.add(envSky);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(envScene, 0, 1, 2000).texture;
  scene.environmentIntensity = 0.3;
  pmrem.dispose();

  const hemi = new THREE.HemisphereLight(0xcfe3ff, 0x6b6a58, 0.3);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xfff1dc, 3.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  const sc = sun.shadow.camera;
  // Shadows out to about 110 m round the car (5 cm a texel).
  const S = 110;
  sc.left = -S;
  sc.right = S;
  sc.top = S;
  sc.bottom = -S;
  sc.near = 1;
  sc.far = 500;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  scene.add(sun);
  scene.add(sun.target);

  // In a tunnel the shadow map covers the whole tube (coarse, but all of it is in shade), so the
  // vault keeps the sun off the walls far ahead too.
  let wide = false;
  let reach = S;
  // The shadow map moves with the car in whole texels of its own (in the light's view, across the
  // beam): moved freely, or snapped on the world's grid (which a slanting sun does not see square),
  // the edges of every shadow crawled as the car drove.
  const right = new THREE.Vector3();
  const upL = new THREE.Vector3();
  const snapped = new THREE.Vector3();
  const followSun = (target: THREE.Vector3): void => {
    const snap = (2 * reach) / sun.shadow.mapSize.x;
    right.crossVectors(sunDir, Math.abs(sunDir.y) > 0.99 ? _x : _y).normalize();
    upL.crossVectors(right, sunDir).normalize();
    const a = target.dot(right);
    const b = target.dot(upL);
    snapped.copy(target).addScaledVector(right, Math.round(a / snap) * snap - a).addScaledVector(upL, Math.round(b / snap) * snap - b);
    const back = wide ? 400 : 250;
    sun.target.position.copy(snapped);
    sun.position.copy(snapped).addScaledVector(sunDir, back);
    sun.target.updateMatrixWorld();
  };
  followSun(new THREE.Vector3());

  const resize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  resize();

  const skyLight = { hemi: 0.3, env: 0.3 };
  const shelter = (k: number): void => {
    const f = 1 - 0.8 * Math.min(1, Math.max(0, k));
    hemi.intensity = skyLight.hemi * f;
    scene.environmentIntensity = skyLight.env * f;
    const w = k > 0.02;
    if (w === wide) return;
    wide = w;
    reach = w ? 330 : S;
    sc.left = -reach;
    sc.right = reach;
    sc.top = reach;
    sc.bottom = -reach;
    sc.far = w ? 900 : 500;
    sc.updateProjectionMatrix();
  };

  const post = new PostChain(renderer, scene, camera);
  return { renderer, scene, camera, sun, sky, hemi, sunDir, skyLight, followSun, shelter, resize, post, render: () => post.render(scene, camera) };
}

const _x = new THREE.Vector3(1, 0, 0);
const _y = new THREE.Vector3(0, 1, 0);

/**
 * The sky shader pins itself to the far plane (z = w); with a reversed depth buffer that is z = 0.
 * And the sky is scaled down where it is brighter than 1.6 (the disc: 30), keeping its hue: a
 * per-channel clamp turned the glow cyan, and a brighter cap left a white blot a third of the
 * screen wide. Under the bloom's threshold (12), only the disc flares, a little.
 */
function farPlaneSky(sky: Sky): void {
  const m = sky.material;
  m.fragmentShader = m.fragmentShader.replace('gl_FragColor = vec4( texColor, 1.0 );', 'texColor *= min( 1.0, mix( 1.6, 30.0, sundisc ) / max( 1e-4, max( texColor.r, max( texColor.g, texColor.b ) ) ) );\n\t\t\tgl_FragColor = vec4( texColor, 1.0 );');
  m.vertexShader = m.vertexShader.replace(
    'gl_Position.z = gl_Position.w;',
    '#ifdef USE_REVERSED_DEPTH_BUFFER\n\tgl_Position.z = 0.0;\n#else\n\tgl_Position.z = gl_Position.w;\n#endif',
  );
}
