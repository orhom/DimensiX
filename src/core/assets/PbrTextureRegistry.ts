import * as THREE from 'three';

export interface PbrTextureAsset {
  id: string;
  name: string;
  mimeType: string;
  width: number;
  height: number;
  /** Top-down RGBA8 pixels (row 0 = image top) for atlas & CPU worker consistency */
  rgba: Uint8Array;
  /** Compact PNG/WebP dataUrl for UI thumbnails and local project persistence */
  dataUrl: string;
  createdAt: number;
}

const MAX_UPLOAD_TEX_DIM = 512;

/**
 * Decodes top-down RGBA8 into bottom-up RGBA8 so WebGL DataTexture (flipY=false)
 * aligns 1:1 with UV v=0 at bottom and v=1 at top across both renderers.
 */
export function flipRgbaTopToBottom(rgba: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(rgba.length);
  const rowBytes = width * 4;
  for (let y = 0; y < height; y++) {
    const srcStart = y * rowBytes;
    const dstStart = (height - 1 - y) * rowBytes;
    out.set(rgba.subarray(srcStart, srcStart + rowBytes), dstStart);
  }
  return out;
}

export class PbrTextureRegistry {
  private assets = new Map<string, PbrTextureAsset>();
  private threeTexCache = new Map<string, THREE.DataTexture>();
  private revision = 1;

  getRevision(): number {
    return this.revision;
  }

  register(asset: PbrTextureAsset): PbrTextureAsset {
    const existing = this.assets.get(asset.id);
    if (existing) {
      this.disposeThreeTexturesForId(asset.id);
    }
    this.assets.set(asset.id, asset);
    this.revision++;
    return asset;
  }

  get(id: string): PbrTextureAsset | null {
    return this.assets.get(id) ?? null;
  }

  has(id: string): boolean {
    return this.assets.has(id);
  }

  list(): PbrTextureAsset[] {
    return Array.from(this.assets.values());
  }

  remove(id: string): void {
    if (!this.assets.has(id)) return;
    this.disposeThreeTexturesForId(id);
    this.assets.delete(id);
    this.revision++;
  }

  clear(): void {
    for (const tex of this.threeTexCache.values()) {
      tex.dispose();
    }
    this.threeTexCache.clear();
    this.assets.clear();
    this.revision++;
  }

  /**
   * Returns a cached GPU DataTexture for the requested asset and colorSpace.
   * Note: Pass distinct UV repeats via a lightweight cloned wrapper if needed.
   */
  getOrCreateThreeTexture(
    id: string,
    colorSpace: 'srgb' | 'linear',
    maxAnisotropy = 4,
  ): THREE.DataTexture | null {
    const asset = this.assets.get(id);
    if (!asset) return null;

    const cacheKey = `${id}:${colorSpace}`;
    const cached = this.threeTexCache.get(cacheKey);
    if (cached) return cached;

    const bottomUp = flipRgbaTopToBottom(asset.rgba, asset.width, asset.height);
    const tex = new THREE.DataTexture(
      bottomUp,
      asset.width,
      asset.height,
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
    );
    tex.colorSpace = colorSpace === 'srgb' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = Math.max(1, maxAnisotropy);
    tex.flipY = false;
    tex.needsUpdate = true;

    this.threeTexCache.set(cacheKey, tex);
    return tex;
  }

  getEstimatedMemoryBytes(): number {
    let total = 0;
    for (const asset of this.assets.values()) {
      total += asset.rgba.byteLength;
    }
    return total;
  }

