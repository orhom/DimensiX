import * as THREE from 'three';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import {
  computeAtmosphereState,
  evaluateProceduralSkyColor,
} from './WorldAtmosphereSystem';
import { srgbToLinearChannel } from '../rendering/PbrColorMath';
import type { HdriSourceType, WorldSettings } from './WorldSettings';

export interface EnvCdfData {
  width: number;
  height: number;
  tableHeight: number;
  rgbaFloat32: Float32Array;
  totalIntegral: number;
}

export interface WorldEnvironmentAsset {
  id: string;
  name: string;
  sourceType: HdriSourceType;
  isHdr: boolean;
  width: number;
  height: number;
  /** Linear RGBA Float32Array equirectangular pixels (bottom-to-top, flipY=false for WebGL2 PT DataTexture) */
  rgbaFloat32: Float32Array;
  threeDataTexture?: THREE.DataTexture;
  envCdfData?: EnvCdfData;
  threeCdfTexture?: THREE.DataTexture;
}

const PANORAMA_CACHE = new Map<string, WorldEnvironmentAsset>();
const MAX_CACHED_PANORAMAS = 12;

export class WorldEnvironmentRegistry {
  private uploaded = new Map<string, WorldEnvironmentAsset>();
  private revision = 1;

  get(id: string | null | undefined): WorldEnvironmentAsset | null {
    if (!id) return null;
    return this.uploaded.get(id) ?? null;
  }

  register(asset: WorldEnvironmentAsset): void {
    this.uploaded.set(asset.id, asset);
    this.revision++;
  }

  remove(id: string): void {
    const existing = this.uploaded.get(id);
    if (existing?.threeDataTexture) {
      existing.threeDataTexture.dispose();
    }
    if (existing?.threeCdfTexture) {
      existing.threeCdfTexture.dispose();
    }
    this.uploaded.delete(id);
    this.revision++;
  }

  getRevision(): number {
    return this.revision;
  }

  clear(): void {
    for (const entry of this.uploaded.values()) {
      entry.threeDataTexture?.dispose();
      entry.threeCdfTexture?.dispose();
    }
    this.uploaded.clear();
    this.revision++;
  }

