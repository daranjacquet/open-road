import * as THREE from 'three';

/** Where the processed CC0 textures live (scripts/build-polyhaven.mjs). */
export const TEX_BASE = `${import.meta.env.BASE_URL}assets/tex/`;

const loader = new THREE.TextureLoader();
const cache = new Map<string, THREE.Texture>();

/**
 * A photo texture (Poly Haven, CC0): `map` is diff (colour, sRGB), nor (OpenGL normal) or arm
 * (AO, roughness, metalness). Tiles, with full mipmaps and anisotropy; loaded in the background.
 */
export function photo(id: string, map: 'diff' | 'nor' | 'arm', repeat = 1): THREE.Texture {
  const key = `${id}_${map}_${repeat}`;
  let t = cache.get(key);
  if (!t) {
    t = loader.load(`${TEX_BASE}${id}_${map}.webp`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = map === 'diff' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 8;
    t.repeat.set(repeat, repeat);
    cache.set(key, t);
  }
  return t;
}

/**
 * Several square photo textures stacked in one array texture (one sampler for a whole terrain's
 * worth of ground): grey until the images arrive, then filled layer by layer.
 */
export function photoArray(ids: string[], map: 'diff' | 'nor', size = 1024): THREE.DataArrayTexture {
  const data = new Uint8Array(size * size * 4 * ids.length).fill(map === 'nor' ? 128 : 110);
  if (map === 'nor') for (let i = 2; i < data.length; i += 4) data[i] = 255;
  const tex = new THREE.DataArrayTexture(data, size, size, ids.length);
  tex.format = THREE.RGBAFormat;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.colorSpace = map === 'diff' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  void Promise.all(
    ids.map(async (id, layer) => {
      const res = await fetch(`${TEX_BASE}${id}_${map}.webp`);
      const bmp = await createImageBitmap(await res.blob());
      g.clearRect(0, 0, size, size);
      g.drawImage(bmp, 0, 0, size, size);
      data.set(g.getImageData(0, 0, size, size).data, layer * size * size * 4);
      bmp.close();
    }),
  )
    .then(() => {
      tex.needsUpdate = true;
    })
    .catch((err) => console.warn('[textures]', err));
  return tex;
}

/** Photo colour maps decoded up front (the facade and roof canvases are drawn from them). */
const images = new Map<string, ImageBitmap>();

/** Fetch and decode colour photos before the world is built (they draw into canvas textures). */
export async function preloadPhotos(ids: string[]): Promise<void> {
  await Promise.all(
    ids.map(async (id) => {
      try {
        const res = await fetch(`${TEX_BASE}${id}_diff.webp`);
        images.set(id, await createImageBitmap(await res.blob()));
      } catch (err) {
        console.warn('[photo]', id, err);
      }
    }),
  );
}

/**
 * Paint a photo over a rectangle of a 2D canvas, tiled `tx` x `ty` times; with a `tint` (a CSS
 * colour) the photo only brings its grain over that colour. Falls back to the flat tint if the
 * photo is not loaded.
 */
export function drawPhoto(g: CanvasRenderingContext2D, id: string, x: number, y: number, w: number, h: number, tint = '#ffffff', tx = 1, ty = 1): void {
  const img = images.get(id);
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  if (img) {
    // Tinted: the colour first, the photo's grain over it in soft light (the hue stays the tint's).
    if (tint !== '#ffffff') {
      g.fillStyle = tint;
      g.fillRect(x, y, w, h);
      g.globalCompositeOperation = 'soft-light';
    }
    for (let i = 0; i < tx; i++) for (let j = 0; j < ty; j++) g.drawImage(img, x + (i * w) / tx, y + (j * h) / ty, w / tx, h / ty);
  } else {
    g.fillStyle = tint;
    g.fillRect(x, y, w, h);
  }
  g.restore();
}

/**
 * A building photo in the hue of `tint`, its grain kept (drawPhoto's soft light): for a material
 * that uses a photo whole, where the photo's own colour is not the one wanted (the plaster photo
 * is a dull olive grey). The photo must be loaded (BUILDING_PHOTOS are, before the world builds).
 */
export function tintedPhoto(id: string, tint: string, size = 512): THREE.Texture {
  const key = `${id}_tint_${tint}`;
  let t = cache.get(key);
  if (!t) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    drawPhoto(c.getContext('2d')!, id, 0, 0, size, size, tint);
    const ct = new THREE.CanvasTexture(c);
    ct.wrapS = ct.wrapT = THREE.RepeatWrapping;
    ct.colorSpace = THREE.SRGBColorSpace;
    ct.anisotropy = 8;
    t = ct;
    cache.set(key, t);
  }
  return t;
}

/** The photos the buildings are drawn with. */
export const BUILDING_PHOTOS = ['white_plaster_rough_01', 'plastered_wall_02', 'brick_wall_02', 'concrete_wall_003', 'castle_wall_varriation', 'rustic_stone_wall', 'clay_roof_tiles_02', 'roof_slates_02', 'gravel_road', 'stone_tiles_02'];