  async importFromFile(file: File, customId?: string): Promise<PbrTextureAsset> {
    if (!file || file.size <= 0) {
      throw new Error('Selected texture file is empty.');
    }
    const id = customId ?? `pbrtex_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const decoded = await decodeImageSourceToRgba(file, MAX_UPLOAD_TEX_DIM);
    const asset: PbrTextureAsset = {
      id,
      name: file.name || 'texture.png',
      mimeType: file.type || 'image/png',
      width: decoded.width,
      height: decoded.height,
      rgba: decoded.rgba,
      dataUrl: decoded.dataUrl,
      createdAt: Date.now(),
    };
    return this.register(asset);
  }

  async hydrateFromDataUrl(entry: {
    id: string;
    name: string;
    mimeType: string;
    dataUrl: string;
  }): Promise<PbrTextureAsset | null> {
    if (this.assets.has(entry.id)) return this.assets.get(entry.id)!;
    try {
      const resp = await fetch(entry.dataUrl);
      const blob = await resp.blob();
      const decoded = await decodeImageSourceToRgba(blob, MAX_UPLOAD_TEX_DIM);
      const asset: PbrTextureAsset = {
        id: entry.id,
        name: entry.name,
        mimeType: entry.mimeType,
        width: decoded.width,
        height: decoded.height,
        rgba: decoded.rgba,
        dataUrl: entry.dataUrl,
        createdAt: Date.now(),
      };
      return this.register(asset);
    } catch {
      return null;
    }
  }

  registerRawRgba(
    id: string,
    name: string,
    width: number,
    height: number,
    rgba: Uint8Array,
  ): PbrTextureAsset {
    let dataUrl = '';
    if (typeof document !== 'undefined') {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const imgData = ctx.createImageData(width, height);
          imgData.data.set(rgba);
          ctx.putImageData(imgData, 0, 0);
          dataUrl = canvas.toDataURL('image/png');
        }
      } catch {
        dataUrl = '';
      }
    }
    return this.register({
      id,
      name,
      mimeType: 'image/png',
      width,
      height,
      rgba,
      dataUrl,
      createdAt: Date.now(),
    });
  }

  private disposeThreeTexturesForId(id: string): void {
    for (const space of ['srgb', 'linear'] as const) {
      const key = `${id}:${space}`;
      const tex = this.threeTexCache.get(key);
      if (tex) {
        tex.dispose();
        this.threeTexCache.delete(key);
      }
    }
  }
}

async function decodeImageSourceToRgba(
  blob: Blob,
  maxDim: number,
): Promise<{ width: number; height: number; rgba: Uint8Array; dataUrl: string }> {
  if (typeof createImageBitmap === 'function' && typeof document !== 'undefined') {
    const bitmap = await createImageBitmap(blob);
    try {
      const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height, 1));
      const w = Math.max(2, Math.round(bitmap.width * scale));
      const h = Math.max(2, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context unavailable.');
      ctx.drawImage(bitmap, 0, 0, w, h);
      const imgData = ctx.getImageData(0, 0, w, h);
      const dataUrl = exportCompactPreviewDataUrl(canvas, blob.type);
      return {
        width: w,
        height: h,
        rgba: new Uint8Array(imgData.data.buffer),
        dataUrl,
      };
    } finally {
      bitmap.close();
    }
  }

  // Fallback for environments without createImageBitmap
  if (typeof document === 'undefined') {
    throw new Error('Image decoding requires a browser environment.');
  }

  const objUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode image file.'));
      el.src = objUrl;
    });
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height, 1));
    const w = Math.max(2, Math.round((img.naturalWidth || img.width) * scale));
    const h = Math.max(2, Math.round((img.naturalHeight || img.height) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    ctx.drawImage(img, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const dataUrl = exportCompactPreviewDataUrl(canvas, blob.type);
    return {
      width: w,
      height: h,
      rgba: new Uint8Array(imgData.data.buffer),
      dataUrl,
    };
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

function exportCompactPreviewDataUrl(canvas: HTMLCanvasElement, mimeType: string): string {
  // Keep lossless PNG when alpha might be important (opacity/baseColor), compact WebP fallback if oversized
  const png = canvas.toDataURL('image/png');
  if (png.length <= 180_000 || mimeType === 'image/png') {
    return png;
  }
  const webp = canvas.toDataURL('image/webp', 0.85);
  return webp.length < png.length ? webp : png;
}