  async importFromFile(file: File): Promise<WorldEnvironmentAsset> {
    const lower = file.name.toLowerCase();
    const id = `env_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    if (lower.endsWith('.hdr')) {
      const buffer = await file.arrayBuffer();
      const loader = new RGBELoader();
      const parsed = loader.parse(buffer);
      if (!parsed.width || !parsed.height || !parsed.data) {
        throw new Error('Invalid HDR environment map dimensions.');
      }
      const asset = buildAssetFromRawParsed(
        id,
        file.name,
        'hdr',
        true,
        parsed.width,
        parsed.height,
        parsed.data as Float32Array | Uint16Array | Uint8Array,
      );
      this.register(asset);
      return asset;
    }

    if (lower.endsWith('.exr')) {
      const buffer = await file.arrayBuffer();
      const loader = new EXRLoader();
      const parsed = loader.parse(buffer);
      if (!parsed.width || !parsed.height || !parsed.data) {
        throw new Error('Invalid EXR environment map dimensions.');
      }
      const asset = buildAssetFromRawParsed(
        id,
        file.name,
        'exr',
        true,
        parsed.width,
        parsed.height,
        parsed.data as Float32Array | Uint16Array | Uint8Array,
      );
      this.register(asset);
      return asset;
    }

    if (
      lower.endsWith('.png') ||
      lower.endsWith('.jpg') ||
      lower.endsWith('.jpeg') ||
      lower.endsWith('.webp')
    ) {
      const asset = await parseLdrEnvironmentImage(id, file);
      this.register(asset);
      return asset;
    }

    throw new Error('Unsupported environment format. Please upload .hdr, .exr, .png, .jpg, or .webp.');
  }
}

/**
 * Generates or retrieves a cached offline equirectangular HDR Float32 panorama
 * for any of the 9 Sky Presets + Day/Night/Cloud configuration. Zero network requests.
 */
export function getOrGenerateSkyPanorama(
  world: WorldSettings,
  width = 256,
  height = 128,
): WorldEnvironmentAsset {
  const key = buildSkyPanoramaCacheKey(world, width, height);
  const existing = PANORAMA_CACHE.get(key);
  if (existing) {
    // Refresh LRU order
    PANORAMA_CACHE.delete(key);
    PANORAMA_CACHE.set(key, existing);
    return existing;
  }

  const atmo = computeAtmosphereState(world, 0);
  const data = new Float32Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    // v=0 bottom (-PI/2) -> v=1 top (+PI/2) matching flipY=false DataTexture
    const v = (y + 0.5) / height;
    const theta = (1 - v) * Math.PI; // 0 = zenith (+Y), PI = nadir (-Y)
    const sinTheta = Math.sin(theta);
    const dy = Math.cos(theta);

    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const phi = (u - 0.5) * Math.PI * 2;
      // Match Three.js equirectUv(dir): u = atan(dir.z, dir.x)/(2*PI) + 0.5 -> dir.x=cos(phi), dir.z=sin(phi)
      const dx = sinTheta * Math.cos(phi);
      const dz = sinTheta * Math.sin(phi);

      const rgb = evaluateProceduralSkyColor(dx, dy, dz, atmo, world, true);
      const idx = (y * width + x) * 4;
      data[idx + 0] = rgb[0];
      data[idx + 1] = rgb[1];
      data[idx + 2] = rgb[2];
      data[idx + 3] = 1.0;
    }
  }

  const asset: WorldEnvironmentAsset = {
    id: `sky:${key}`,
    name: world.skyPreset,
    sourceType: 'preset',
    isHdr: true,
    width,
    height,
    rgbaFloat32: data,
  };

  if (PANORAMA_CACHE.size >= MAX_CACHED_PANORAMAS) {
    const oldestKey = PANORAMA_CACHE.keys().next().value;
    if (oldestKey) {
      const old = PANORAMA_CACHE.get(oldestKey);
      old?.threeDataTexture?.dispose();
      old?.threeCdfTexture?.dispose();
      PANORAMA_CACHE.delete(oldestKey);
    }
  }
  PANORAMA_CACHE.set(key, asset);
  return asset;
}

export function ensureThreeEquirectTexture(asset: WorldEnvironmentAsset): THREE.DataTexture {
  if (asset.threeDataTexture) return asset.threeDataTexture;
  const tex = new THREE.DataTexture(
    asset.rgbaFloat32,
    asset.width,
    asset.height,
    THREE.RGBAFormat,
    THREE.FloatType,
  );
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.flipY = false;
  tex.needsUpdate = true;
  asset.threeDataTexture = tex;
  return tex;
}

/**
 * Builds a 2D equirectangular importance-sampling CDF table (width=128, height=64, tableHeight=65).
 * Rows 0..height-1 store .r = conditional CDF, .g = solid-angle PDF.
 * Row height stores .r = marginal row CDF over columns 0..height-1.
 */
export function buildEquirectangularEnvCdf(
  rgbaFloat32: Float32Array,
  srcW: number,
  srcH: number,
  outW = 128,
  outH = 64,
): EnvCdfData {
  const tableHeight = outH + 1;
  const out = new Float32Array(outW * tableHeight * 4);
  const weights = new Float32Array(outW * outH);
  const rowSums = new Float32Array(outH);
  const twoPiSq = 2 * Math.PI * Math.PI;
  let totalWeight = 0;

  for (let y = 0; y < outH; y++) {
    const v = (y + 0.5) / outH;
    const theta = (1 - v) * Math.PI;
    const sinTheta = Math.max(1e-4, Math.sin(theta));
    const sy = Math.min(srcH - 1, Math.max(0, Math.floor(v * srcH)));
    let rowSum = 0;

    for (let x = 0; x < outW; x++) {
      const u = (x + 0.5) / outW;
      const sx = Math.min(srcW - 1, Math.max(0, Math.floor(u * srcW)));
      const p = (sy * srcW + sx) * 4;
      const r = Math.max(0, rgbaFloat32[p + 0] ?? 0);
      const g = Math.max(0, rgbaFloat32[p + 1] ?? 0);
      const b = Math.max(0, rgbaFloat32[p + 2] ?? 0);
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b + 1e-4;
      const w = lum * sinTheta;
      weights[y * outW + x] = w;
      rowSum += w;
    }

    rowSums[y] = rowSum;
    totalWeight += rowSum;
  }

  const invTotal = totalWeight > 0 ? 1 / totalWeight : 1 / (outW * outH);
  const uvCellCount = outW * outH;

  for (let y = 0; y < outH; y++) {
    const v = (y + 0.5) / outH;
    const theta = (1 - v) * Math.PI;
    const sinTheta = Math.max(1e-4, Math.sin(theta));
    const rowSum = rowSums[y];
    let accum = 0;

    for (let x = 0; x < outW; x++) {
      const w = weights[y * outW + x];
      accum += rowSum > 0 ? w / rowSum : 1 / outW;
      const cellProb = w * invTotal;
      const solidAnglePdf = (cellProb * uvCellCount) / (twoPiSq * sinTheta);
      const idx = (y * outW + x) * 4;
      out[idx + 0] = x === outW - 1 ? 1.0 : Math.min(1.0, accum);
      out[idx + 1] = solidAnglePdf;
      out[idx + 2] = w;
      out[idx + 3] = 1.0;
    }
  }

  let margAccum = 0;
  for (let y = 0; y < outH; y++) {
    const pRow = rowSums[y] * invTotal;
    margAccum += pRow;
    const idx = (outH * outW + y) * 4;
    out[idx + 0] = y === outH - 1 ? 1.0 : Math.min(1.0, margAccum);
    out[idx + 1] = pRow;
    out[idx + 2] = 0;
    out[idx + 3] = 1.0;
  }

  return {
    width: outW,
    height: outH,
    tableHeight,
    rgbaFloat32: out,
    totalIntegral: totalWeight,
  };
}

export function ensureEnvImportanceCdf(asset: WorldEnvironmentAsset): EnvCdfData {
  if (!asset.envCdfData) {
    asset.envCdfData = buildEquirectangularEnvCdf(
      asset.rgbaFloat32,
      asset.width,
      asset.height,
      128,
      64,
    );
  }
  return asset.envCdfData;
}

export function ensureThreeEquirectCdfTexture(asset: WorldEnvironmentAsset): THREE.DataTexture {
  if (asset.threeCdfTexture) return asset.threeCdfTexture;
  const cdf = ensureEnvImportanceCdf(asset);
  const tex = new THREE.DataTexture(
    cdf.rgbaFloat32,
    cdf.width,
    cdf.tableHeight,
    THREE.RGBAFormat,
    THREE.FloatType,
  );
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.needsUpdate = true;
  asset.threeCdfTexture = tex;
  return tex;
}

export function buildSkyPanoramaCacheKey(
  world: WorldSettings,
  width: number,
  height: number,
): string {
  const tod = Math.round(world.timeOfDay * 20) / 20;
  const rot = Math.round(world.hdriRotation);
  return [
    world.skyPreset,
    world.dayNightEnabled ? `t${tod}` : 'static',
    `d${world.dayOfYear}`,
    `r${rot}`,
    `i${world.environmentIntensity.toFixed(2)}`,
    `s${world.sunIntensityMultiplier.toFixed(2)}`,
    `m${world.moonIntensityMultiplier.toFixed(2)}`,
    `st${world.starDensity.toFixed(2)}`,
    world.cloudsEnabled
      ? `c${world.cloudDensity.toFixed(2)}_${world.cloudCoverage.toFixed(2)}_${world.cloudAltitude.toFixed(2)}_${world.cloudColor}`
      : 'noc',
    `${width}x${height}`,
  ].join('|');
}

function buildAssetFromRawParsed(
  id: string,
  name: string,
  sourceType: HdriSourceType,
  isHdr: boolean,
  srcW: number,
  srcH: number,
  rawData: Float32Array | Uint16Array | Uint8Array,
): WorldEnvironmentAsset {
  const maxW = 512;
  const maxH = 256;
  const scale = Math.min(1, maxW / Math.max(1, srcW), maxH / Math.max(1, srcH));
  const outW = Math.max(2, Math.round(srcW * scale));
  const outH = Math.max(2, Math.round(srcH * scale));

  const channels = Math.max(3, Math.round(rawData.length / Math.max(1, srcW * srcH)));
  const out = new Float32Array(outW * outH * 4);

  const readVal = (idx: number): number => {
    if (rawData instanceof Float32Array) return rawData[idx] ?? 0;
    if (rawData instanceof Uint16Array) return halfToFloat(rawData[idx] ?? 0);
    return (rawData[idx] ?? 0) / 255;
  };

  for (let y = 0; y < outH; y++) {
    const sy = Math.min(srcH - 1, Math.floor((y / outH) * srcH));
    for (let x = 0; x < outW; x++) {
      const sx = Math.min(srcW - 1, Math.floor((x / outW) * srcW));
      const sBase = (sy * srcW + sx) * channels;
      const dBase = (y * outW + x) * 4;
      const r = Number.isFinite(readVal(sBase + 0)) ? Math.max(0, readVal(sBase + 0)) : 0;
      const g = Number.isFinite(readVal(sBase + 1)) ? Math.max(0, readVal(sBase + 1)) : 0;
      const b = Number.isFinite(readVal(sBase + 2)) ? Math.max(0, readVal(sBase + 2)) : 0;
      out[dBase + 0] = Math.min(40, r);
      out[dBase + 1] = Math.min(40, g);
      out[dBase + 2] = Math.min(40, b);
      out[dBase + 3] = 1.0;
    }
  }

  return {
    id,
    name,
    sourceType,
    isHdr,
    width: outW,
    height: outH,
    rgbaFloat32: out,
  };
}

async function parseLdrEnvironmentImage(
  id: string,
  file: File,
): Promise<WorldEnvironmentAsset> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode LDR image.'));
      el.src = url;
    });

    const maxW = 512;
    const maxH = 256;
    const scale = Math.min(1, maxW / Math.max(1, img.width), maxH / Math.max(1, img.height));
    const w = Math.max(2, Math.round(img.width * scale));
    const h = Math.max(2, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Failed to allocate 2D context.');

    // Draw flipped vertically so WebGL flipY=false matches equirectangular v=0 bottom
    ctx.save();
    ctx.translate(0, h);
    ctx.scale(1, -1);
    ctx.drawImage(img, 0, 0, w, h);
    ctx.restore();

    const imgData = ctx.getImageData(0, 0, w, h).data;
    const out = new Float32Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const s = i * 4;
      out[s + 0] = srgbToLinearChannel(imgData[s + 0] / 255);
      out[s + 1] = srgbToLinearChannel(imgData[s + 1] / 255);
      out[s + 2] = srgbToLinearChannel(imgData[s + 2] / 255);
      out[s + 3] = 1.0;
    }

    return {
      id,
      name: file.name,
      sourceType: 'ldr',
      isHdr: false,
      width: w,
      height: h,
      rgbaFloat32: out,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function halfToFloat(h: number): number {
  const s = (h & 0x8000) >> 15;
  const e = (h & 0x7c00) >> 10;
  const f = h & 0x03ff;
  if (e === 0) {
    return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
  }
  if (e === 0x1f) {
    return f ? NaN : (s ? -1 : 1) * Infinity;
  }
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
}
