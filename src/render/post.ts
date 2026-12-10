import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

/**
 * The frame's post-processing: the scene rendered multisampled into a float target (with its depth),
 * ambient occlusion from that depth at half resolution (normals rebuilt from depth: the terrain,
 * grass and trees move their vertices in their own shaders, a second pass over the scene would not
 * see them), bloom on what is brighter than white (lamps, headlights, the sun's glints), a light
 * grade (contrast, saturation, a faint vignette), then tone mapping and sRGB output.
 */
export class PostChain {
  readonly composer: EffectComposer;
  readonly ao: GTAOPass;
  readonly bloom: UnrealBloomPass;
  /** Effects on (off: a plain render straight to the screen). */
  enabled = true;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
  ) {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const { target, depth } = PostChain.target(size.x, size.y);
    this.composer = new EffectComposer(renderer, target);
    this.composer.addPass(new RenderPass(scene, camera));
    this.ao = new GTAOPass(scene, camera, size.x / 2, size.y / 2);
    this.ao.setGBuffer(depth);
    this.ao.updateGtaoMaterial({ radius: 1.6, distanceExponent: 1.4, thickness: 1.5, scale: 1.0, samples: 8 });
    this.ao.blendIntensity = 0.85;
    // Faded out past 60..160 m: from depth alone, at half resolution, the occlusion of far trees and
    // hillsides is noise that crawls as the camera moves (and contact shadows that far are lost in
    // the haze anyway).
    const gtao = this.ao.gtaoMaterial;
    gtao.fragmentShader = gtao.fragmentShader.replace('ao = pow(ao, scale);', 'ao = pow(ao, scale);\n\t\t\tao = mix(ao, 1., smoothstep(60., 160., abs(viewPos.z)));');
    gtao.needsUpdate = true;
    // (Kept at half the drawing size whatever the composer asks.)
    const aoSize = this.ao.setSize.bind(this.ao);
    this.ao.setSize = (w: number, h: number) => aoSize(Math.max(1, Math.round(w / 2)), Math.max(1, Math.round(h / 2)));
    this.composer.addPass(this.ao);
    // (Before exposure: the daylit sky reaches ten or so; lamps at night are brighter still.)
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.35, 0.5, 12);
    this.composer.addPass(this.bloom);
    this.composer.addPass(
      new ShaderPass({
        uniforms: { tDiffuse: { value: null } },
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: /* glsl */ `
          uniform sampler2D tDiffuse;
          varying vec2 vUv;
          void main() {
            vec4 c = texture2D(tDiffuse, vUv);
            // Linear light: a touch more saturation and contrast, the corners a little darker.
            float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
            c.rgb = mix(vec3(l), c.rgb, 1.1);
            c.rgb = max(c.rgb, 0.0) * mix(1.0, 0.82, smoothstep(0.45, 0.95, length(vUv - 0.5) * 1.35));
            gl_FragColor = c;
          }`,
      }),
    );
    this.composer.addPass(new OutputPass());
  }

  /**
   * The scene's target: multisampled, half float, with its depth readable (the AO reads it). The
   * depth is a float: the renderer's reversed depth is only precise with one (in 24-bit integers it
   * fell to centimetres at 300 m and decimetres at a kilometre, and the roads, the paved areas and
   * the markings laid just above the ground flickered through it as the camera moved).
   */
  private static target(w: number, h: number): { target: THREE.WebGLRenderTarget; depth: THREE.DepthTexture } {
    const depth = new THREE.DepthTexture(w, h);
    depth.type = THREE.FloatType;
    const target = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4, depthTexture: depth });
    return { target, depth };
  }

  /**
   * Follow the renderer's size: the scene's target made anew (resizing a multisampled target with a
   * depth texture in place left its framebuffer incomplete), the passes resized.
   */
  resize(): void {
    const w = Math.max(1, this.renderer.domElement.width);
    const h = Math.max(1, this.renderer.domElement.height);
    const { target, depth } = PostChain.target(w, h);
    this.composer.renderTarget1.depthTexture?.dispose();
    this.composer.renderTarget2.depthTexture?.dispose();
    this.composer.reset(target);
    this.composer.setPixelRatio(1);
    this.composer.setSize(w, h);
    this.ao.setGBuffer(depth);
  }

  render(scene: THREE.Scene, camera: THREE.Camera, dt?: number): void {
    if (!this.enabled) {
      this.renderer.render(scene, camera);
      return;
    }
    const c = this.renderer.domElement;
    if (this.composer.renderTarget1.width !== c.width || this.composer.renderTarget1.height !== c.height) this.resize();
    this.composer.render(dt);
  }
}
